import { defineConfig } from "@playwright/test";

const junitOutputFile =
  process.env.PLAYWRIGHT_JUNIT_OUTPUT_FILE ?? "./results/regression.xml";

export default defineConfig({
  testDir: "./tests",
  timeout: 30_000,
  use: {
    baseURL: process.env.BASE_URL ?? "http://localhost:8001",
    headless: true,
  },
  reporter: [["list"], ["junit", { outputFile: junitOutputFile }]],
});
