import { prisma } from "../server";
import { Prisma } from "@prisma/client";

const MAX_RADIUS_KM = 5;
const OFFER_TIMEOUT_SECONDS = 30;

function distanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
) {
  const rad = (n: number) => n * Math.PI / 180;

  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(lat1)) *
    Math.cos(rad(lat2)) *
    Math.sin(dLng / 2) ** 2;

  return 6371 * 2 * Math.atan2(
    Math.sqrt(a),
    Math.sqrt(1 - a)
  );
}

export async function dispatchOrder(orderId: string) {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { payment: true }
  });

  if (!order || order.status !== "READY") {
    return { assigned: false, reason: "ORDER_NOT_READY" };
  }

  if (order.payment?.status !== "SUCCEEDED") {
    return { assigned: false, reason: "PAYMENT_NOT_CONFIRMED" };
  }

  const existingAssignment =
    await prisma.deliveryAssignment.findUnique({
      where: { orderId }
    });

  if (existingAssignment) {
    return { assigned: false, reason: "ALREADY_ASSIGNED" };
  }

  const riders = await prisma.rider.findMany({
    where: {
      isOnline: true,
      lastPing: {
        gt: new Date(Date.now() - 60_000)
      }
    }
  });

  const candidates = riders
    .filter(r =>
      r.lat !== null &&
      r.lng !== null &&
      r.capacity > r.activeLoads
    )
    .map(r => ({
      rider: r,
      distance: distanceKm(
        order.deliveryLat,
        order.deliveryLng,
        r.lat!,
        r.lng!
      )
    }))
    .filter(r => r.distance <= MAX_RADIUS_KM)
    .sort((a, b) => a.distance - b.distance);

  for (const candidate of candidates) {
    const existingOffer = await prisma.deliveryOffer.findFirst({
      where: {
        orderId,
        riderId: candidate.rider.id,
        status: "PENDING"
      }
    });

    if (existingOffer) continue;

    const offer = await prisma.deliveryOffer.create({
      data: {
        orderId,
        riderId: candidate.rider.id,
        expiresAt: new Date(
          Date.now() + OFFER_TIMEOUT_SECONDS * 1000
        )
      }
    });

    return {
      assigned: false,
      offered: true,
      offerId: offer.id,
      riderId: candidate.rider.id
    };
  }

  return {
    assigned: false,
    reason: "NO_AVAILABLE_RIDERS"
  };
}
