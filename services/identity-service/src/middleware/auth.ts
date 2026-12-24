import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import User from "../models/User";
import { JwtPayload } from "../types";
import { redisClient } from "../config/redis";

const USER_CACHE_TTL = 60; // seconds

async function getCachedUser(userId: string) {
  const cacheKey = `user:${userId}`;
  try {
    const cached = await redisClient.get(cacheKey);
    if (cached) return JSON.parse(cached);
  } catch {
    // Redis unavailable — fall through to DB
  }

  const user = await User.findById(userId).select("-password").lean();
  if (user) {
    const userWithId = { ...user, id: user._id.toString() };
    try {
      await redisClient.setEx(
        cacheKey,
        USER_CACHE_TTL,
        JSON.stringify(userWithId),
      );
    } catch {
      // Redis write failed — continue without caching
    }
    return userWithId;
  }
  return null;
}

/** Use after `auth`. Reads the role from the DB-backed user, not the token,
 * so demotion applies within USER_CACHE_TTL. */
export const requireAdmin = (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  if (req.user?.role !== "admin") {
    return res.status(403).json({ success: false, error: "Admin only." });
  }
  return next();
};

export async function invalidateUserCache(userId: string) {
  try {
    await redisClient.del(`user:${userId}`);
  } catch {
    // Best-effort cache invalidation
  }
}

export const auth = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const cookieToken = (req as Request & { cookies?: Record<string, string> })
      .cookies?.token;

    const bearerToken = req.headers.authorization?.startsWith("Bearer ")
      ? req.headers.authorization.slice(7)
      : undefined;

    const token = cookieToken ?? bearerToken;

    if (!token) {
      return res.status(401).json({
        success: false,
        error: "Access denied. No token provided.",
      });
    }
    const decoded = jwt.verify(token, process.env.JWT_SECRET!) as JwtPayload;
    const user = await getCachedUser(decoded.userId);

    if (!user) {
      return res.status(401).json({
        success: false,
        error: "User not found.",
      });
    }

    if (user.banned) {
      return res
        .status(403)
        .json({ success: false, error: "Account is banned." });
    }

    req.user = user;
    return next();
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) {
      return res.status(401).json({ success: false, error: "Token expired." });
    }
    if (error instanceof jwt.JsonWebTokenError) {
      return res.status(401).json({ success: false, error: "Invalid token." });
    }
    return next(error);
  }
};
