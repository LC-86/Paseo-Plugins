import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { retryReport } from "../scripts/retry-verdicts.mjs";

const archive = new URL("../docs/verification/issue-23-retry-verdicts/", import.meta.url);
const load = (path) => JSON.parse(readFileSync(new URL(path, archive), "utf8"));
const evidence = () => load("retry-evidence.json");

test("recorded run: one admission, two history copies, one completed follow-up; history remains red", () => {
  const report = retryReport(evidence());
  assert.deepEqual(report, load("retry-verdicts.json"));
  assert.deepEqual(report.admission, { verdict: "PASS", accepted: 1 });
  assert.deepEqual(report.history, { verdict: "FAIL", copies: 2, knownDuplicate: true });
  assert.deepEqual(report.followupAdmission, { verdict: "PASS", accepted: 1 });
  assert.equal(report.continuation, "PASS");
  assert.equal(report.disposition, "KNOWN_HISTORY_ONLY");
});

test("duplicate admission cannot be waived even if history is identical to the known failure", () => {
  const input = evidence();
  input.retryReceipts.push(structuredClone(input.retryReceipts.at(-1)));
  const report = retryReport(input);
  assert.deepEqual(report.admission, { verdict: "FAIL", accepted: 2 });
  assert.equal(report.disposition, "BLOCKED");
});

test("one accepted follow-up carrying an old image is still an execution failure", () => {
  const input = evidence();
  input.nextReceipts[0].parts.push(input.retryReceipts.at(-1).parts.find((p) => p.type === "image"));
  const report = retryReport(input);
  assert.deepEqual(report.followupAdmission, { verdict: "FAIL", accepted: 1 });
  assert.equal(report.disposition, "BLOCKED");
});

test("viewport failure does not overwrite the independent continuation result", () => {
  const input = evidence();
  input.observations.viewport = "FAIL";
  const report = retryReport(input);
  assert.deepEqual(report, load("viewport-fault/retry-verdicts.json"));
  assert.equal(report.history.knownDuplicate, true);
  assert.equal(report.continuation, "PASS");
  assert.equal(report.disposition, "BLOCKED");
});

test("a follow-up never sent is unverified, not zero observed admissions or a waiver", () => {
  const input = evidence();
  input.nextReceipts = null;
  input.observations.continuation = "UNVERIFIED";
  const report = retryReport(input);
  assert.deepEqual(report.followupAdmission, { verdict: "UNVERIFIED", accepted: null });
  assert.equal(report.disposition, "UNVERIFIED");
  input.nextReceipts = []; // Sent, but no receipt arrived.
  assert.deepEqual(retryReport(input).followupAdmission, { verdict: "FAIL", accepted: 0 });
});

test("unrelated history differences are not the approved exception", () => {
  const input = evidence();
  input.history.afterReload.push("Unrelated message");
  assert.equal(retryReport(input).disposition, "BLOCKED");
});

test("a clean retry can pass without a waiver", () => {
  const input = evidence();
  const { seed, message } = input.expected;
  input.history = {
    afterRefusal: [seed],
    afterRetry: [seed, message],
    afterReload: [seed, message],
    visibleBefore: 1,
    visibleAfter: 1,
  };
  const report = retryReport(input);
  assert.deepEqual(report.history, { verdict: "PASS", copies: 1, knownDuplicate: false });
  assert.equal(report.disposition, "PASS");
});
