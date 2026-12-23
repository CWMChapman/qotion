import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  out: "./src/db/migrations",
  schema: ["./src/modules/*/tables.ts", "./src/db/tables.ts"],
  dbCredentials: { url: process.env.DATABASE_URL ?? "" },
});
