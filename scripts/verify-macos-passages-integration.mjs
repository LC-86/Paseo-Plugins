// Runs the passage-comment integration smoke against an installed Paseo.app copy in the ai-test
// macOS VM. Usage: node scripts/verify-macos-passages-integration.mjs /Applications/Paseo.app
// Only the app archive, the plugin source and the recorder fixture leave this machine; the app is
// not launched here, and the machine's own daemon and profile are not touched.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scripts = path.dirname(fileURLToPath(import.meta.url));
const app = path.resolve(process.argv[2] ?? "");
const focus = process.argv[3];
assert.ok(app.endsWith(".app") && process.argv.length <= 4 && (!focus || ["--reverse-mixed-only", "--mixed-code-only", "--markdown-only", "--retry-followup"].includes(focus)),
  "Usage: verify-macos-passages-integration.mjs <Paseo.app> [--reverse-mixed-only|--mixed-code-only|--markdown-only|--retry-followup]");
const sha = async (file) => {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
};
async function inventory(root, rel = "") {
  const out = [];
  for (const entry of await readdir(path.join(root, rel), { withFileTypes: true })) {
    const name = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...(await inventory(root, name)));
    else out.push([name, await sha(path.join(root, name))]);
  }
  return out.sort(([a], [b]) => (a < b ? -1 : 1));
}
const dirSha = async (dir) =>
  createHash("sha256").update(JSON.stringify(await inventory(dir))).digest("hex");
const git = (...args) => execFileSync("git", ["-C", scripts, ...args], { encoding: "utf8" }).trim();

const stage = await mkdtemp(path.join(tmpdir(), "paseo-passages-integration-stage-"));
try {
  const contents = path.join(app, "Contents");
  const info = execFileSync("plutil", ["-extract", "CFBundleShortVersionString", "raw", path.join(contents, "Info.plist")], { encoding: "utf8" }).trim();
  execFileSync("codesign", ["--verify", "--deep", "--strict", app]);
  const appFingerprint = {
    version: info,
    asarSha256: await sha(path.join(contents, "Resources/app.asar")),
    codeResourcesSha256: await sha(path.join(contents, "_CodeSignature/CodeResources")),
    rendererSha256: await dirSha(path.join(contents, "Resources/app-dist")),
  };
  execFileSync("ditto", ["-c", "-k", "--keepParent", app, path.join(stage, "candidate.zip")]);
  const script = "smoke-macos-passages-integration.mjs";
  await cp(path.join(scripts, script), path.join(stage, script));
  const verdictModule = 'retry-verdicts.mjs';
  await cp(path.join(scripts, verdictModule), path.join(stage, verdictModule));
  const filter = { recursive: true, filter: (s) => !["node_modules", ".git"].includes(path.basename(s)) };
  await cp(path.join(scripts, "../plugins/composer-enhancement"), path.join(stage, "plugin"), filter);
  await cp(path.join(scripts, "../tests/web-fixtures/prompt-recorder-provider"), path.join(stage, "recorder"), filter);
  const evidence = {
    app: path.basename(app),
    scope: focus ?? "all",
    appFingerprint,
    pluginSha256: await dirSha(path.join(stage, "plugin")),
    recorderSha256: await dirSha(path.join(stage, "recorder")),
    smokeSha256: await sha(path.join(stage, script)),
    retryVerdictsSha256: await sha(path.join(stage, verdictModule)),
    archiveSha256: await sha(path.join(stage, "candidate.zip")),
    project: { head: git("rev-parse", "HEAD"), dirty: git("status", "--porcelain", "--", "..") !== "" },
  };
  const install = "npm install --prefer-offline --no-audit --no-fund --no-package-lock @playwright/test@1.58.2";
  const command = `ditto -x -k candidate.zip . && ${install} && node ${script} "$PWD/${path.basename(app)}" "$PWD" "$PWD/plugin" "$PWD/recorder"${focus ? ` ${focus}` : ""}`;
  let output = "";
  const child = spawn("ai-test", ["run", "--type", "macos-gui", "--project", stage, "--timeout", "1500", "--agent", "paseo-passages-integration", "--", command], { stdio: ["ignore", "pipe", "inherit"] });
  child.stdout.setEncoding("utf8").on("data", (chunk) => { output += chunk; process.stdout.write(chunk); });
  const exit = await new Promise((resolve) => child.once("close", (code) => resolve(code ?? 1)));
  const runDir = output.match(/^AI_TEST_RUN_DIR=(.+)$/m)?.[1]?.trim();
  if (runDir) {
    const summary = JSON.parse(await readFile(path.join(runDir, "summary.json"), "utf8"));
    const file = path.join(runDir, "paseo-verification.json");
    await writeFile(file, JSON.stringify({ ...evidence, runId: summary.run_id, status: summary.status }, null, 2) + "\n");
    console.log(file);
  }
  process.exitCode = exit;
} finally {
  await rm(stage, { recursive: true, force: true });
}
