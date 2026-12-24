import { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import User from "../models/User";
import Friend from "../models/Friend";
import DeletedUser from "../models/DeletedUser";
import { invalidateUserCache } from "../middleware/auth";
import { CustomError, ValidationError } from "../services/custom_error_service";

const PAGE_SIZE = 20;
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// @route GET /v1/api/admin/users?q=&page=
export const listUsers = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const q = String(req.query.q ?? "").trim();
    const page = Math.max(1, Number(req.query.page) || 1);
    const filter = q
      ? { $or: [{ username: new RegExp(escapeRegex(q), "i") }, { email: new RegExp(escapeRegex(q), "i") }] }
      : {};
    const [users, total] = await Promise.all([
      User.find(filter)
        .select("username email avatar role banned createdAt")
        .sort({ createdAt: -1 })
        .skip((page - 1) * PAGE_SIZE)
        .limit(PAGE_SIZE)
        .lean(),
      User.countDocuments(filter),
    ]);
    res.json({
      success: true,
      data: {
        users: users.map(({ _id, ...u }) => ({ id: String(_id), ...u })),
        pagination: { page, pageSize: PAGE_SIZE, total, totalPages: Math.ceil(total / PAGE_SIZE) },
      },
    });
  } catch (error) {
    next(error);
  }
};

/** Loads the target user, refusing self and other admins. */
async function target(req: Request) {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) throw new ValidationError("Invalid ID format.");
  if (String(req.user?.id) === id) throw new ValidationError("You can't do this to your own account.");
  const user = await User.findById(id);
  if (!user) throw new CustomError("User not found.", 404);
  if (user.role === "admin") throw new ValidationError("Admins can't be banned or deleted.");
  return user;
}

// @route PUT /v1/api/admin/users/:id/ban   body: { banned: boolean }
export const setBanned = async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (typeof req.body?.banned !== "boolean") throw new ValidationError("banned must be true or false.");
    const user = await target(req);
    user.banned = req.body.banned;
    await user.save();
    await invalidateUserCache(String(user._id));
    res.json({ success: true, data: { id: String(user._id), banned: user.banned } });
  } catch (error) {
    next(error);
  }
};

// @route DELETE /v1/api/admin/users/:id
export const deleteUser = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = await target(req);
    // Record first: if the delete then fails, the user is merely blocked, never half-deleted and unblocked.
    await DeletedUser.updateOne({ _id: user._id }, { $set: { deletedAt: new Date() } }, { upsert: true });
    await Friend.deleteMany({ $or: [{ requester: user._id }, { receiver: user._id }] });
    await user.deleteOne();
    await invalidateUserCache(String(user._id));
    res.json({ success: true, data: { id: String(user._id) } });
  } catch (error) {
    next(error);
  }
};

// @route GET /internal/blocked-users   (gateway only; polled every 30 s)
export const blockedUsers = async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const [banned, deleted] = await Promise.all([
      User.find({ banned: true }).select("_id").lean(),
      DeletedUser.find().select("_id").lean(),
    ]);
    res.json({ ids: [...banned, ...deleted].map((d) => String(d._id)) });
  } catch (error) {
    next(error);
  }
};
