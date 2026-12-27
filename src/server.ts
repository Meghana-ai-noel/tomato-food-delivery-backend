import express, { Request, Response, NextFunction } from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import dotenv from "dotenv";
import { PrismaClient, OrderStatus } from "@prisma/client";

import ordersRouter from "./routes/orders";
import paymentsRouter from "./routes/payments";
import ridersRouter from "./routes/riders";
import acceptanceRouter from "./routes/acceptance";
import supportRouter from "./routes/support";
import evalRouter from "./routes/eval";

import { authenticate, AuthRequest } from "./middleware/auth";
import { transitionOrder } from "./services/order-state";
import { subscribeToOrder } from "./realtime/sse";
import { enqueueDispatch } from "./queues/dispatch.queue";

dotenv.config();

const app = express();
export const prisma = new PrismaClient();

app.use(helmet());
app.use(cors());

app.use(rateLimit({
  windowMs: 60 * 1000,
  limit: 300,
  standardHeaders: true,
  legacyHeaders: false
}));

// Preserve the exact request body for payment signature verification.
app.use(express.json({
  limit: "1mb",
  verify: (req: any, _res, buffer) => {
    req.rawBody = buffer.toString("utf8");
  }
}));

app.get("/", (_req, res) => {
  res.json({
    name: "Tomato Food Delivery API",
    version: "1.0.0",
    status: "running"
  });
});

app.get("/health", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({
      success: true,
      database: "connected"
    });
  } catch {
    res.status(503).json({
      success: false,
      error: {
        code: "DATABASE_UNAVAILABLE",
        message: "Database unavailable"
      }
    });
  }
});

// API modules
app.use("/api/orders", ordersRouter);
app.use("/api/payments", paymentsRouter);
app.use("/api/riders", ridersRouter);
app.use("/api/riders", acceptanceRouter);
app.use("/api/support", supportRouter);
app.use("/api/eval", evalRouter);

// Order status transitions
app.post(
  "/api/orders/:id/status",
  authenticate,
  async (req: AuthRequest, res) => {
    try {
      const { status } = req.body;

      const allowedStatuses = [
        "ACCEPTED",
        "READY",
        "PICKED_UP",
        "DELIVERED",
        "CANCELLED"
      ];

      if (!allowedStatuses.includes(status)) {
        return res.status(400).json({
          success: false,
          error: {
            code: "INVALID_STATUS",
            message: "Invalid order status"
          }
        });
      }

      const result = await transitionOrder(
        req.params.id,
        status as OrderStatus,
        req.user!.id,
        req.user!.role
      );

      // READY orders are dispatched asynchronously.
      if (status === "READY") {
        await enqueueDispatch(req.params.id);
      }

      return res.json({
        success: true,
        order: result
      });

    } catch (error: any) {
      const code = error.message || "STATUS_UPDATE_FAILED";

      return res.status(
        code === "ORDER_NOT_FOUND" ? 404 :
        code === "FORBIDDEN" ? 403 :
        409
      ).json({
        success: false,
        error: {
          code,
          message: "Order status update failed"
        }
      });
    }
  }
);

// Customer live tracking through Server-Sent Events
app.get(
  "/api/orders/:id/track",
  authenticate,
  async (req: AuthRequest, res) => {
    try {
      const order = await prisma.order.findUnique({
        where: { id: req.params.id },
        select: {
          id: true,
          customerId: true
        }
      });

      if (!order) {
        return res.status(404).json({
          success: false,
          error: {
            code: "ORDER_NOT_FOUND",
            message: "Order not found"
          }
        });
      }

      if (
        req.user!.role !== "ADMIN" &&
        order.customerId !== req.user!.id
      ) {
        return res.status(403).json({
          success: false,
          error: {
            code: "FORBIDDEN",
            message: "Access denied"
          }
        });
      }

      await subscribeToOrder(req, res);

    } catch (error) {
      console.error("Tracking subscription failed:", error);

      if (!res.headersSent) {
        res.status(500).json({
          success: false,
          error: {
            code: "TRACKING_FAILED",
            message: "Unable to start tracking"
          }
        });
      }
    }
  }
);

// Basic OpenAPI specification
app.get("/openapi.json", (_req, res) => {
  res.json({
    openapi: "3.0.3",
    info: {
      title: "Tomato Food Delivery API",
      version: "1.0.0"
    },
    servers: [{ url: "/" }],
    paths: {
      "/api/orders": {
        post: {
          summary: "Create an order",
          parameters: [{
            name: "Idempotency-Key",
            in: "header",
            required: true,
            schema: { type: "string" }
          }],
          responses: {
            "201": { description: "Order created" }
          }
        }
      },
      "/api/orders/{id}": {
        get: {
          summary: "Get order details",
          responses: { "200": { description: "Order details" } }
        }
      },
      "/api/orders/{id}/status": {
        post: {
          summary: "Update order status",
          responses: { "200": { description: "Status updated" } }
        }
      },
      "/api/orders/{id}/track": {
        get: {
          summary: "Subscribe to live tracking using SSE",
          responses: {
            "200": {
              description: "Server-Sent Events stream",
              content: {
                "text/event-stream": {}
              }
            }
          }
        }
      },
      "/api/riders/{id}/location": {
        post: {
          summary: "Update rider location",
          responses: { "200": { description: "Location updated" } }
        }
      },
      "/api/riders/{id}/offers": {
        get: {
          summary: "Get rider offers",
          responses: { "200": { description: "Rider offers" } }
        }
      },
      "/api/riders/{id}/offers/{offerId}/accept": {
        post: {
          summary: "Accept a delivery offer",
          responses: { "200": { description: "Offer accepted" } }
        }
      },
      "/api/payments/webhook": {
        post: {
          summary: "Receive signed payment webhook",
          responses: { "200": { description: "Webhook processed" } }
        }
      },
      "/api/support/ask": {
        post: {
          summary: "Ask order support",
          responses: { "200": { description: "Support answer" } }
        }
      },
      "/api/eval/actors": {
        post: {
          summary: "Create evaluation actors",
          responses: { "201": { description: "Actors created" } }
        }
      }
    }
  });
});

// OpenAPI documentation page
app.get("/docs", (_req, res) => {
  res.type("html").send(`
    <!doctype html>
    <html>
      <head>
        <title>Tomato API Documentation</title>
        <link rel="stylesheet"
          href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css">
      </head>
      <body>
        <div id="swagger-ui"></div>
        <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
        <script>
          SwaggerUIBundle({
            url: "/openapi.json",
            dom_id: "#swagger-ui"
          });
        </script>
      </body>
    </html>
  `);
});

// Consistent error handler
app.use((
  error: any,
  _req: Request,
  res: Response,
  _next: NextFunction
) => {
  console.error(error);

  res.status(error.status || 500).json({
    success: false,
    error: {
      code: error.code || "INTERNAL_ERROR",
      message: error.message || "Something went wrong"
    }
  });
});

const PORT = Number(process.env.PORT || 3000);

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Tomato API running on port ${PORT}`);
  });
}

export default app;
