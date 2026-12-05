
const { Redis } = require("@upstash/redis");

const redisUrl = process.env.UPSTASH_REDIS_REST_URL?.trim();
const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();

if (!redisUrl || !redisToken) {
  throw new Error(
    "Missing UPSTASH_REDIS_REST_URL or UPSTASH_REDIS_REST_TOKEN"
  );
}

const redisClient = new Redis({
  url: redisUrl,
  token: redisToken,
});

const connectRedis = async () => {
  try {
    const result = await redisClient.set("system:health", "OK", {
      ex: 60,
    });

    if (result !== "OK") {
      throw new Error("Unexpected Redis health-check response");
    }

    console.log("✅ Redis connected successfully");
  } catch (error) {
    console.error("❌ Redis connection failed:", error.message);
    throw error;
  }
};

module.exports = {
  redisClient,
  connectRedis,
};
