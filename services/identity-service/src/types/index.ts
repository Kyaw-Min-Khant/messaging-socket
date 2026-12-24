import { Document } from "mongoose";
import mongoose from "mongoose";

// User related types
export interface IUser {
  id?: mongoose.Types.ObjectId;
  username: string;
  email: string;
  password: string;
  fcmToken?: string;
  avatar?: string;
  role?: "user" | "admin";
  banned?: boolean;
  createdAt: Date;
  updatedAt: Date;
  comparePassword(candidatePassword: string): Promise<boolean>;
}

export interface IUserDocument extends Omit<IUser, "id">, Document {}

// API Response types
export interface ApiResponse<T = any> {
  success: boolean;
  data?: T;
  message?: string;
  error?: string;
}

// Extend Express Request globally so req.user is available on all routes
declare global {
  namespace Express {
    interface Request {
      user?: IUser;
    }
  }
}

// Backward-compatible alias — controllers that import AuthRequest still compile
export type AuthRequest = import("express").Request;

export interface JwtPayload {
  userId: string;
  email: string;
  username: string;
  role?: "user" | "admin";
}

// File upload types
export interface FileUpload {
  fieldname: string;
  originalname: string;
  encoding: string;
  mimetype: string;
  size: number;
  destination: string;
  filename: string;
  path: string;
  buffer: Buffer;
}

// Request validation types
export interface RegisterRequest {
  username: string;
  email: string;
  password: string;
  otp?: string;
}

export interface LoginRequest {
  email: string;
  password: string;
  fcmtoken: string;
}

export interface CreateMessageRequest {
  conversationId: string;
  content: string;
  messageType: "text" | "image" | "audio" | "file";
  fileUrl?: string;
  fileName?: string;
  fileSize?: number;
}
