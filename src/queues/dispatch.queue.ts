import { Queue } from "bullmq";
import IORedis from "ioredis";

const connection = new IORedis(
  process.env.REDIS_URL || "redis://localhost:6379",
  {
    maxRetriesPerRequest: null
  }
);

export const dispatchQueue = new Queue("tomato-dispatch", {
  connection,
  defaultJobOptions: {
    attempts: 5,
    backoff: {
      type: "exponential",
      delay: 1000
    },
    removeOnComplete: 1000,
    removeOnFail: 5000
  }
});

export async function enqueueDispatch(orderId: string) {
  return dispatchQueue.add(
    "dispatch-order",
    { orderId },
    {
      jobId: `dispatch-${orderId}`
    }
  );
}
