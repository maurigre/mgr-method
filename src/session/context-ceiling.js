// Context ceiling per engine (spec process-token-economy, DT-17, amendment of 2026-12-18).
// Pure function: it reads nothing from disk or process; the caller injects env, settings and config.

// Growth of the context per task, measured in UC-6 (evidence/uc6-medicao.md): 57285 tokens per task,
// rounded up. It is the room the ceiling leaves for one more task before the engine compacts.
export const TASK_MARGIN_TOKENS = 60000;

// Compaction point of a model with a native 1M window on `auto` at 400K. Source:
// https://code.claude.com/docs/en/model-config.md#default-auto-compact-thresholds (2026-12-17):
// "On `auto` at 400K, compaction runs at about 367K tokens."
export const DEFAULT_1M_COMPACTION_POINT = 367000;

// Compaction point used for the 4.6 family and for an absent or unknown model. Source: same page,
// "Sonnet 4.6 and Opus 4.6 without extended context compact at the 200K boundary". It is the lowest
// documented point, so an unknown model never gets a ceiling above what the engine would allow.
export const CONSERVATIVE_COMPACTION_POINT = 200000;

const DEFAULT_1M_WINDOW = 400000;
const MIN_WINDOW = 100000;
const SUFFIX_FACTOR = { k: 1000, m: 1000000 };
const NOT_FOUND = Object.freeze({ found: false });

// "100000 or more" is the documented minimum of CLAUDE_CODE_AUTO_COMPACT_WINDOW (env-vars.md).
function parseWindow(value) {
  let tokens = Number.NaN;
  if (typeof value === "number") {
    tokens = value;
  } else if (typeof value === "string") {
    const match = /^(\d+)([kKmM])?$/.exec(value.trim());
    if (match) tokens = Number(match[1]) * (match[2] ? SUFFIX_FACTOR[match[2].toLowerCase()] : 1);
  }
  return Number.isInteger(tokens) && tokens >= MIN_WINDOW ? { found: true, value: tokens } : NOT_FOUND;
}

// CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: "the percentage (1-100)". Anything else is ignored.
function parsePct(value) {
  if (typeof value !== "string" || !/^\d+$/.test(value.trim())) return NOT_FOUND;
  const pct = Number(value);
  return pct >= 1 && pct <= 100 ? { found: true, value: pct } : NOT_FOUND;
}

// Reads one settings file. `auto` means "use the model default" and ends the search; a number below
// the minimum or malformed is ignored and the search goes on. modelSettings wins over the plain key.
function windowFromSettings(settings, model) {
  for (const file of settings) {
    const modelSettings = file && typeof file.modelSettings === "object" && file.modelSettings !== null ? file.modelSettings : {};
    const perModel = model && Object.hasOwn(modelSettings, model) ? modelSettings[model] : {};
    for (const raw of [perModel?.autoCompactWindow, file && file.autoCompactWindow]) {
      if (raw === "auto") return { found: true, value: { auto: true } };
      const window = parseWindow(raw);
      if (window.found) return { found: true, value: { window: window.value } };
    }
  }
  return NOT_FOUND;
}

function matchesAny(patterns, model) {
  return Array.isArray(patterns) && patterns.some((pattern) => pattern.test(model));
}

function modelDefaultWindow(defaults, model) {
  if (typeof model !== "string") return NOT_FOUND;
  const id = model.replace(/\[.*\]$/, "");
  if (matchesAny(defaults.nativeOneMillion, id)) {
    return { found: true, value: { window: DEFAULT_1M_WINDOW, point: DEFAULT_1M_COMPACTION_POINT } };
  }
  if (matchesAny(defaults.fourSix, id)) {
    return { found: true, value: { window: CONSERVATIVE_COMPACTION_POINT, point: CONSERVATIVE_COMPACTION_POINT } };
  }
  return NOT_FOUND;
}

// With an explicit window W the point is W * 367 / 400: the same slack the documentation gives for
// 400K, applied to other windows by inference.
function explicitPoint(window) {
  return Math.floor((window * DEFAULT_1M_COMPACTION_POINT) / DEFAULT_1M_WINDOW);
}

export function ceilingFor({ engine, model, env = {}, settings = [], configCeiling = null } = {}) {
  const defaults = engine && engine.compactionDefaults;
  if (!defaults) return { tokens: null, origin: "not-applicable" };
  if (Number.isInteger(configCeiling) && configCeiling > 0) return { tokens: configCeiling, origin: "config" };

  let window;
  let point;
  let origin;
  const envWindow = parseWindow((env || {}).CLAUDE_CODE_AUTO_COMPACT_WINDOW);
  const fromSettings = envWindow.found ? NOT_FOUND : windowFromSettings(settings, model);
  if (envWindow.found) {
    window = envWindow.value;
    origin = "env";
  } else if (fromSettings.found && fromSettings.value.window) {
    window = fromSettings.value.window;
    origin = "settings";
  }
  if (window !== undefined) {
    point = explicitPoint(window);
  } else {
    const byModel = modelDefaultWindow(defaults, model);
    window = byModel.found ? byModel.value.window : CONSERVATIVE_COMPACTION_POINT;
    point = byModel.found ? byModel.value.point : CONSERVATIVE_COMPACTION_POINT;
    origin = byModel.found ? "model-default" : "conservative-default";
  }

  const pct = parsePct((env || {}).CLAUDE_AUTOCOMPACT_PCT_OVERRIDE);
  if (pct.found) point = Math.min(point, Math.floor((window * pct.value) / 100));
  // The ceiling exists to fire the hand-off before the engine compacts. When the margin does not fit below the
  // compaction point (a low pct), the point itself is the latest the hand-off can still fire; a ceiling at or below
  // zero would fire on every task.
  return { tokens: point > TASK_MARGIN_TOKENS ? point - TASK_MARGIN_TOKENS : point, origin };
}
