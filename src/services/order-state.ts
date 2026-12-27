import { prisma } from "../server";
import { OrderStatus, Prisma } from "@prisma/client";

const allowedTransitions: Record<OrderStatus, OrderStatus[]> = {
  PLACED: ["ACCEPTED", "CANCELLED"],
  ACCEPTED: ["READY", "CANCELLED"],
  READY: ["PICKED_UP", "CANCELLED"],
  PICKED_UP: ["DELIVERED"],
  DELIVERED: [],
  CANCELLED: []
};

export async function transitionOrder(
  orderId: string,
  nextStatus: OrderStatus,
  actorId: string,
  actorRole: string
) {
  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { id: orderId },
      include: { payment: true }
    });

    if (!order) {
      throw new Error("ORDER_NOT_FOUND");
    }

    const allowed = allowedTransitions[order.status];

    if (!allowed.includes(nextStatus)) {
      throw new Error("INVALID_STATUS_TRANSITION");
    }

    // Only the restaurant or admin can accept an order.
    if (
      nextStatus === "ACCEPTED" &&
      !["RESTAURANT", "ADMIN"].includes(actorRole)
    ) {
      throw new Error("FORBIDDEN");
    }

    // Only the restaurant or admin can mark an order ready.
    if (
      nextStatus === "READY" &&
      !["RESTAURANT", "ADMIN"].includes(actorRole)
    ) {
      throw new Error("FORBIDDEN");
    }

    // Only the assigned rider or admin can pick up or deliver.
    if (["PICKED_UP", "DELIVERED"].includes(nextStatus)) {
      const assignment = await tx.deliveryAssignment.findUnique({
        where: { orderId }
      });

      if (!assignment) {
        throw new Error("NO_RIDER_ASSIGNED");
      }

      const rider = await tx.rider.findUnique({
        where: { id: assignment.riderId }
      });

      if (
        actorRole !== "ADMIN" &&
        (!rider || rider.userId !== actorId)
      ) {
        throw new Error("FORBIDDEN");
      }
    }

    // Only the customer who placed the order or an admin
    // can cancel it.
    if (nextStatus === "CANCELLED") {
      if (
        actorRole !== "ADMIN" &&
        order.customerId !== actorId
      ) {
        throw new Error("FORBIDDEN");
      }
    }

    // Payment must succeed before the order is accepted.
    if (nextStatus === "ACCEPTED") {
      if (order.payment?.status !== "SUCCEEDED") {
        throw new Error("PAYMENT_REQUIRED");
      }
    }

    // Conditional update protects against stale status changes.
    const updated = await tx.order.updateMany({
      where: {
        id: orderId,
        status: order.status
      },
      data: {
        status: nextStatus
      }
    });

    if (updated.count !== 1) {
      throw new Error("CONCURRENT_ORDER_UPDATE");
    }

    if (nextStatus === "DELIVERED") {
      const assignment = await tx.deliveryAssignment.findUnique({
        where: { orderId }
      });

      if (assignment) {
        await tx.deliveryAssignment.update({
          where: { id: assignment.id },
          data: { completedAt: new Date() }
        });

        await tx.rider.update({
          where: { id: assignment.riderId },
          data: {
            activeLoads: { decrement: 1 }
          }
        });
      }
    }

    await tx.orderEvent.create({
      data: {
        orderId,
        type: "STATUS_CHANGED",
        payload: {
          previousStatus: order.status,
          nextStatus,
          actorId
        }
      }
    });

    return {
      id: orderId,
      status: nextStatus
    };
  });
}
