import { Router } from "express";
import { z } from "zod";
import { prisma } from "../server";
import {
  authenticate,
  authorize,
  AuthRequest
} from "../middleware/auth";

const router = Router();

const orderSchema = z.object({
  restaurantId: z.string().uuid(),
  total: z.number().positive(),
  deliveryLat: z.number().min(-90).max(90),
  deliveryLng: z.number().min(-180).max(180)
});

router.post(
  "/",
  authenticate,
  authorize("CUSTOMER"),
  async (req: AuthRequest, res) => {
    try {
      const parsed = orderSchema.safeParse(req.body);
      const key = req.header("Idempotency-Key");

      if (!parsed.success || !key || key.length > 200) {
        return res.status(400).json({
          success: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "Valid order details and Idempotency-Key required"
          }
        });
      }

      const existing = await prisma.idempotencyKey.findUnique({
        where: { key },
        include: { order: true }
      });

      if (existing) {
        if (existing.order.customerId !== req.user!.id) {
          return res.status(409).json({
            success: false,
            error: {
              code: "IDEMPOTENCY_CONFLICT",
              message: "Idempotency key belongs to another customer"
            }
          });
        }

        return res.status(200).json({
          id: existing.order.id,
          status: existing.order.status,
          total: existing.order.total
        });
      }

      const restaurant = await prisma.restaurant.findUnique({
        where: { id: parsed.data.restaurantId }
      });

      if (!restaurant) {
        return res.status(404).json({
          success: false,
          error: {
            code: "RESTAURANT_NOT_FOUND",
            message: "Restaurant not found"
          }
        });
      }

      const order = await prisma.$transaction(async (tx) => {
        const created = await tx.order.create({
          data: {
            customerId: req.user!.id,
            restaurantId: restaurant.id,
            total: parsed.data.total,
            deliveryLat: parsed.data.deliveryLat,
            deliveryLng: parsed.data.deliveryLng,
            status: "PLACED"
          }
        });

        await tx.payment.create({
          data: {
            orderId: created.id,
            amount: created.total,
            status: "PENDING"
          }
        });

        await tx.idempotencyKey.create({
          data: {
            key,
            orderId: created.id
          }
        });

        await tx.orderEvent.create({
          data: {
            orderId: created.id,
            type: "ORDER_PLACED"
          }
        });

        return created;
      });

      return res.status(201).json({
        id: order.id,
        status: order.status,
        total: order.total
      });

    } catch (error: any) {
      if (error.code === "P2002") {
        return res.status(409).json({
          success: false,
          error: {
            code: "IDEMPOTENCY_CONFLICT",
            message: "Duplicate request. Retry using the same key."
          }
        });
      }

      return res.status(500).json({
        success: false,
        error: {
          code: "ORDER_CREATION_FAILED",
          message: "Unable to create order"
        }
      });
    }
  }
);

router.get(
  "/:id",
  authenticate,
  async (req: AuthRequest, res) => {
    const order = await prisma.order.findUnique({
      where: { id: req.params.id },
      include: {
        payment: true,
        assignment: true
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
      order.customerId !== req.user!.id &&
      req.user!.role !== "ADMIN"
    ) {
      return res.status(403).json({
        success: false,
        error: {
          code: "FORBIDDEN",
          message: "Access denied"
        }
      });
    }

    return res.json({
      id: order.id,
      status: order.status,
      total: order.total
    });
  }
);

export default router;
