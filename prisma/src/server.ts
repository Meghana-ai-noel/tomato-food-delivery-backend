import express, { Request, Response, NextFunction } from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import dotenv from "dotenv";
import { PrismaClient } from "@prisma/client";

dotenv.config();

const app = express();
export const prisma = new PrismaClient();

app.use(helmet());
app.use(cors());
app.use(rateLimit({
  windowMs: 60 * 1000,
  limit: 300
}));

app.use(express.json({
  limit: "1mb",
  verify: (req: any, _res, buffer) => {
    req.rawBody = buffer.toString("utf8");
  }
}));

app.get("/health", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({
      success: true,
      service: "tomato-backend",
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

app.get("/", (_req, res) => {
  res.json({
    name: "Tomato Food Delivery API",
    version: "1.0.0",
    documentation: "/docs",
    health: "/health"
  });
});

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
