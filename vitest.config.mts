import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": path.resolve("src") } },
  test: {
    globalSetup: "./tests/global-setup.ts",
    fileParallelism: false,
    testTimeout: 30_000,
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@localhost:5432/prowider_test",
      PAYMENT_WEBHOOK_SECRET: "test-webhook-secret-123456",
      TEST_TOOLS_PASSWORD: "test-password",
      SESSION_SECRET: "test-session-secret-123456",
    },
  },
});
