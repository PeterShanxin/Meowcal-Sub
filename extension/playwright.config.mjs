import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/browser",
  outputDir: "../test-results/extension",
  forbidOnly: Boolean(process.env.CI),
  fullyParallel: true,
  // Windows keeps one registration of the native program for all browsers of the user.
  workers: process.platform === "win32" ? 1 : process.env.CI ? 2 : undefined,
  retries: 0,
  timeout: 30_000,
  use: { actionTimeout: 5000 },
});
