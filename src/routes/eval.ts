import { Router } from "express";
import crypto from "crypto";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { prisma } from "../server";

const router = Router();

const schema = z.object({
  riders: z.number().int().min(0).max(500),
  restaurants: z.number().int().min(0).max(200),
  customers: z.number().int().min(0).max(1000),
  near: z.object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180)
  }),
  rider_capacity: z.number().int().min(1).max(20).default(2)
});

router.post("/actors", async (req, res) => {
  if (process.env.ENABLE_EVAL !== "true") {
    return res.status(404).json({
      success: false,
      error: {
        code: "NOT_FOUND",
        message: "Evaluation endpoint disabled"
      }
    });
  }

  const secret = process.env.JWT_SECRET;

  if (!secret) {
    return res.status(500).json({
      success: false,
      error: {
        code: "CONFIGURATION_ERROR",
        message: "JWT_SECRET is missing"
      }
    });
  }

  const parsed = schema.safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: parsed.error.message
      }
    });
  }

  const {
    riders,
    restaurants,
    customers,
    near,
    rider_capacity
  } = parsed.data;

  try {
    const result = await prisma.$transaction(async (tx) => {
      const createActor = async (
        role: "RIDER" | "RESTAURANT" | "CUSTOMER"
      ) => {
        const id = crypto.randomUUID();

        const user = await tx.user.create({
          data: {
            id,
            email: `${role.toLowerCase()}-${id}@eval.tomato.test`,
            passwordHash: crypto.randomBytes(32).toString("hex"),
            role
          }
        });

        const token = jwt.sign(
          { role },
          secret,
          {
            subject: user.id,
            expiresIn: "24h"
          }
        );

        return {
          id: user.id,
          token
        };
      };

      const createdRiders = [];

      for (let i = 0; i < riders; i++) {
        const actor = await createActor("RIDER");

        const rider = await tx.rider.create({
          data: {
            userId: actor.id,
            lat: near.lat,
            lng: near.lng,
            capacity: rider_capacity,
            activeLoads: 0,
            isOnline: true,
            lastPing: new Date()
          }
        });

        createdRiders.push({
          id: rider.id,
          token: actor.token,
          capacity: rider.capacity
        });
      }

      const createdRestaurants = [];

      for (let i = 0; i < restaurants; i++) {
        const actor = await createActor("RESTAURANT");

        const restaurant = await tx.restaurant.create({
          data: {
            userId: actor.id,
            name: `Evaluation Restaurant ${i + 1}`,
            lat: near.lat,
            lng: near.lng
          }
        });

        createdRestaurants.push({
          id: restaurant.id,
          token: actor.token
        });
      }

      const createdCustomers = [];

      for (let i = 0; i < customers; i++) {
        const actor = await createActor("CUSTOMER");

        createdCustomers.push({
          id: actor.id,
          token: actor.token
        });
      }

      return {
        riders: createdRiders,
        restaurants: createdRestaurants,
        customers: createdCustomers
      };
    });

    return res.status(201).json(result);

  } catch (error) {
    console.error("Evaluation actor creation failed:", error);

    return res.status(500).json({
      success: false,
      error: {
        code: "EVAL_CREATION_FAILED",
        message: "Unable to create evaluation actors"
      }
    });
  }
});

export default router;
