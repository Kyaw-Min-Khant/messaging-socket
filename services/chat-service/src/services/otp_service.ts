import crypto from "crypto";
import { redisClient } from "../config/redis";
import User from "../models/User";
import { CustomError, ValidationError } from "./custom_error_service";

const OTP_TTL = 600; // seconds a code stays valid
const RESEND_COOLDOWN = 60;
const MAX_TRIES = 5;
const BREVO_SEND_URL = "https://api.brevo.com/v3/smtp/email";

// smtp-brevo.com is the SMTP *login*, not a mailbox. Using it as From makes
// Brevo accept the request then drop the message before delivery.
const NOT_A_SENDER_DOMAIN = /@(smtp-brevo|smtp-relay\.brevo|sendinblue)\.com$/i;

function mailFrom(): string {
  const raw = (process.env.MAIL_FROM || "").trim();
  return raw.replace(/^["']|["']$/g, "");
}

function fromAddress(from: string): string {
  const angled = /<([^>]+)>/.exec(from);
  return (angled ? angled[1] : from).trim().toLowerCase();
}

function senderName(from: string): string {
  const named = /^(.+?)\s*<[^>]+>$/.exec(from);
  return (named?.[1] ?? process.env.APP_NAME ?? "Messaging App").trim();
}

async function sendOtpEmail(to: string, otp: string): Promise<void> {
  const apiKey = process.env.BREVO_API_KEY?.trim();
  if (!apiKey) {
    throw new CustomError("BREVO_API_KEY is not set.", 503);
  }

  const from = mailFrom();
  const senderEmail = fromAddress(from);
  if (!senderEmail || NOT_A_SENDER_DOMAIN.test(senderEmail)) {
    throw new CustomError(
      "MAIL_FROM must be a sender you verified in Brevo (Senders & IPs), not the SMTP login (@smtp-brevo.com).",
      503,
    );
  }

  const response = await fetch(BREVO_SEND_URL, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "api-key": apiKey,
    },
    body: JSON.stringify({
      sender: { name: senderName(from), email: senderEmail },
      to: [{ email: to }],
      subject: "Your verification code",
      textContent: `Your sign-up code is ${otp}. It expires in 10 minutes.\n\nIf you didn't ask for this, ignore this email.`,
    }),
    signal: AbortSignal.timeout(15_000),
  });

  const body = (await response.json().catch(() => ({}))) as {
    messageId?: string;
    message?: string;
    code?: string;
  };

  if (!response.ok) {
    throw new Error(
      `Brevo ${response.status}${body.code ? ` ${body.code}` : ""}: ${body.message ?? response.statusText}`,
    );
  }
  console.log("OTP email accepted:", body.messageId ?? "(no messageId)");
}

const hash = (otp: string) =>
  crypto.createHash("sha256").update(otp).digest("hex");
const keys = (email: string) => {
  const e = email.trim().toLowerCase();
  return { otp: `otp:${e}`, tries: `otp-tries:${e}`, cool: `otp-cool:${e}` };
};

/** Emails a 6-digit sign-up code. Only its hash is kept, in Redis. */
export async function sendRegisterOtp(email: string): Promise<void> {
  if (await User.exists({ email: email.trim().toLowerCase() })) {
    throw new ValidationError("User with this email already exists");
  }
  const k = keys(email);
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
    await sendOtpEmail(email.trim().toLowerCase(), otp);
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
): Promise<void> {
  const k = keys(email);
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

export async function clearRegisterOtp(email: string): Promise<void> {
  const k = keys(email);
  await redisClient.del([k.otp, k.tries]);
}
