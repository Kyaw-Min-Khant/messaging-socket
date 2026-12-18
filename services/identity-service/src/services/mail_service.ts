import { CustomError } from "./custom_error_service";

const RESEND_URL = "https://api.resend.com/emails";

function mailFrom(): string {
  const raw = (process.env.MAIL_FROM || "").trim().replace(/^["']|["']$/g, "");
  if (!raw) {
    throw new CustomError(
      "MAIL_FROM is not set on identity-service. Example: Messaging App <noreply@yourdomain.com>",
      503,
    );
  }
  if (!raw.includes("@")) {
    return `${process.env.APP_NAME || "Messaging App"} <noreply@${raw.replace(/^https?:\/\//, "").replace(/\/.*$/, "")}>`;
  }
  return raw;
}

export async function sendMail(options: {
  to: string;
  subject: string;
  text: string;
}): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    throw new CustomError("RESEND_API_KEY is not set on identity-service.", 503);
  }

  const from = mailFrom();
  const response = await fetch(RESEND_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [options.to],
      subject: options.subject,
      text: options.text,
    }),
    signal: AbortSignal.timeout(15_000),
  });

  const body = (await response.json().catch(() => ({}))) as {
    id?: string;
    message?: string;
    name?: string;
  };

  if (!response.ok) {
    throw new Error(
      `Resend ${response.status}${body.name ? ` ${body.name}` : ""}: ${body.message ?? response.statusText}`,
    );
  }
  console.log("OTP email accepted:", body.id ?? "(no id)");
}
