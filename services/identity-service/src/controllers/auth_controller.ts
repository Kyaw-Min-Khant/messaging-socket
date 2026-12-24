import { NextFunction, Request, Response } from "express";
import { AuthRequest, RegisterRequest, LoginRequest } from "../types";
import auth_service from "../services/auth_service";
import User from "../models/User";
import { invalidateUserCache } from "../middleware/auth";
import {
  UnauthorizedError,
  ValidationError,
} from "../services/custom_error_service";
import {
  clearRegisterOtp,
  consumeResetToken,
  issueResetToken,
  sendRegisterOtp,
  sendResetOtp,
  verifyRegisterOtp,
} from "../services/otp_service";

const isEmail = (v: unknown): v is string =>
  typeof v === "string" && /^\S+@\S+\.\S+$/.test(v);
const isPassword = (v: unknown): v is string =>
  typeof v === "string" && v.length >= 6;

// @desc    Email a sign-up code
// @route   POST /api/auth/register/send-otp
export const sendOtp = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { email } = req.body ?? {};
    if (!isEmail(email)) {
      throw new ValidationError("A valid email is required");
    }
    await sendRegisterOtp(email);
    res.json({ success: true, message: "Verification code sent" });
  } catch (error) {
    next(error);
  }
};

export const register = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { username, email, password, otp }: RegisterRequest = req.body;

    if (!username || !email || !password || !otp) {
      throw new ValidationError("All fields are required");
    }

    if (username.length < 3 || password.length < 6) {
      throw new ValidationError(
        "Username must be at least 3 characters long and password must be at least 6 characters long",
      );
    }

    await verifyRegisterOtp(email, otp);
    await auth_service.register({
      username,
      email,
      password,
    });
    // Cleared only after the account exists, so a taken username doesn't burn the code.
    await clearRegisterOtp(email);

    res.status(201).json({
      success: true,
      message: "User registered successfully",
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Email a password-reset code
// @route   POST /api/auth/password/forgot
export const forgotPassword = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { email } = req.body ?? {};
    if (!isEmail(email)) throw new ValidationError("A valid email is required");
    await sendResetOtp(email);
    // Same reply whether or not the account exists.
    res.json({
      success: true,
      message: "If that email is registered, a reset code has been sent",
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Check the emailed reset code; on success returns a one-time resetToken
// @route   POST /api/auth/password/verify-otp
export const verifyResetOtp = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { email, otp } = req.body ?? {};
    if (!isEmail(email) || !otp) {
      throw new ValidationError("Email and code are required");
    }
    await verifyRegisterOtp(email, otp, "reset");
    // The code is spent here; the token carries the reset to the next screen.
    await clearRegisterOtp(email, "reset");
    const resetToken = await issueResetToken(email);
    res.json({ success: true, message: "Code verified", data: { resetToken } });
  } catch (error) {
    next(error);
  }
};

// @desc    Set a new password with the resetToken from verify-otp
//          (or, for older app builds, with email + otp directly)
// @route   POST /api/auth/password/reset
export const resetPassword = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { email, otp, resetToken, password, confirmPassword } =
      req.body ?? {};
    // Validate before spending the token, so a typo doesn't burn it.
    if (!isPassword(password)) {
      throw new ValidationError("Password must be at least 6 characters long");
    }
    if (confirmPassword !== undefined && confirmPassword !== password) {
      throw new ValidationError("Passwords do not match");
    }

    if (resetToken) {
      const tokenEmail = await consumeResetToken(resetToken);
      await auth_service.resetPassword(tokenEmail, password);
    } else {
      if (!isEmail(email) || !otp) {
        throw new ValidationError("resetToken (or email and code) is required");
      }
      await verifyRegisterOtp(email, otp, "reset");
      await auth_service.resetPassword(email, password);
      await clearRegisterOtp(email, "reset");
    }
    res.json({ success: true, message: "Password has been reset" });
  } catch (error) {
    next(error);
  }
};

// @desc    Change password while logged in
// @route   PUT /api/auth/password
// @access  Private
export const changePassword = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    if (!req.user) throw new UnauthorizedError("User not found");
    const { currentPassword, newPassword } = req.body ?? {};
    if (typeof currentPassword !== "string" || !currentPassword) {
      throw new ValidationError("Current password is required");
    }
    if (!isPassword(newPassword)) {
      throw new ValidationError(
        "New password must be at least 6 characters long",
      );
    }
    if (currentPassword === newPassword) {
      throw new ValidationError(
        "New password must differ from the current one",
      );
    }
    await auth_service.changePassword(
      String(req.user.id),
      currentPassword,
      newPassword,
    );
    res.json({ success: true, message: "Password changed" });
  } catch (error) {
    next(error);
  }
};

// @desc    Login user
// @route   POST /api/auth/login
// @access  Public
const MAX_AGE_SEC = 15 * 24 * 60 * 60;

function setAuthCookie(res: Response, token: string): void {
  const isDeployed = process.env.NODE_ENV !== "development";

  if (isDeployed) {
    // SameSite=None; Partitioned (CHIPS) — required for cross-site cookies on
    // Safari ITP and Chrome CHIPS. vercel.app and onrender.com are different
    // registrable domains, so standard SameSite=None alone is blocked on iOS Safari.
    res.setHeader(
      "Set-Cookie",
      `token=${token}; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=${MAX_AGE_SEC}; Path=/`,
    );
  } else {
    res.cookie("token", token, {
      httpOnly: true,
      secure: false,
      sameSite: "lax",
      maxAge: MAX_AGE_SEC * 1000,
    });
  }
}

function clearAuthCookie(res: Response): void {
  const isDeployed = process.env.NODE_ENV !== "development";

  if (isDeployed) {
    res.setHeader(
      "Set-Cookie",
      `token=; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=0; Path=/`,
    );
  } else {
    res.clearCookie("token", { httpOnly: true, sameSite: "lax" });
  }
}

export const login = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { email, password, fcmtoken }: LoginRequest = req.body;
    if (!email || !password) {
      throw new ValidationError("Email and password are required");
    }
    const { user, token } = await auth_service.login({
      email,
      password,
      fcmtoken,
    });
    setAuthCookie(res, token);
    res.json({
      success: true,
      data: { user, token },
      message: "Login successful",
    });
  } catch (error) {
    console.log(error, "Error");
    next(error);
  }
};

// @desc    Get current user
// @route   GET /api/auth/user
// @access  Private
export const getUser = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const user = req.user;

    if (!user) {
      throw new UnauthorizedError("User not found");
    }

    res.json({
      success: true,
      data: {
        user: {
          id: user.id,
          username: user.username,
          email: user.email,
          avatar: user.avatar,
          role: user.role ?? "user",
          createdAt: user.createdAt,
          updatedAt: user.updatedAt,
        },
      },
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Update FCM token (called by Flutter when Firebase refreshes the token)
// @route   PUT /api/auth/fcmtoken
// @access  Private
export const updateFcmToken = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    if (!req.user) throw new UnauthorizedError("User not found");
    const { fcmtoken } = req.body;
    if (!fcmtoken || typeof fcmtoken !== "string") {
      res.status(400).json({ success: false, error: "fcmtoken is required" });
      return;
    }
    await User.findByIdAndUpdate(req.user.id, { fcmtoken });
    await invalidateUserCache(String(req.user.id));
    res.json({ success: true, message: "FCM token updated" });
  } catch (error) {
    next(error);
  }
};

// @desc    Logout user
// @route   POST /api/auth/logout
// @access  Private
export const logout = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const user = req.user;

    if (!user) {
      throw new UnauthorizedError("User not found");
    }

    clearAuthCookie(res);
    res.json({
      success: true,
      message: "Logout successful",
    });
  } catch (error) {
    next(error);
  }
};
