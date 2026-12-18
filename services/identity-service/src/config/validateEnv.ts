/**
 * Fails fast at startup if required configuration is missing, listing every
 * missing variable at once.
 *
 * Both environments use the same names. `.env.development` and
 * `.env.production` supply different values; nothing here switches on DEV_*.
 */

const REQUIRED_PRODUCTION = [
  "JWT_SECRET",
  "MONGODB_URI",
  "REDIS_URL",
  "REDIS_PORT",
  "REDIS_PASSWORD",
  "CLIENT_URL",
  "FIREBASE_PROJECT_ID",
  "FIREBASE_PRIVATE_KEY",
  "FIREBASE_CLIENT_EMAIL",
  "RESEND_API_KEY",
  "MAIL_FROM",
] as const;

const REQUIRED_DEVELOPMENT = ["JWT_SECRET", "MONGODB_URI"] as const;

export function validateEnv(): void {
  const isDev = process.env.NODE_ENV === "development";
  const required = isDev ? REQUIRED_DEVELOPMENT : REQUIRED_PRODUCTION;
  const missing = required.filter((key) => !process.env[key]?.trim());

  if (missing.length === 0) return;

  console.error(
    `\n❌ FATAL: ${missing.length} required environment variable(s) missing ` +
      `for NODE_ENV=${process.env.NODE_ENV ?? "(unset)"}:\n`,
  );
  for (const key of missing) {
    console.error(`   • ${key}`);
  }
  console.error(
    `\nLocal: services/identity-service/.env.${process.env.NODE_ENV}\n` +
      `Render: the "sync: false" entries in render.yaml — fill them in the ` +
      `dashboard (Environment tab).\n`,
  );
  process.exit(1);
}
