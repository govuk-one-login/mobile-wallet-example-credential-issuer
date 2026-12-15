import { test, expect } from "@playwright/test";

/**
 * Exercises the public DVS document creation flow and verifies the credential
 * offer page returned by the deployed issuer integration.
 */
test("creates a test driving licence and displays its credential offer", async ({
  page,
}) => {
  test.setTimeout(90_000);

  await page.goto("/dvs/start");
  await page.getByRole("button", { name: "Start now" }).click();

  await page
    .getByRole("radio", {
      name: "Issue a new test digital driving licence",
    })
    .check();
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page).toHaveURL(
    /\/dvs\/view-credential-offer\/[0-9a-f-]{36}/i,
    { timeout: 60_000 },
  );
  await expect(
    page.getByRole("heading", {
      name: "Add your document to your test GOV.UK Wallet app",
    }),
  ).toBeVisible();
  await expect(page.locator("#qr-code")).toBeVisible();
  await expect(page.getByRole("link", { name: "Add document" })).toBeVisible();
});
