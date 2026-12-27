import dotenv from "dotenv";
import { Worker } from "bullmq";
import IORedis from "ioredis";
import { dispatchOrder } from "./services/dispatch";

dotenv.config();

const connection = new IORedis(
  process.env.REDIS_URL || "redis://localhost:6379",
  {
    maxRetriesPerRequest: null
  }
);

const worker = new Worker(
  "tomato-dispatch",
  async (job) => {
    if (job.name !== "dispatch-order") {
      throw new Error("Unknown job type");
    }

    const { orderId } = job.data;

    return dispatchOrder(orderId);
  },
  {
    connection,
    concurrency: 20
  }
);

worker.on("completed", (job) => {
  console.log("Dispatch completed:", job.id);
});

worker.on("failed", (job, error) => {
  console.error("Dispatch failed:", job?.id, error.message);
});

console.log("Tomato dispatch worker started");
