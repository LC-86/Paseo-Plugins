// Shared by the isolated Mac smoke and offline tests. A version exception is a decision,
// not a replacement for the strict check: history still reports FAIL for the known duplicate.
import { isDeepStrictEqual as same } from "node:util";

export function retryAdmission(receipts, { seed, message, imageHashes }) {
  if (!receipts) return { verdict: "UNVERIFIED", accepted: null };
  const [first, refusal, retry] = receipts;
  const accepted = receipts.filter(
    (r) => !r.rejected && r.parts?.some((p) => p.type === "text" && p.text === message)
  ).length;
  const ok =
    receipts.length === 3 &&
    accepted === 1 &&
    !first.rejected &&
    refusal?.rejected === true &&
    !retry?.rejected &&
    same(first.parts, [{ type: "text", text: seed }]) &&
    first.sessionId &&
    first.sessionId === retry.sessionId &&
    retry.clientMessageId &&
    first.clientMessageId !== retry.clientMessageId &&
    Array.isArray(retry.parts) &&
    same(
      retry.parts.map((p) => (p.type === "image" ? { type: "image", sha256: p.sha256 } : p)),
      [{ type: "text", text: message }, ...imageHashes.map((sha256) => ({ type: "image", sha256 }))]
    );
  return { verdict: ok ? "PASS" : "FAIL", accepted };
}

export function historyVerdict(history, { seed, message }) {
  if (!history) return { verdict: "UNVERIFIED", copies: null, knownDuplicate: false };
  const { afterRefusal, afterRetry, afterReload, visibleBefore, visibleAfter } = history;
  const strict = [seed, message];
  const duplicate = [seed, message, message];
  const matches = (before, after, copies) =>
    same(afterRefusal, before) &&
    same(afterRetry, after) &&
    same(afterReload, after) &&
    visibleBefore === copies &&
    visibleAfter === copies;
  return {
    verdict: matches([seed], strict, 1) ? "PASS" : "FAIL",
    copies: afterReload.filter((t) => t === message).length,
    knownDuplicate: matches(strict, duplicate, 2),
  };
}

export function followupAdmission(receipts, retry, question) {
  if (!receipts || !retry) return { verdict: "UNVERIFIED", accepted: null };
  const [next] = receipts;
  const accepted = receipts.filter((r) => !r.rejected).length;
  const ok =
    receipts.length === 1 &&
    accepted === 1 &&
    next.sessionId === retry.sessionId &&
    next.clientMessageId &&
    next.clientMessageId !== retry.clientMessageId &&
    same(next.parts, [{ type: "text", text: question }]);
  return { verdict: ok ? "PASS" : "FAIL", accepted };
}

// The runtime observations (draft, painted pixels, completed and refreshed reply) cannot be
// inferred from receipt counts. Missing observations never qualify for a waiver.
function retryDisposition({
  draftAndRetry,
  admission,
  history,
  historyRead,
  viewport,
  followupAdmission,
  continuation,
}) {
  const other = [
    draftAndRetry,
    admission.verdict,
    historyRead,
    viewport,
    followupAdmission.verdict,
    continuation,
  ];
  if (other.includes("FAIL") || (history.verdict === "FAIL" && !history.knownDuplicate)) return "BLOCKED";
  if (!other.every((v) => v === "PASS")) return "UNVERIFIED";
  if (history.verdict === "FAIL" && history.knownDuplicate) return "KNOWN_HISTORY_ONLY";
  return history.verdict === "PASS" ? "PASS" : "UNVERIFIED";
}

/** Recompute the same report from live or archived evidence. Never infer completion from admission. */
export function retryReport({ expected, retryReceipts, nextReceipts, history, observations }) {
  const admittedRetry = retryReceipts?.find(
    (r) => !r.rejected && r.parts?.some((p) => p.type === "text" && p.text === expected.message)
  );
  const checks = {
    ...observations,
    admission: retryAdmission(retryReceipts, expected),
    history: historyVerdict(history, expected),
    followupAdmission: followupAdmission(nextReceipts, admittedRetry, expected.question),
  };
  return { ...checks, disposition: retryDisposition(checks) };
}
