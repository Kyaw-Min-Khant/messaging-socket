import dotenv from "dotenv";
dotenv.config();

import { validateEnv } from "./config/validateEnv";
validateEnv();

import app from "./app";
import { prisma } from "./config/prisma";
import { isDevelopment } from "./config/databaseUrl";
import { registerShutdown } from "@app/shared-config";

// Log but do not exit: one rejected promise should not drop every in-flight
// response and sever the Postgres pool.
process.on("unhandledRejection", (reason) => {
  console.error("Unhandled promise rejection:", reason);
});
process.on("uncaughtException", (err) => {
  console.error("Uncaught exception:", err);
  process.exit(1);
});

const PORT = process.env.PORT || 4004;

const startServer = async () => {
  try {
    await prisma.$connect();
    const server = app.listen(PORT, () => {
      console.log(`💰 Expense service running on port ${PORT}`);
      console.log(`🔧 Environment: ${process.env.NODE_ENV || "development"}`);
      console.log(
        `📦 Postgres: ${isDevelopment() ? "DEV_DATABASE_URL (local)" : "DATABASE_URL (hosted)"}`,
      );
    });

    registerShutdown(server, [() => prisma.$disconnect()], {
      name: "expense-service",
    });
  } catch (error) {
    console.error("❌ Failed to start expense-service:", error);
    process.exit(1);
  }
};

startServer();
