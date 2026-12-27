import { Request, Response } from "express";
import { getOrderTracking } from "../services/tracking";

const clients = new Map<string, Set<Response>>();

export function publishOrderEvent(
  orderId: string,
  event: string,
  data: unknown
) {
  const subscribers = clients.get(orderId);

  if (!subscribers) return;

  const message =
    `event: ${event}\n` +
    `data: ${JSON.stringify(data)}\n\n`;

  for (const client of subscribers) {
    client.write(message);
  }
}

export async function subscribeToOrder(
  req: Request,
  res: Response
) {
  const orderId = req.params.id;

  res.status(200);
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");

  res.flushHeaders();

  if (!clients.has(orderId)) {
    clients.set(orderId, new Set());
  }

  clients.get(orderId)!.add(res);

  const sendTracking = async () => {
    try {
      const tracking = await getOrderTracking(orderId);

      res.write(
        `event: tracking\n` +
        `data: ${JSON.stringify(tracking)}\n\n`
      );
    } catch {
      res.write(
        `event: error\n` +
        `data: {"message":"Tracking unavailable"}\n\n`
      );
    }
  };

  await sendTracking();

  const heartbeat = setInterval(() => {
    res.write(": heartbeat\n\n");
  }, 15000);

  const locationInterval = setInterval(
    sendTracking,
    5000
  );

  req.on("close", () => {
    clearInterval(heartbeat);
    clearInterval(locationInterval);

    clients.get(orderId)?.delete(res);

    if (clients.get(orderId)?.size === 0) {
      clients.delete(orderId);
    }
  });
}
