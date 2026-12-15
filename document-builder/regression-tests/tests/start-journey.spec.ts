import { test, expect } from "@playwright/test";

/**
 * Checks the public DVS start journey, which is available in Dev without an
 * interactive One Login authentication session.
 */
test("opens the public DVS journey selector from the start page", async ({
  page,
}) => {
  await page.goto("/dvs/start");
  await expect(page).toHaveTitle(
    /Create or revoke a test digital driving licence/i,
  );

  await page.getByRole("button", { name: "Start now" }).click();

  await expect(page).toHaveURL(/\/dvs\/select-journey$/);
  await expect(
    page.getByRole("heading", {
      name: "What do you want to do with the test digital driving licence?",
    }),
  ).toBeVisible();
});
