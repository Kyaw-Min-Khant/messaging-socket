import mongoose, { Schema, Document } from "mongoose";
import bcrypt from "bcryptjs";
import jwt, { SignOptions } from "jsonwebtoken";

export interface IUser extends Document {
  username: string;
  email: string;
  password: string;
  avatar?: string;
  fcmtoken: string;
  role: "user" | "admin";
  banned: boolean;
  createdAt: Date;
  updatedAt: Date;
  comparePassword(candidatePassword: string): Promise<boolean>;
  generateAuthToken(): string;
}

const userSchema = new Schema<IUser>(
  {
    username: {
      type: String,
      required: [true, "Username is required"],
      unique: true,
      trim: true,
      minlength: [3, "Username must be at least 3 characters long"],
      maxlength: [30, "Username cannot exceed 30 characters"],
    },
    email: {
      type: String,
      required: [true, "Email is required"],
      unique: true,
      lowercase: true,
      trim: true,
      match: [
        /^\w+([.-]?\w+)*@\w+([.-]?\w+)*(\.\w{2,3})+$/,
        "Please enter a valid email",
      ],
    },
    password: {
      type: String,
      required: [true, "Password is required"],
      minlength: [6, "Password must be at least 6 characters long"],
    },
    avatar: {
      type: String,
      default: null,
    },
    fcmtoken: {
      type: String,
      default: null,
    },
    // Set the first admin by hand: db.users.updateOne({email}, {$set:{role:"admin"}})
    role: {
      type: String,
      enum: ["user", "admin"],
      default: "user",
    },
    // Enforced by identity-service (login + auth middleware) and, for every
    // other service, by the gateway's blocklist.
    banned: {
      type: Boolean,
      default: false,
      index: true,
    },
  },
  {
    timestamps: true,
  },
);

// Hash password before saving
userSchema.pre("save", async function (next) {
  if (!this.isModified("password")) return next();

  try {
    const salt = await bcrypt.genSalt(12);
    this.password = await bcrypt.hash(this.password, salt);
    next();
  } catch (error) {
    next(error as Error);
  }
});

// Compare password method
userSchema.methods.comparePassword = async function (
  candidatePassword: string,
): Promise<boolean> {
  return bcrypt.compare(candidatePassword, this.password);
};

// Generate JWT token
userSchema.methods.generateAuthToken = function (): string {
  const options = {
    expiresIn: process.env.JWT_EXPIRES_IN || "15d",
  } as SignOptions;

  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("JWT_SECRET is not defined in environment variables");
  }

  return jwt.sign(
    {
      userId: this._id,
      email: this.email,
      username: this.username,
      role: this.role ?? "user",
    },
    secret,
    options,
  );
};

// Online/last-seen state is owned by messaging-service (Redis), not stored here.

export default mongoose.model<IUser>("User", userSchema);
