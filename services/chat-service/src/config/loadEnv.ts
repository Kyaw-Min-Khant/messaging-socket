import dotenv from "dotenv";
import path from "path";

const nodeEnv = process.env.NODE_ENV || "development";
process.env.NODE_ENV = nodeEnv;

const envPath = path.resolve(process.cwd(), `.env.${nodeEnv}`);
const result = dotenv.config({ path: envPath });

// Production on Render has no env file; the platform injects variables.
if (result.error && nodeEnv !== "production") {
  console.warn(`⚠️  Could not load ${envPath}`);
}
