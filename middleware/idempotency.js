const crypto = require("crypto");
const { redisClient } = require("../config/redis");

const IDEMPOTENCY_TTL = 24 * 60 * 60; // 24 hours
const IDEMPOTENCY_LOCK_TTL = 120; // 2 minutes

/*
|--------------------------------------------------------------------------
| Generate SHA256 hash
|--------------------------------------------------------------------------
*/

const generateHash = (data) => {
  return crypto.createHash("sha256").update(JSON.stringify(data)).digest("hex");
};

/*
|--------------------------------------------------------------------------
| IDEMPOTENCY
|--------------------------------------------------------------------------
*/

const idempotency = async (req, res, next) => {
  let redisKey;
  let lockKey;

  try {
    /*
    |--------------------------------------------------------------------------
    | 1. GET IDEMPOTENCY KEY
    |--------------------------------------------------------------------------
    */

    const idempotencyKey = req.headers["idempotency-key"];

    if (!idempotencyKey) {
      return res.status(400).json({
        success: false,
        message: "Idempotency-Key header is required",
      });
    }

    /*
    |--------------------------------------------------------------------------
    | 2. VALIDATE KEY
    |--------------------------------------------------------------------------
    */

    if (
      typeof idempotencyKey !== "string" ||
      idempotencyKey.length < 16 ||
      idempotencyKey.length > 100
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid Idempotency-Key",
      });
    }

    /*
    |--------------------------------------------------------------------------
    | 3. REQUEST SCOPE
    |--------------------------------------------------------------------------
    */

    const scope =
      req.user?._id?.toString() ||
      req.user?.companyId?.toString() ||
      req.body?.companyId?.toString() ||
      "guest";

    /*
    |--------------------------------------------------------------------------
    | 4. ROUTE
    |--------------------------------------------------------------------------
    |
    | Query params ko idempotency scope se remove kar rahe hain.
    |
    */

    const route = req.path;

    /*
    |--------------------------------------------------------------------------
    | 5. REQUEST BODY HASH
    |--------------------------------------------------------------------------
    */

    const requestHash = generateHash({
      method: req.method,
      route,
      body: req.body || {},
    });

    /*
    |--------------------------------------------------------------------------
    | 6. HASH IDEMPOTENCY KEY
    |--------------------------------------------------------------------------
    |
    | Redis key me raw user supplied key nahi rakhenge.
    |
    */

    const hashedKey = generateHash({
      scope,
      method: req.method,
      route,
      idempotencyKey,
    });

    redisKey = `idempotency:${hashedKey}`;
    lockKey = `${redisKey}:lock`;

    /*
    |--------------------------------------------------------------------------
    | 7. CHECK EXISTING RESPONSE
    |--------------------------------------------------------------------------
    */

    const existing = await redisClient.get(redisKey);

    if (existing) {
      const savedResponse = JSON.parse(existing);

      /*
      |--------------------------------------------------------------------------
      | SAME KEY + DIFFERENT BODY
      |--------------------------------------------------------------------------
      */

      if (savedResponse.requestHash !== requestHash) {
        return res.status(409).json({
          success: false,
          message:
            "This Idempotency-Key has already been used with different request data.",
        });
      }

      /*
      |--------------------------------------------------------------------------
      | REPLAY PREVIOUS RESPONSE
      |--------------------------------------------------------------------------
      */

      return res.status(savedResponse.statusCode).json(savedResponse.body);
    }

    /*
    |--------------------------------------------------------------------------
    | 8. ACQUIRE DISTRIBUTED LOCK
    |--------------------------------------------------------------------------
    */

    const locked = await redisClient.set(lockKey, "PROCESSING", {
      NX: true,
      EX: IDEMPOTENCY_LOCK_TTL,
    });

    /*
    |--------------------------------------------------------------------------
    | 9. REQUEST ALREADY PROCESSING
    |--------------------------------------------------------------------------
    */

    if (!locked) {
      return res.status(409).json({
        success: false,
        message:
          "Request with this Idempotency-Key is already being processed.",
      });
    }

    /*
    |--------------------------------------------------------------------------
    | 10. SAVE ORIGINAL res.json
    |--------------------------------------------------------------------------
    */

    const originalJson = res.json.bind(res);

    /*
    |--------------------------------------------------------------------------
    | 11. OVERRIDE res.json
    |--------------------------------------------------------------------------
    */

    res.json = (body) => {
      /*
      |--------------------------------------------------------------------------
      | Save response AFTER response is prepared
      |--------------------------------------------------------------------------
      */

      res.once("finish", async () => {
        try {
          /*
          |--------------------------------------------------------------------------
          | Don't save 5xx responses
          |--------------------------------------------------------------------------
          */

          if (res.statusCode >= 500) {
            await redisClient.del(lockKey);
            return;
          }

          /*
          |--------------------------------------------------------------------------
          | Save successful/client response
          |--------------------------------------------------------------------------
          */

          await redisClient.set(
            redisKey,
            JSON.stringify({
              requestHash,
              statusCode: res.statusCode,
              body,
              createdAt: new Date().toISOString(),
            }),
            {
              EX: IDEMPOTENCY_TTL,
            },
          );

          /*
          |--------------------------------------------------------------------------
          | Release lock
          |--------------------------------------------------------------------------
          */

          await redisClient.del(lockKey);
        } catch (error) {
          console.error("Idempotency response save error:", error);

          /*
          |--------------------------------------------------------------------------
          | Always try to release lock
          |--------------------------------------------------------------------------
          */

          try {
            await redisClient.del(lockKey);
          } catch (unlockError) {
            console.error("Idempotency lock cleanup error:", unlockError);
          }
        }
      });

      return originalJson(body);
    };

    /*
    |--------------------------------------------------------------------------
    | 12. CONTINUE
    |--------------------------------------------------------------------------
    */

    next();
  } catch (error) {
    console.error("Idempotency middleware error:", error);

    /*
    |--------------------------------------------------------------------------
    | CLEANUP LOCK
    |--------------------------------------------------------------------------
    */

    if (lockKey) {
      try {
        await redisClient.del(lockKey);
      } catch (cleanupError) {
        console.error("Idempotency cleanup error:", cleanupError);
      }
    }

    /*
    |--------------------------------------------------------------------------
    | REDIS FAILURE
    |--------------------------------------------------------------------------
    */

    return res.status(503).json({
      success: false,
      message: "Idempotency service temporarily unavailable.",
    });
  }
};

module.exports = idempotency;
