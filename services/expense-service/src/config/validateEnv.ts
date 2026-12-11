/**
 * Fails fast at startup if required configuration is missing.
 *
 * development uses local Postgres (DEV_DATABASE_URL).
 * golive / production use hosted Postgres (DATABASE_URL).
 */

const REQUIRED_PRODUCTION = ["JWT_SECRET", "DATABASE_URL", "CLIENT_URL"] as const;
const REQUIRED_DEVELOPMENT = ["JWT_SECRET", "DEV_DATABASE_URL"] as const;

const RECOMMENDED: Record<string, string> = {
  GEMINI_API_KEY: "slip scan (POST /v1/api/expenses/scan) will fail without it",
};

export function validateEnv(): void {
  const isDev = process.env.NODE_ENV === "development";
  const required = isDev ? REQUIRED_DEVELOPMENT : REQUIRED_PRODUCTION;

  const missing = required.filter((key) => !process.env[key]?.trim());
  const missingRecommended = Object.keys(RECOMMENDED).filter(
    (key) => !process.env[key]?.trim(),
  );

  for (const key of missingRecommended) {
    console.warn(`⚠️  ${key} is not set — ${RECOMMENDED[key]}`);
  }

  if (!isDev && !process.env.INTERNAL_SECRET?.trim()) {
    console.warn(
      "⚠️  INTERNAL_SECRET is not set — this service accepts direct public traffic, bypassing the gateway.",
    );
  }

  if (missing.length === 0) return;

  console.error(
    `\n❌ FATAL: ${missing.length} required environment variable(s) missing ` +
      `for NODE_ENV=${process.env.NODE_ENV ?? "(unset)"}:\n`,
  );
  for (const key of missing) {
    console.error(`   • ${key}`);
  }
  console.error(
    `\nSet DEV_DATABASE_URL for local Postgres (NODE_ENV=development) and ` +
      `DATABASE_URL for Neon/hosted Postgres (NODE_ENV=golive or production).\n`,
  );
  process.exit(1);
}
