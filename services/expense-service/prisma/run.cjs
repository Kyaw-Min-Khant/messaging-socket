/**
 * Runs the Prisma CLI against the URL for the current NODE_ENV.
 * development → DEV_DATABASE_URL; otherwise DATABASE_URL.
 */
const path = require("path");
const { spawnSync } = require("child_process");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const isDev = process.env.NODE_ENV === "development";
const name = isDev ? "DEV_DATABASE_URL" : "DATABASE_URL";
const url = (isDev ? process.env.DEV_DATABASE_URL : process.env.DATABASE_URL)?.trim();

if (!url) {
  console.error(`FATAL: ${name} is not set for NODE_ENV=${process.env.NODE_ENV}`);
  process.exit(1);
}

const args = process.argv.slice(2);
if (args.length === 0) {
  console.error("usage: node prisma/run.cjs <prisma args>");
  process.exit(1);
}

const result = spawnSync("npx", ["prisma", ...args], {
  stdio: "inherit",
  cwd: path.join(__dirname, ".."),
  env: { ...process.env, DATABASE_URL: url },
});
process.exit(result.status ?? 1);
