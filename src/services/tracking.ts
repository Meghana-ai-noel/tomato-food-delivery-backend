import { prisma } from "../server";

const EARTH_RADIUS_KM = 6371;
const AVERAGE_SPEED_KMH = 20;

function distanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const rad = (value: number) => value * Math.PI / 180;

  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(lat1)) *
    Math.cos(rad(lat2)) *
    Math.sin(dLng / 2) ** 2;

  return EARTH_RADIUS_KM * 2 * Math.atan2(
    Math.sqrt(a),
    Math.sqrt(1 - a)
  );
}

export async function getOrderTracking(orderId: string) {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      assignment: {
        include: {
          rider: true
        }
      }
    }
  });

  if (!order) {
    throw new Error("ORDER_NOT_FOUND");
  }

  const assignment = order.assignment;

  if (!assignment) {
    return {
      orderId,
      status: order.status,
      rider: null,
      etaMinutes: null
    };
  }

  const rider = assignment.rider;

  if (rider.lat === null || rider.lng === null) {
    return {
      orderId,
      status: order.status,
      rider: null,
      etaMinutes: null
    };
  }

  const distance = distanceKm(
    rider.lat,
    rider.lng,
    order.deliveryLat,
    order.deliveryLng
  );

  const etaMinutes = Math.max(
    1,
    Math.ceil((distance / AVERAGE_SPEED_KMH) * 60)
  );

  return {
    orderId,
    status: order.status,
    rider: {
      id: rider.id,
      lat: rider.lat,
      lng: rider.lng,
      lastPing: rider.lastPing
    },
    distanceKm: Number(distance.toFixed(2)),
    etaMinutes,
    estimatedArrival: new Date(
      Date.now() + etaMinutes * 60_000
    ).toISOString()
  };
}
