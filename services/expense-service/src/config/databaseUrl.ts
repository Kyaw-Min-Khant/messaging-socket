import dotenv from "dotenv";
dotenv.config();

/**
 * development → DEV_DATABASE_URL (local Postgres)
 * golive / production → DATABASE_URL (hosted, e.g. Neon)
 */
export function isDevelopment(): boolean {
  return process.env.NODE_ENV === "development";
}

export function resolveDatabaseUrl(): string {
  const url = isDevelopment()
    ? process.env.DEV_DATABASE_URL
    : process.env.DATABASE_URL;
  const name = isDevelopment() ? "DEV_DATABASE_URL" : "DATABASE_URL";
  if (!url?.trim()) {
    throw new Error(`${name} is not set for NODE_ENV=${process.env.NODE_ENV}`);
  }
  return url.trim();
}
