import { Router } from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "../server";
import {
  authenticate,
  authorize,
  AuthRequest
} from "../middleware/auth";

const router = Router();

router.post(
  "/:id/offers/:offerId/accept",
  authenticate,
  authorize("RIDER"),
  async (req: AuthRequest, res) => {
    const riderId = req.params.id;
    const offerId = req.params.offerId;
    const now = new Date();

    try {
      const result = await prisma.$transaction(
        async (tx) => {
          const rider = await tx.rider.findUnique({
            where: { id: riderId }
          });

          if (!rider || rider.userId !== req.user!.id) {
            return {
              error: "RIDER_NOT_FOUND"
            };
          }

          const offer = await tx.deliveryOffer.findUnique({
            where: { id: offerId },
            include: {
              order: {
                include: { payment: true }
              }
            }
          });

          if (!offer || offer.riderId !== rider.id) {
            return {
              error: "OFFER_NOT_FOUND"
            };
          }

          if (
            offer.status !== "PENDING" ||
            offer.expiresAt <= now
          ) {
            if (offer.status === "PENDING") {
              await tx.deliveryOffer.update({
                where: { id: offerId },
                data: { status: "EXPIRED" }
              });
            }

            return {
              error: "OFFER_EXPIRED"
            };
          }

          if (
            offer.order.status !== "READY" ||
            offer.order.payment?.status !== "SUCCEEDED"
          ) {
            return {
              error: "ORDER_NOT_READY_OR_UNPAID"
            };
          }

          const existing = await tx.deliveryAssignment.findUnique({
            where: { orderId: offer.orderId }
          });

          if (existing) {
            return {
              error: "ORDER_ALREADY_ASSIGNED"
            };
          }

          // Atomically claim the offer.
          const claimed = await tx.deliveryOffer.updateMany({
            where: {
              id: offerId,
              riderId: rider.id,
              status: "PENDING",
              expiresAt: { gt: now }
            },
            data: {
              status: "ACCEPTED"
            }
          });

          if (claimed.count !== 1) {
            return {
              error: "OFFER_NO_LONGER_AVAILABLE"
            };
          }

          // Atomically reserve one unit of rider capacity.
          const reserved = await tx.rider.updateMany({
            where: {
              id: rider.id,
              isOnline: true,
              lastPing: {
                gt: new Date(now.getTime() - 60_000)
              },
              activeLoads: {
                lt: rider.capacity
              }
            },
            data: {
              activeLoads: { increment: 1 }
            }
          });

          if (reserved.count !== 1) {
            throw new Error("RIDER_CAPACITY_UNAVAILABLE");
          }

          // Unique orderId prevents double assignment.
          const assignment = await tx.deliveryAssignment.create({
            data: {
              orderId: offer.orderId,
              riderId: rider.id
            }
          });

          await tx.order.update({
            where: { id: offer.orderId },
            data: { status: "ACCEPTED" }
          });

          // Cancel all competing offers.
          await tx.deliveryOffer.updateMany({
            where: {
              orderId: offer.orderId,
              id: { not: offerId },
              status: "PENDING"
            },
            data: {
              status: "REJECTED"
            }
          });

          await tx.orderEvent.create({
            data: {
              orderId: offer.orderId,
              type: "RIDER_ASSIGNED",
              payload: {
                riderId: rider.id,
                assignmentId: assignment.id
              }
            }
          });

          return {
            success: true,
            assignmentId: assignment.id,
            orderId: offer.orderId
          };
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable
        }
      );

      if ("error" in result) {
        const status =
          result.error === "RIDER_NOT_FOUND" ? 404 :
          result.error === "OFFER_NOT_FOUND" ? 404 :
          result.error === "OFFER_EXPIRED" ? 409 :
          409;

        return res.status(status).json({
          success: false,
          error: {
            code: result.error,
            message: "Offer cannot be accepted"
          }
        });
      }

      return res.json({
        success: true,
        message: "Delivery offer accepted",
        assignment_id: result.assignmentId,
        order_id: result.orderId
      });

    } catch (error: any) {
      console.error("Offer acceptance failed:", error);

      return res.status(409).json({
        success: false,
        error: {
          code: "ASSIGNMENT_CONFLICT",
          message: "Offer could not be accepted. Please refresh and try again."
        }
      });
    }
  }
);

export default router;
