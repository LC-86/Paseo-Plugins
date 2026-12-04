// Composer Enhancement: inline images in the first message of a newly created agent.
// prepare-host.sh copies this file into packages/app/e2e/browser/.
import path from "node:path";
import type { Page } from "@playwright/test";
import { buildHostWorkspaceRoute } from "@/utils/host-routes";
import { expect, test } from "../support/fixtures";
import {
  composerLocator,
  expectComposerVisible,
  openAttachmentMenu,
} from "../support/helpers/composer";
import { installLocalDesktopHost } from "../support/helpers/local-desktop-host";
import {
  allowPluginExecution,
  pluginApprovalSheet,
} from "../support/helpers/plugin-execution-approval";
import {
  connectNewWorkspaceDaemonClient,
  openGlobalNewWorkspaceComposer,
  selectWorkspaceIsolation,
} from "../support/helpers/new-workspace";
import { seedWorkspace } from "../support/helpers/seed-client";
import { getServerId } from "../support/helpers/server-id";
import {
  createAgentTabFromMenu,
  waitForWorkspaceTabsVisible,
} from "../support/helpers/workspace-tabs";

const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X1r0AAAAASUVORK5CYII=";

// Native storage is the test boundary; keep bytes addressable through the real attachment UI.
async function stubDesktopImageStorage(page: Page) {
  await page.evaluate((fixture) => {
    const desktop = window.paseoDesktop;
    const invoke = desktop?.invoke;
    if (!desktop || !invoke) throw new Error("Desktop bridge is unavailable");
    let picked = 0;
    const saved = new Map<string, string>();
    desktop.dialog = {
      open: async () => `/fixture/${++picked === 1 ? "before" : "after"}.png`,
    };
    desktop.invoke = async (command, args = {}) => {
      if (command === "copy_attachment_file" || command === "write_attachment_base64") {
        const bytes = command === "copy_attachment_file" ? fixture : String(args.base64);
        const file = `/fixture/attachments/${String(args.attachmentId)}`;
        saved.set(file, bytes);
        return { path: file, byteSize: atob(bytes).length };
      }
      if (command === "read_file_base64") return saved.get(String(args.path)) ?? "";
      if (command === "delete_attachment_file") return saved.delete(String(args.path));
      if (command === "garbage_collect_attachment_files") return 0;
      return invoke(command, args);
    };
  }, PNG);
}

for (const entry of ["new workspace", "new conversation draft"] as const) {
  test(`keeps two images inline in the first message through ${entry} creation and refresh`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const plugin = path.resolve(__dirname, "../../../../composer-enhancement-plugin");
    await installLocalDesktopHost(page, plugin, "darwin");
    // Paseo 0.19 asks once before running a newly installed plugin in this app.
    await page.addLocatorHandler(pluginApprovalSheet(page), () => allowPluginExecution(page));
    const client = await connectNewWorkspaceDaemonClient({ ownProjects: false });
    const previous = await client.getDaemonConfig();
    const workspace = await seedWorkspace({ repoPrefix: "inline-image-create-" });
    try {
      await client.patchDaemonConfig({ pluginsEnabled: true });
      await client.installDirectoryPlugin(plugin);
      await page.goto(buildHostWorkspaceRoute(getServerId(), workspace.workspaceId));
      await waitForWorkspaceTabsVisible(page);
      if (entry === "new workspace") {
        await openGlobalNewWorkspaceComposer(page);
        await selectWorkspaceIsolation(page, "worktree");
      } else await createAgentTabFromMenu(page);
      await expectComposerVisible(page);
      const input = composerLocator(page);
      const images = input.getByTestId("composer-inline-image");
      await stubDesktopImageStorage(page);

      await input.fill("先看");
      await openAttachmentMenu(page);
      await page.getByTestId("message-input-attachment-menu-item-image").click();
      await expect(images).toHaveCount(1);
      await input.focus();
      await input.press("Control+End");
      await page.keyboard.insertText("再看");
      await openAttachmentMenu(page);
      await page.getByTestId("message-input-attachment-menu-item-image").click();
      await expect(images).toHaveCount(2);
      await input.focus();
      await input.press("Control+End");
      await page.keyboard.insertText("比较差异。");
      await expect(images.nth(0)).toContainText("before.png");
      await expect(images.nth(1)).toContainText("after.png");

      if (entry === "new workspace") await page.getByTestId("workspace-create-submit").click();
      else await input.press("Enter");

      const message = page.getByTestId("user-message").filter({ hasText: "比较差异" });
      const sentImages = message.getByTestId("sent-inline-image");
      const expectInline = async () => {
        await expect(message).toHaveAttribute("aria-busy", "false", { timeout: 30_000 });
        await expect(sentImages).toHaveCount(2, { timeout: 30_000 });
        await expect(sentImages.nth(0)).toContainText("before.png");
        await expect(sentImages.nth(1)).toContainText("after.png");
        await expect(message).toHaveText(/先看.*before[.]png.*再看.*after[.]png.*比较差异。/);
        // No separate thumbnail row above the text.
        await expect(
          message.getByRole("button", { name: /^(Open image attachment|打开图片附件)$/ }),
        ).toHaveCount(0);
      };
      await expectInline();
      await message.scrollIntoViewIfNeeded();
      await page.screenshot({ path: test.info().outputPath("inline-images-created.png") });
      await page.reload();
      await expectInline();
      await message.scrollIntoViewIfNeeded();
      await page.screenshot({ path: test.info().outputPath("inline-images-restored.png") });
    } catch (error) {
      await page.screenshot({ path: test.info().outputPath("inline-images-failure.png") });
      throw error;
    } finally {
      await workspace.cleanup();
      await client.removePlugin("composer-enhancement");
      await client.patchDaemonConfig({ pluginsEnabled: previous.config.pluginsEnabled });
      await client.close();
    }
  });
}
