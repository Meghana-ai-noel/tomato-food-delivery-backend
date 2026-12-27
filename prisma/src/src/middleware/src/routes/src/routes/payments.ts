import { Router } from "express";
import crypto from "crypto";
import { prisma } from "../server";

const router = Router();

router.post("/webhook", async (req: any, res) => {
  try {
    const signature = req.headers["x-signature"];
    const secret = process.env.WEBHOOK_SECRET;

    if (!secret || typeof signature !== "string") {
      return res.status(401).json({
        success: false,
        error: {
          code: "INVALID_SIGNATURE",
          message: "Webhook signature missing"
        }
      });
    }

    const match = signature.match(/^t=(\d+),v1=([a-f0-9]{64})$/i);

    if (!match) {
      return res.status(401).json({
        success: false,
        error: {
          code: "INVALID_SIGNATURE",
          message: "Invalid signature format"
        }
      });
    }

    const timestamp = Number(match[1]);
    const receivedSignature = match[2];

    if (Math.abs(Date.now() / 1000 - timestamp) > 300) {
      return res.status(401).json({
        success: false,
        error: {
          code: "WEBHOOK_EXPIRED",
          message: "Webhook timestamp expired"
        }
      });
    }

    const rawBody = req.rawBody;

    if (typeof rawBody !== "string") {
      return res.status(400).json({
        success: false,
        error: {
          code: "INVALID_BODY",
          message: "Raw request body required"
        }
      });
    }

    const expected = crypto
      .createHmac("sha256", secret)
      .update(`${match[1]}.${rawBody}`)
      .digest("hex");

    const received = Buffer.from(receivedSignature, "hex");
    const calculated = Buffer.from(expected, "hex");

    if (
      received.length !== calculated.length ||
      !crypto.timingSafeEqual(received, calculated)
    ) {
      return res.status(401).json({
        success: false,
        error: {
          code: "INVALID_SIGNATURE",
          message: "Webhook verification failed"
        }
      });
    }

    const event = JSON.parse(rawBody);

    if (
      !event.id ||
      event.type !== "payment.succeeded" ||
      !event.data?.order_id ||
      event.data?.amount === undefined
    ) {
      return res.status(400).json({
        success: false,
        error: {
          code: "INVALID_EVENT",
          message: "Invalid payment event"
        }
      });
    }

    await prisma.$transaction(async (tx) => {
      await tx.paymentWebhook.create({
        data: {
          id: event.id,
          eventType: event.type
        }
      });

      const payment = await tx.payment.findUnique({
        where: { orderId: event.data.order_id }
      });

      if (!payment) {
        throw new Error("Payment not found");
      }

      if (Number(payment.amount) !== Number(event.data.amount)) {
        throw new Error("Payment amount mismatch");
      }

      if (payment.status === "SUCCEEDED") {
        return;
      }

      await tx.payment.update({
        where: { orderId: event.data.order_id },
        data: { status: "SUCCEEDED" }
      });

      await tx.orderEvent.create({
        data: {
          orderId: event.data.order_id,
          type: "PAYMENT_SUCCEEDED"
        }
      });
    });

    return res.status(200).json({
      success: true,
      message: "Payment processed"
    });

  } catch (error: any) {
    if (error.code === "P2002") {
      return res.status(200).json({
        success: true,
        message: "Webhook already processed"
      });
    }

    console.error(error);

    return res.status(500).json({
      success: false,
      error: {
        code: "WEBHOOK_PROCESSING_FAILED",
        message: "Unable to process payment"
      }
    });
  }
});

export default router;
