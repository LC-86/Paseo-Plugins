import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scripts = path.dirname(fileURLToPath(import.meta.url));
const playwright = "@playwright/test@1.58.2";
const trialName = "Paseo Composer Trial.app";

async function fileSha256(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

async function rendererInventory(root, relative = "") {
  const entries = await readdir(path.join(root, relative), { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const name = relative ? relative + "/" + entry.name : entry.name;
    if (entry.isDirectory()) {
      files.push(...(await rendererInventory(root, name)));
    } else {
      assert.ok(entry.isFile(), `Unexpected renderer entry: ${name}`);
      files.push([name, await fileSha256(path.join(root, name))]);
    }
  }
  return files;
}

async function fingerprint(app) {
  const contents = path.join(app, "Contents");
  const files = await rendererInventory(path.join(contents, "Resources", "app-dist"));
  files.sort(([left], [right]) => (left < right ? -1 : left === right ? 0 : 1));
  return {
    rendererSha256: createHash("sha256").update(JSON.stringify(files)).digest("hex"),
    signatureResourcesSha256: await fileSha256(
      path.join(contents, "_CodeSignature", "CodeResources"),
    ),
    asarSha256: await fileSha256(path.join(contents, "Resources", "app.asar")),
  };
}

async function writeJson(file, value) {
  await writeFile(file, JSON.stringify(value, null, 2) + "\n");
}

function run(command, args, onOutput) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ["inherit", onOutput ? "pipe" : "inherit", "inherit"],
    });
    if (onOutput) child.stdout.setEncoding("utf8").on("data", onOutput);
    child.once("error", reject);
    child.once("close", (code) => resolve(code ?? 1));
  });
}

async function requireSuccess(command, args) {
  assert.equal(await run(command, args), 0, command + " failed");
}

async function buildRecord(profile, app, projectCommit, upstreamCommit, sourceState) {
  assert.ok(["trial", "daily"].includes(profile));
  assert.match(projectCommit, /^[0-9a-f]{40}$/);
  assert.match(upstreamCommit, /^[0-9a-f]{40}$/);
  assert.ok(["clean", "dirty"].includes(sourceState));
  const file = app + ".build.json";
  await writeJson(file, {
    profile,
    projectCommit,
    upstreamCommit,
    sourceState,
    bundle: path.basename(app),
    fingerprint: await fingerprint(app),
  });
  console.log(file);
}

async function verify(check, app, current) {
  assert.ok(["references", "lightbox", "replacement", "passages"].includes(check));
  const isReplacement = check === "replacement";
  assert.equal(Boolean(current), isReplacement, "Only replacement checks take the current .app");
  const record = JSON.parse(await readFile(app + ".build.json", "utf8"));
  assert.equal(record.profile, isReplacement ? "daily" : "trial");
  assert.equal(path.basename(app), isReplacement ? "Paseo.app" : trialName);
  assert.equal(record.bundle, path.basename(app));
  assert.deepEqual(await fingerprint(app), record.fingerprint);
  await requireSuccess("codesign", ["--verify", "--deep", "--strict", app]);
  const stage = await mkdtemp(path.join(tmpdir(), "paseo-macos-verify-"));
  try {
    const archive = path.join(stage, "candidate.zip");
    await requireSuccess("ditto", ["-c", "-k", "--keepParent", app, archive]);
    assert.deepEqual(await fingerprint(app), record.fingerprint);
    const script =
      {
        replacement: "smoke-macos-daily.mjs",
        passages: "smoke-macos-passages.mjs",
      }[check] ?? "smoke-macos-trial.mjs";
    await cp(path.join(scripts, script), path.join(stage, script));
    const install = `npm install --prefer-offline --no-audit --no-fund --no-package-lock ${playwright}`;
    let currentArchiveSha256;
    let pluginSha256;
    let command;
    if (isReplacement || check === "passages") {
      // The plugin under test is installed from this repository's source, like a user would.
      const plugin = path.join(stage, "plugin");
      await cp(path.join(scripts, "../plugins/composer-enhancement"), plugin, {
        recursive: true,
        filter: (source) => !["node_modules", ".git"].includes(path.basename(source)),
      });
      pluginSha256 = createHash("sha256")
        .update(JSON.stringify((await rendererInventory(plugin)).sort()))
        .digest("hex");
    }
    if (check === "passages") {
      command = `ditto -x -k candidate.zip . && ${install} && node ${script} "$PWD/${trialName}" "$PWD" "$PWD/plugin"`;
    } else if (isReplacement) {
      const currentArchive = path.join(stage, "current.zip");
      assert.equal(path.basename(current), "Paseo.app");
      await requireSuccess("ditto", ["-c", "-k", "--keepParent", current, currentArchive]);
      currentArchiveSha256 = await fileSha256(currentArchive);
      command = `mkdir current candidate && ditto -x -k current.zip current && ditto -x -k candidate.zip candidate && ${install} && node smoke-macos-daily.mjs current/Paseo.app candidate/Paseo.app plugin`;
    } else {
      const toggle =
        check === "lightbox" ? "PASEO_TEST_LIGHTBOX_CLOSE" : "PASEO_TEST_SENT_REFERENCES";
      command = `ditto -x -k candidate.zip . && ${install} && ${toggle}=1 node smoke-macos-trial.mjs "$PWD/${trialName}" "$PWD"`;
    }
    const archiveSha256 = await fileSha256(archive);
    const smokeSha256 = await fileSha256(path.join(stage, script));
    let output = "";
    const exit = await run(
      "ai-test",
      [
        "run",
        "--type",
        "macos-gui",
        "--project",
        stage,
        "--timeout",
        check === "passages" ? "600" : "180",
        "--agent",
        `paseo-${check}`,
        "--",
        command,
      ],
      (chunk) => {
        output += chunk;
        process.stdout.write(chunk);
      },
    );
    const runDir = output.match(/^AI_TEST_RUN_DIR=(.+)$/m)?.[1]?.trim();
    assert.ok(runDir || exit !== 0, "The test passed without a run directory");
    if (runDir) {
      const summary = JSON.parse(await readFile(path.join(runDir, "summary.json"), "utf8"));
      const file = path.join(runDir, "paseo-verification.json");
      await writeJson(file, {
        build: record,
        check,
        archiveSha256,
        currentArchiveSha256,
        pluginSha256,
        smokeSha256,
        runId: summary.run_id,
        status: summary.status,
      });
      console.log(file);
    }
    process.exitCode = exit;
  } finally {
    await rm(stage, { recursive: true });
  }
}

const [, , action, ...args] = process.argv;
if (action === "build" && args.length === 5) {
  await buildRecord(...args);
} else if (action === "verify" && (args.length === 2 || args.length === 3)) {
  await verify(args[0], path.resolve(args[1]), args[2] && path.resolve(args[2]));
} else {
  console.error(
    "Usage: node scripts/macos-evidence.mjs verify <references|lightbox|replacement|passages> <app> [current-app]",
  );
  process.exitCode = 2;
}
