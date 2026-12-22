import crypto from "crypto";
import { redisClient } from "../config/redis";
import User from "../models/User";
import { CustomError, ValidationError } from "./custom_error_service";
import { sendMail } from "./mail_service";

const OTP_TTL = 600; // seconds a code stays valid
const RESEND_COOLDOWN = 60;
const MAX_TRIES = 5;

const hash = (otp: string) =>
  crypto.createHash("sha256").update(otp).digest("hex");
export type OtpPurpose = "register" | "reset";
const keys = (email: string, purpose: OtpPurpose = "register") => {
  // Register keeps its original key names so codes already in flight still work.
  const e =
    (purpose === "register" ? "" : `${purpose}:`) + email.trim().toLowerCase();
  return { otp: `otp:${e}`, tries: `otp-tries:${e}`, cool: `otp-cool:${e}` };
};

/** Emails a 6-digit sign-up code. Only its hash is kept, in Redis. */
export async function sendRegisterOtp(email: string): Promise<void> {
  if (await User.exists({ email: email.trim().toLowerCase() })) {
    throw new ValidationError("User with this email already exists");
  }
  await issueOtp(email, "register", "Your verification code", "sign-up code");
}

/** Emails a 6-digit password-reset code. Silently does nothing for unknown emails. */
export async function sendResetOtp(email: string): Promise<void> {
  if (!(await User.exists({ email: email.trim().toLowerCase() }))) return;
  await issueOtp(email, "reset", "Reset your password", "password reset code");
}

async function issueOtp(
  email: string,
  purpose: OtpPurpose,
  subject: string,
  label: string,
): Promise<void> {
  const k = keys(email, purpose);
  const fresh = await redisClient.set(k.cool, "1", {
    NX: true,
    EX: RESEND_COOLDOWN,
  });
  if (!fresh) {
    throw new ValidationError(
      "Please wait a minute before requesting another code",
    );
  }

  const otp = crypto.randomInt(100000, 1000000).toString();
  await redisClient.setEx(k.otp, OTP_TTL, hash(otp));
  await redisClient.del(k.tries);
  try {
    await sendMail({
      to: email.trim().toLowerCase(),
      subject,
      text: `Your ${label} is ${otp}. It expires in 10 minutes.\n\nIf you didn't ask for this, ignore this email.`,
    });
  } catch (err) {
    console.error("OTP email failed:", err);
    await redisClient.del([k.otp, k.cool]);
    throw new CustomError("Couldn't send the code. Try again.", 503);
  }
}

/** Throws unless `otp` is the live code for `email`. Leaves it in place; call clearRegisterOtp once used. */
export async function verifyRegisterOtp(
  email: string,
  otp: string,
  purpose: OtpPurpose = "register",
): Promise<void> {
  const k = keys(email, purpose);
  const stored = await redisClient.get(k.otp);
  if (!stored) throw new ValidationError("Code expired. Request a new one");
  if (stored === hash(String(otp).trim())) return;

  const tries = await redisClient.incr(k.tries);
  if (tries === 1) await redisClient.expire(k.tries, OTP_TTL);
  if (tries >= MAX_TRIES) {
    await redisClient.del([k.otp, k.tries]);
    throw new ValidationError("Too many wrong codes. Request a new one");
  }
  throw new ValidationError("Wrong code");
}

/**
 * Step 2 of forgot-password: the code checked out, so swap it for a random
 * single-use token (valid as long as a code) that authorizes setting a new password.
 */
export async function issueResetToken(email: string): Promise<string> {
  const token = crypto.randomBytes(32).toString("hex");
  await redisClient.setEx(
    `reset-token:${hash(token)}`,
    OTP_TTL,
    email.trim().toLowerCase(),
  );
  return token;
}

/** Returns the token's email and deletes it, so it works exactly once. */
export async function consumeResetToken(token: string): Promise<string> {
  const email = await redisClient.getDel(`reset-token:${hash(String(token))}`);
  if (!email) {
    throw new ValidationError("Reset session expired. Request a new code");
  }
  return email;
}

export async function clearRegisterOtp(
  email: string,
  purpose: OtpPurpose = "register",
): Promise<void> {
  const k = keys(email, purpose);
  await redisClient.del([k.otp, k.tries]);
}
