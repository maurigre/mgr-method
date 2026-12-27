// The decision of the pre-commission hook (DT-22 of process-token-economy): a commission is denied only in the
// session whose context reached the ceiling. Pure functions: the edge reads stdin and the record on disk.
import { HANDOFF_DUE_FILE } from "./handoff-due.js";

const allow = (reason) => ({ decision: "allow", reason });

function parseInput(text) {
  let input;
  try {
    input = JSON.parse(text);
  } catch {
    return { state: "invalid" };
  }
  return typeof input?.session_id === "string" ? { state: "valid", session: input.session_id } : { state: "invalid" };
}

/**
 * Decides whether the commission goes on. Anything that cannot be read lets it go on. An invalid record is
 * reported before the input is read, so the edge declares it whatever the stdin holds (DT-22).
 *
 * @param {{ text: string, due: {state: "absent"} | {state: "set", record: Object} | {state: "invalid", reason: string} }} request
 *     `text` is the raw PreToolUse stdin; `due` is the result of `readHandoffDue`
 * @return {{decision: "allow", reason: "input-invalid" | "absent" | "other-session"}
 *     | {decision: "allow", reason: "invalid", detail: string} | {decision: "deny", record: Object}} `detail` says why
 *     the record cannot be read
 */
export function handoffGuard({ text, due }) {
  if (due.state === "invalid") return { ...allow("invalid"), detail: due.reason };
  const input = parseInput(text);
  if (input.state === "invalid") return allow("input-invalid");
  if (due.state === "absent") return allow("absent");
  if (due.record.session !== input.session) return allow("other-session");
  return { decision: "deny", record: due.record };
}

/**
 * Formats the hook stdout.
 *
 * @param {{decision: "allow"} | {decision: "deny", record: Object}} result the result of `handoffGuard`
 * @param {{ handoffGuardDenied: Function }} messages message table
 * @return {string} the PreToolUse denial as JSON, or `""` when the commission goes on
 */
export function handoffGuardOutput(result, messages) {
  if (result.decision !== "deny") return "";
  const { task, tokens, ceiling } = result.record;
  return JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: messages.handoffGuardDenied(task, tokens, ceiling, HANDOFF_DUE_FILE),
    },
  });
}
