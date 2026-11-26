import { createClient } from "redis";

const redisClient = createClient({
  url: process.env.REDIS_URL || "redis://localhost:6379",
  socket: {
    reconnectStrategy: (retries) => {
      if (retries > 5) return 3000;
      return Math.min(retries * 250, 1500);
    },
  },
});

redisClient.on("error", (err) => {
  console.warn("[REDIS] Client warning:", err.message);
});

try {
  await redisClient.connect();
  console.log("Connected to Redis successfully.");
} catch (err) {
  console.warn("[REDIS] Proceeding without Redis connection:", err.message);
}

export default redisClient;
