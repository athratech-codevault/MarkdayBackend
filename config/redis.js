const { Redis } = require("@upstash/redis");

const redisClient = new Redis({
  url: process.env.UPSTASH_REDIS_REST_URL,
  token: process.env.UPSTASH_REDIS_REST_TOKEN,
});

const connectRedis = async () => {
  try {
    await redisClient.set("system:health", "OK", {
      ex: 60,
    });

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