import { Router } from "express";
import { z } from "zod";
import { prisma } from "../server";
import {
  authenticate,
  authorize,
  AuthRequest
} from "../middleware/auth";

const router = Router();

const createOrderSchema = z.object({
  restaurantId: z.string().uuid(),
  total: z.number().positive(),
  deliveryLat: z.number().min(-90).max(90),
  deliveryLng: z.number().min(-180).max(180)
});

// Create order
router.post(
  "/",
  authenticate,
  authorize("CUSTOMER"),
  async (req: AuthRequest, res) => {
    try {
      const parsed = createOrderSchema.safeParse(req.body);

      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid order information",
            details: parsed.error.flatten()
          }
        });
      }

      const key = req.header("Idempotency-Key");

      if (!key || key.length > 200) {
        return res.status(400).json({
          success: false,
          error: {
            code: "IDEMPOTENCY_KEY_REQUIRED",
            message: "Provide a valid Idempotency-Key header"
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
              message: "This key belongs to another customer"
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
            restaurantId: parsed.data.restaurantId,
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
            code: "DUPLICATE_REQUEST",
            message: "An order with this idempotency key already exists. Retry the request."
          }
        });
      }

      console.error(error);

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

// Get order
router.get(
  "/:id",
  authenticate,
  async (req: AuthRequest, res) => {
    try {
      const order = await prisma.order.findUnique({
        where: { id: req.params.id },
        include: {
          payment: true,
          assignment: true,
          events: true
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

      const isOwner = order.customerId === req.user!.id;

      if (!isOwner && req.user!.role !== "ADMIN") {
        return res.status(403).json({
          success: false,
          error: {
            code: "FORBIDDEN",
            message: "You cannot access this order"
          }
        });
      }

      return res.json({
        id: order.id,
        status: order.status,
        total: order.total,
        payment: order.payment?.status,
        assignment: order.assignment,
        events: order.events
      });

    } catch {
      return res.status(500).json({
        success: false,
        error: {
          code: "ORDER_FETCH_FAILED",
          message: "Unable to retrieve order"
        }
      });
    }
  }
);

export default router;
