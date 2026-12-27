import { Router } from "express";
import { z } from "zod";
import { prisma } from "../server";
import {
  authenticate,
  authorize,
  AuthRequest
} from "../middleware/auth";

const router = Router();

const locationSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180)
});

// Update rider GPS location
router.post(
  "/:id/location",
  authenticate,
  authorize("RIDER"),
  async (req: AuthRequest, res) => {
    try {
      const rider = await prisma.rider.findUnique({
        where: { id: req.params.id }
      });

      if (!rider || rider.userId !== req.user!.id) {
        return res.status(404).json({
          success: false,
          error: {
            code: "RIDER_NOT_FOUND",
            message: "Rider not found"
          }
        });
      }

      const parsed = locationSchema.safeParse(req.body);

      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid GPS coordinates"
          }
        });
      }

      await prisma.$transaction([
        prisma.rider.update({
          where: { id: rider.id },
          data: {
            lat: parsed.data.lat,
            lng: parsed.data.lng,
            lastPing: new Date(),
            isOnline: true
          }
        }),
        prisma.riderLocation.create({
          data: {
            riderId: rider.id,
            lat: parsed.data.lat,
            lng: parsed.data.lng
          }
        })
      ]);

      return res.json({
        success: true,
        message: "Rider location updated"
      });

    } catch {
      return res.status(500).json({
        success: false,
        error: {
          code: "LOCATION_UPDATE_FAILED",
          message: "Unable to update rider location"
        }
      });
    }
  }
);

// Get available rider offers
router.get(
  "/:id/offers",
  authenticate,
  authorize("RIDER", "ADMIN"),
  async (req: AuthRequest, res) => {
    try {
      const rider = await prisma.rider.findUnique({
        where: { id: req.params.id }
      });

      if (!rider) {
        return res.status(404).json({
          success: false,
          error: {
            code: "RIDER_NOT_FOUND",
            message: "Rider not found"
          }
        });
      }

      if (
        req.user!.role !== "ADMIN" &&
        rider.userId !== req.user!.id
      ) {
        return res.status(403).json({
          success: false,
          error: {
            code: "FORBIDDEN",
            message: "Access denied"
          }
        });
      }

      const offers = await prisma.deliveryOffer.findMany({
        where: {
          riderId: rider.id,
          status: "PENDING",
          expiresAt: { gt: new Date() }
        },
        select: {
          id: true,
          orderId: true
        }
      });

      return res.json({
        offers: offers.map(offer => ({
          offer_id: offer.id,
          order_id: offer.orderId
        }))
      });

    } catch {
      return res.status(500).json({
        success: false,
        error: {
          code: "OFFERS_FETCH_FAILED",
          message: "Unable to retrieve offers"
        }
      });
    }
  }
);

export default router;
