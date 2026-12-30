// Notice on resuming a session with an expired prompt cache (spec process-token-economy, DT-18).
// Pure functions: no I/O; the caller injects the parsed SessionStart input and the environment.

export const DEFAULT_MIN_CONTEXT_TOKENS = 200000;
const MIN_ALLOWED_OVERRIDE = 100000;
const SECONDS_PER_HOUR = 3600;

/**
 * Minimum context size that makes a resume worth a notice.
 * @param {Record<string, string | undefined>} env
 * @returns {number} CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS when an integer string >= 100000, else 200000.
 */
function minimumTokens(env) {
  const raw = env?.CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS;
  if (typeof raw !== "string" || !/^\d+$/.test(raw.trim())) return DEFAULT_MIN_CONTEXT_TOKENS;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= MIN_ALLOWED_OVERRIDE ? value : DEFAULT_MIN_CONTEXT_TOKENS;
}

const isFiniteNumber = (value) => typeof value === "number" && Number.isFinite(value);
const isAbsent = (value) => value === undefined;

function parseJson(text) {
  try {
    return { input: JSON.parse(text) };
  } catch {
    return { invalid: true };
  }
}

/**
 * Decides whether to warn about the cost of resuming. Only an engine whose descriptor declares the resume entry has
 * this input; any other, or none, stays silent.
 * @param {{ text: string, env: Record<string, string | undefined>, engine?: { hookEvents?: { sessionResume?: unknown } } }} request
 *     `text` is the raw SessionStart stdin; `engine` is the engine descriptor, or undefined when unknown.
 * @returns {{ state: "notice" | "silent" | "invalid", hours?: number, contextTokens?: number, costUsd?: number }}
 */
export function resumeNotice({ text, env, engine }) {
  if (!engine?.hookEvents?.sessionResume) return { state: "silent" };
  const parsed = parseJson(text);
  if (parsed.invalid) return { state: "invalid" };
  return decide(parsed.input, env);
}

function decide(input, env) {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return { state: "invalid" };
  const expired = input.prompt_cache_likely_expired;
  const tokens = input.context_tokens;
  const seconds = input.seconds_since_last_response;
  const cost = input.estimated_cache_write_usd;
  if (!isAbsent(expired) && typeof expired !== "boolean") return { state: "invalid" };
  if (!isAbsent(tokens) && !isFiniteNumber(tokens)) return { state: "invalid" };
  if (!isAbsent(seconds) && !isFiniteNumber(seconds)) return { state: "invalid" };
  if (!isAbsent(cost) && !isFiniteNumber(cost)) return { state: "invalid" };
  if (expired !== true || !isFiniteNumber(tokens) || tokens < minimumTokens(env)) return { state: "silent" };
  if (!isFiniteNumber(seconds)) return { state: "invalid" };
  return {
    state: "notice",
    hours: Math.round((seconds / SECONDS_PER_HOUR) * 10) / 10,
    contextTokens: tokens,
    ...(isFiniteNumber(cost) ? { costUsd: cost } : {}),
  };
}

/**
 * Formats the hook stdout.
 * @param {{ state: string, hours?: number, contextTokens?: number, costUsd?: number }} result
 * @param {{ resumeNotice: Function, resumeNoticeInvalid: string }} messages Message table.
 * @returns {string} JSON `{ systemMessage }`, or `""` when there is nothing to say.
 */
export function resumeNoticeOutput(result, messages) {
  if (result.state === "notice") {
    const { hours, contextTokens, costUsd } = result;
    return JSON.stringify({ systemMessage: messages.resumeNotice({ hours, contextTokens, costUsd }) });
  }
  if (result.state === "invalid") return JSON.stringify({ systemMessage: messages.resumeNoticeInvalid });
  return "";
}
