import { createClient } from "redis";

const redisUrl = (process.env.REDIS_URL || "").trim();

if (!redisUrl) {
  throw new Error("[REDIS] REDIS_URL is required in server/.env");
}

const redisClient = createClient({
  url: redisUrl,
  socket: {
    reconnectStrategy: (retries) => {
      if (retries > 5) return 3000;
      return Math.min(retries * 250, 1500);
    },
  },
});

redisClient.on("error", (err) => {
  console.error("[REDIS] Client error:", err.message);
});

await redisClient.connect();
console.log("Connected to Redis successfully.");

export default redisClient;
