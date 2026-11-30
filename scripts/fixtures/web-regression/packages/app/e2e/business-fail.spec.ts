import { test, expect } from "@playwright/test";
// 仅在 FIXTURE_BUSINESS_FAIL=1 时失败，用于验证业务失败定位到执行阶段。
test("business assertion", async ({ page }) => {
  await page.goto("data:text/html,<h1>ok</h1>");
  await expect(page.locator("h1")).toHaveText(process.env.FIXTURE_BUSINESS_FAIL ? "nope" : "ok");
});
