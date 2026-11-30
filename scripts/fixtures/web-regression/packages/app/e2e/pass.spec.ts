import { test, expect } from "@playwright/test";
test("loads a page", async ({ page }) => {
  await page.goto("data:text/html,<h1>ok</h1>");
  await expect(page.locator("h1")).toHaveText("ok");
});
