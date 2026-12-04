const { redisClient } = require("../config/redis");

const cache = (ttl = 300) => {
  return async (req, res, next) => {
    try {
      /*
      |--------------------------------------------------------------------------
      | Only GET requests
      |--------------------------------------------------------------------------
      */

      if (req.method !== "GET") {
        return next();
      }

      /*
      |--------------------------------------------------------------------------
      | Cache Key
      |--------------------------------------------------------------------------
      */

      const key = `cache:${req.originalUrl}`;

      /*
      |--------------------------------------------------------------------------
      | Check Redis
      |--------------------------------------------------------------------------
      */

      const cachedData = await redisClient.get(key);

      if (cachedData) {
        return res.status(200).json({
          ...JSON.parse(cachedData),
          cached: true,
        });
      }

      /*
      |--------------------------------------------------------------------------
      | Save original res.json
      |--------------------------------------------------------------------------
      */

      const originalJson = res.json.bind(res);

      res.json = async (data) => {
        try {
          await redisClient.set(
            key,
            JSON.stringify(data),
            {
              EX: ttl,
            }
          );
        } catch (error) {
          console.error("Redis cache save error:", error);
        }

        return originalJson(data);
      };

      next();

    } catch (error) {
      /*
      |--------------------------------------------------------------------------
      | Redis failure should NOT break API
      |--------------------------------------------------------------------------
      */

      console.error("Redis cache error:", error);

      next();
    }
  };
};

module.exports = cache;