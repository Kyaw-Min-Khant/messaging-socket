import { PrismaClient } from "@prisma/client";
import { isDevelopment, resolveDatabaseUrl } from "./databaseUrl";

declare global {
  // eslint-disable-next-line no-var
  var __expensePrisma: PrismaClient | undefined;
}

export const prisma =
  global.__expensePrisma ??
  new PrismaClient({
    datasources: { db: { url: resolveDatabaseUrl() } },
    log: ["warn", "error"],
  });

if (isDevelopment()) {
  global.__expensePrisma = prisma;
}
