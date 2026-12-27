import { Router } from "express";
import { z } from "zod";
import { prisma } from "../server";
import {
  authenticate,
  authorize,
  AuthRequest
} from "../middleware/auth";

const router = Router();

const askSchema = z.object({
  orderId: z.string().uuid(),
  question: z.string().min(3).max(500)
});

router.post(
  "/ask",
  authenticate,
  authorize("CUSTOMER", "ADMIN"),
  async (req: AuthRequest, res) => {
    try {
      const parsed = askSchema.safeParse(req.body);

      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "Provide a valid order ID and question"
          }
        });
      }

      const { orderId, question } = parsed.data;

      // Tool 1: Retrieve actual order information.
      const order = await prisma.order.findUnique({
        where: { id: orderId },
        include: {
          payment: true,
          assignment: {
            include: { rider: true }
          },
          events: {
            orderBy: { createdAt: "desc" },
            take: 10
          }
        }
      });

      if (!order) {
        return res.status(404).json({
          success: false,
          error: {
            code: "ORDER_NOT_FOUND",
            message: "Order information is unavailable"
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
            message: "You cannot access this order"
          }
        });
      }

      // Tool 2: Determine delay from actual order events.
      const latestEvent = order.events[0];

      const elapsedMinutes = Math.floor(
        (Date.now() - order.createdAt.getTime()) / 60000
      );

      let delayReason = "No confirmed delay reason is recorded.";

      if (order.status === "PLACED") {
        delayReason = "The order is awaiting restaurant acceptance.";
      } else if (order.status === "ACCEPTED") {
        delayReason = "The restaurant has accepted the order. Preparation is pending.";
      } else if (order.status === "READY") {
        delayReason = "The food is ready and delivery pickup is pending.";
      } else if (order.status === "PICKED_UP") {
        delayReason = "The order is with the rider and delivery is in progress.";
      } else if (order.status === "DELIVERED") {
        delayReason = "The order has been delivered.";
      } else if (order.status === "CANCELLED") {
        delayReason = "The order has been cancelled.";
      }

      const rider = order.assignment?.rider;

      const lowerQuestion = question.toLowerCase();

      let answer: string;

      if (
        lowerQuestion.includes("late") ||
        lowerQuestion.includes("delay") ||
        lowerQuestion.includes("why")
      ) {
        answer =
          `Current order status: ${order.status}. ` +
          `Elapsed time: ${elapsedMinutes} minutes. ` +
          `Update: ${delayReason}`;
      } else {
        answer =
          `Your order status is ${order.status}. ` +
          (rider
            ? "A delivery rider has been assigned."
            : "A delivery rider has not yet been assigned.");
      }

      return res.json({
        success: true,
        answer,
        order: {
          id: order.id,
          status: order.status,
          total: order.total,
          payment: order.payment?.status
        },
        rider: rider
          ? {
              id: rider.id,
              lat: rider.lat,
              lng: rider.lng,
              lastPing: rider.lastPing
            }
          : null,
        delay: {
          elapsedMinutes,
          reason: delayReason,
          latestEvent: latestEvent?.type ?? null
        }
      });

    } catch (error) {
      console.error("Support error:", error);

      return res.status(500).json({
        success: false,
        error: {
          code: "SUPPORT_FAILED",
          message: "Unable to answer your question"
        }
      });
    }
  }
);

export default router;
