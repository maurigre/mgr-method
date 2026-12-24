import { test } from "node:test";
import assert from "node:assert/strict";

import claudeCode from "../../src/engines/claude-code.js";
import copilot from "../../src/engines/copilot.js";
import {
  ceilingFor,
  TASK_MARGIN_TOKENS,
  DEFAULT_1M_COMPACTION_POINT,
  CONSERVATIVE_COMPACTION_POINT,
} from "../../src/session/context-ceiling.js";

const OPUS_1M = "claude-opus-5-5";
const OPUS_46 = "claude-opus-4-6";

function ceil(overrides = {}) {
  return ceilingFor({ engine: claudeCode, model: OPUS_1M, env: {}, settings: [{}, {}, {}], configCeiling: null, ...overrides });
}

test("should export the margin and the two compaction points with the documented numbers", () => {
  assert.equal(TASK_MARGIN_TOKENS, 60000);
  assert.equal(DEFAULT_1M_COMPACTION_POINT, 367000);
  assert.equal(CONSERVATIVE_COMPACTION_POINT, 200000);
});

test("should give 307000 with origin model-default for opus 5.5", () => {
  assert.deepEqual(ceil(), { tokens: 307000, origin: "model-default" });
});

test("should give 140000 with origin model-default for opus 4.6", () => {
  assert.deepEqual(ceil({ model: OPUS_46 }), { tokens: 140000, origin: "model-default" });
});

test("should give 140000 with origin model-default for sonnet 4.6", () => {
  assert.deepEqual(ceil({ model: "claude-sonnet-4-6" }), { tokens: 140000, origin: "model-default" });
});

test("should keep the 4.6 point when the id carries the 1m suffix", () => {
  assert.deepEqual(ceil({ model: "claude-opus-4-6[1m]" }), { tokens: 140000, origin: "model-default" });
});

test("should give 307000 for a 1m suffix on a native 1M family", () => {
  assert.deepEqual(ceil({ model: "claude-opus-5-5[1m]" }), { tokens: 307000, origin: "model-default" });
});

test("should give 140000 with origin conservative-default when the model is undefined", () => {
  assert.deepEqual(ceil({ model: undefined }), { tokens: 140000, origin: "conservative-default" });
});

test("should give 140000 with origin conservative-default when the model is null", () => {
  assert.deepEqual(ceil({ model: null }), { tokens: 140000, origin: "conservative-default" });
});

test("should give 140000 with origin conservative-default for an unknown model", () => {
  assert.deepEqual(ceil({ model: "gpt-9" }), { tokens: 140000, origin: "conservative-default" });
});

test("should give 140000 with origin conservative-default for a bare alias", () => {
  assert.deepEqual(ceil({ model: "opus" }), { tokens: 140000, origin: "conservative-default" });
});

test("should recognise every native 1M family", () => {
  for (const model of [
    "claude-fable-5-2",
    "claude-sonnet-5",
    "claude-sonnet-5-5",
    "claude-sonnet-6-0",
    "claude-haiku-5-5",
    "claude-opus-4-7",
    "claude-opus-4-7-20260101",
    "claude-opus-4-10",
    "claude-opus-5-5",
    "claude-opus-6",
  ]) {
    assert.deepEqual(ceil({ model }), { tokens: 307000, origin: "model-default" }, model);
  }
});

test("should not treat older families as native 1M", () => {
  for (const model of [
    "claude-haiku-5",
    "claude-haiku-4-5",
    "claude-haiku-4-5-20251001",
    "claude-sonnet-4-5",
    "claude-sonnet-4-20250514",
    "claude-opus-4-5",
    "claude-opus-4-1",
    "claude-opus-4-20250514",
  ]) {
    assert.deepEqual(ceil({ model }), { tokens: 140000, origin: "conservative-default" }, model);
  }
});

test("should return not-applicable for an engine without compactionDefaults", () => {
  assert.deepEqual(ceilingFor({ engine: copilot, model: OPUS_1M, env: {}, settings: [], configCeiling: 100000 }), {
    tokens: null,
    origin: "not-applicable",
  });
});

test("should return not-applicable when the engine is absent", () => {
  assert.deepEqual(ceilingFor({ model: OPUS_1M }), { tokens: null, origin: "not-applicable" });
});

test("should use the config ceiling as is with origin config", () => {
  assert.deepEqual(ceil({ configCeiling: 123456 }), { tokens: 123456, origin: "config" });
});

test("should let config win over env and settings", () => {
  const result = ceil({
    configCeiling: 123456,
    env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "500000" },
    settings: [{ autoCompactWindow: 600000 }, {}, {}],
  });
  assert.deepEqual(result, { tokens: 123456, origin: "config" });
});

test("should not apply the pct override to the config ceiling", () => {
  assert.deepEqual(ceil({ configCeiling: 123456, env: { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: "1" } }), {
    tokens: 123456,
    origin: "config",
  });
});

test("should ignore a config ceiling of zero", () => {
  assert.deepEqual(ceil({ configCeiling: 0 }), { tokens: 307000, origin: "model-default" });
});

test("should ignore a negative config ceiling", () => {
  assert.deepEqual(ceil({ configCeiling: -5 }), { tokens: 307000, origin: "model-default" });
});

test("should ignore a non integer config ceiling", () => {
  assert.deepEqual(ceil({ configCeiling: 1.5 }), { tokens: 307000, origin: "model-default" });
});

test("should read a plain integer window from env", () => {
  assert.deepEqual(ceil({ env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "500000" } }), { tokens: 398750, origin: "env" });
});

test("should skip a null model entry in modelSettings and use the plain key of the same file", () => {
  assert.deepEqual(ceil({ settings: [{ autoCompactWindow: 500000, modelSettings: { [OPUS_1M]: null } }, {}, {}] }), {
    tokens: 398750,
    origin: "settings",
  });
});

test("should read the k suffix from env", () => {
  assert.deepEqual(ceil({ env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "500k" } }), { tokens: 398750, origin: "env" });
});

test("should read the upper case K suffix from env", () => {
  assert.deepEqual(ceil({ env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "500K" } }), { tokens: 398750, origin: "env" });
});

test("should read the M suffix from env", () => {
  assert.deepEqual(ceil({ env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "1M" } }), { tokens: 857500, origin: "env" });
});

test("should read the lower case m suffix from env", () => {
  assert.deepEqual(ceil({ env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "1m" } }), { tokens: 857500, origin: "env" });
});

test("should accept an env window of exactly 100000", () => {
  assert.deepEqual(ceil({ env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "100000" } }), { tokens: 31750, origin: "env" });
});

test("should ignore an env window of 99999 and continue the order", () => {
  assert.deepEqual(ceil({ env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "99999" } }), { tokens: 307000, origin: "model-default" });
});

test("should ignore an env window below 100000 with a suffix", () => {
  assert.deepEqual(ceil({ env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "99k" } }), { tokens: 307000, origin: "model-default" });
});

test("should ignore a malformed env window and fall to settings", () => {
  const result = ceil({
    env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "abc" },
    settings: [{ autoCompactWindow: 500000 }, {}, {}],
  });
  assert.deepEqual(result, { tokens: 398750, origin: "settings" });
});

test("should ignore a decimal env window", () => {
  assert.deepEqual(ceil({ env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "1.5M" } }), { tokens: 307000, origin: "model-default" });
});

test("should ignore an empty env window", () => {
  assert.deepEqual(ceil({ env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "" } }), { tokens: 307000, origin: "model-default" });
});

test("should let env win over settings", () => {
  const result = ceil({
    env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "500k" },
    settings: [{ autoCompactWindow: 600000 }, {}, {}],
  });
  assert.deepEqual(result, { tokens: 398750, origin: "env" });
});

test("should read the plain key from settings", () => {
  assert.deepEqual(ceil({ settings: [{ autoCompactWindow: 500000 }, {}, {}] }), { tokens: 398750, origin: "settings" });
});

test("should read a string with suffix from settings", () => {
  assert.deepEqual(ceil({ settings: [{ autoCompactWindow: "500k" }, {}, {}] }), { tokens: 398750, origin: "settings" });
});

test("should read the modelSettings key for the current model", () => {
  const settings = [{ modelSettings: { [OPUS_1M]: { autoCompactWindow: 500000 } } }, {}, {}];
  assert.deepEqual(ceil({ settings }), { tokens: 398750, origin: "settings" });
});

test("should let modelSettings win over the plain key in the same file", () => {
  const settings = [{ autoCompactWindow: 600000, modelSettings: { [OPUS_1M]: { autoCompactWindow: 500000 } } }, {}, {}];
  assert.deepEqual(ceil({ settings }), { tokens: 398750, origin: "settings" });
});

test("should use the plain key when modelSettings is for another model", () => {
  const settings = [{ autoCompactWindow: 500000, modelSettings: { "claude-fable-5-2": { autoCompactWindow: 600000 } } }, {}, {}];
  assert.deepEqual(ceil({ settings }), { tokens: 398750, origin: "settings" });
});

test("should use the plain key when the model entry has no window", () => {
  const settings = [{ autoCompactWindow: 500000, modelSettings: { [OPUS_1M]: {} } }, {}, {}];
  assert.deepEqual(ceil({ settings }), { tokens: 398750, origin: "settings" });
});

test("should fall to the plain key when the modelSettings value is below 100000", () => {
  const settings = [{ autoCompactWindow: 500000, modelSettings: { [OPUS_1M]: { autoCompactWindow: 50000 } } }, {}, {}];
  assert.deepEqual(ceil({ settings }), { tokens: 398750, origin: "settings" });
});

test("should not read modelSettings when the model is absent", () => {
  const settings = [{ modelSettings: { undefined: { autoCompactWindow: 600000 } } }, {}, {}];
  assert.deepEqual(ceil({ model: undefined, settings }), { tokens: 140000, origin: "conservative-default" });
});

test("should let local win over project and user", () => {
  const settings = [{ autoCompactWindow: 600000 }, { autoCompactWindow: 500000 }, { autoCompactWindow: 400000 }];
  assert.deepEqual(ceil({ settings }), { tokens: 490500, origin: "settings" });
});

test("should let project win over user", () => {
  const settings = [{}, { autoCompactWindow: 500000 }, { autoCompactWindow: 400000 }];
  assert.deepEqual(ceil({ settings }), { tokens: 398750, origin: "settings" });
});

test("should read the user file when local and project are empty", () => {
  const settings = [{}, {}, { autoCompactWindow: 400000 }];
  assert.deepEqual(ceil({ settings }), { tokens: 307000, origin: "settings" });
});

test("should let a local modelSettings win over a project plain key", () => {
  const settings = [{ modelSettings: { [OPUS_1M]: { autoCompactWindow: 600000 } } }, { autoCompactWindow: 500000 }, {}];
  assert.deepEqual(ceil({ settings }), { tokens: 490500, origin: "settings" });
});

test("should ignore a value below 100000 in local and continue to project", () => {
  const settings = [{ autoCompactWindow: 50000 }, { autoCompactWindow: 500000 }, {}];
  assert.deepEqual(ceil({ settings }), { tokens: 398750, origin: "settings" });
});

test("should ignore a malformed value in local and continue to user", () => {
  const settings = [{ autoCompactWindow: "lots" }, { autoCompactWindow: {} }, { autoCompactWindow: 500000 }];
  assert.deepEqual(ceil({ settings }), { tokens: 398750, origin: "settings" });
});

test("should ignore a non integer number in settings", () => {
  assert.deepEqual(ceil({ settings: [{ autoCompactWindow: 250000.5 }, {}, {}] }), { tokens: 307000, origin: "model-default" });
});

test("should use the model default when settings say auto", () => {
  assert.deepEqual(ceil({ settings: [{ autoCompactWindow: "auto" }, {}, {}] }), { tokens: 307000, origin: "model-default" });
});

test("should stop at auto in local and not read project", () => {
  const settings = [{ autoCompactWindow: "auto" }, { autoCompactWindow: 500000 }, {}];
  assert.deepEqual(ceil({ settings }), { tokens: 307000, origin: "model-default" });
});

test("should use the 4.6 default when settings say auto for a 4.6 model", () => {
  const settings = [{ modelSettings: { [OPUS_46]: { autoCompactWindow: "auto" } } }, {}, {}];
  assert.deepEqual(ceil({ model: OPUS_46, settings }), { tokens: 140000, origin: "model-default" });
});

test("should treat a modelSettings auto as winning over a plain number in the same file", () => {
  const settings = [{ autoCompactWindow: 500000, modelSettings: { [OPUS_1M]: { autoCompactWindow: "auto" } } }, {}, {}];
  assert.deepEqual(ceil({ settings }), { tokens: 307000, origin: "model-default" });
});

test("should tolerate settings that are missing or null entries", () => {
  assert.deepEqual(ceil({ settings: [null, undefined, { autoCompactWindow: 500000 }] }), { tokens: 398750, origin: "settings" });
});

test("should tolerate settings omitted and env omitted", () => {
  assert.deepEqual(ceilingFor({ engine: claudeCode, model: OPUS_1M }), { tokens: 307000, origin: "model-default" });
});

test("should tolerate a modelSettings that is not an object", () => {
  assert.deepEqual(ceil({ settings: [{ modelSettings: "x", autoCompactWindow: 500000 }, {}, {}] }), {
    tokens: 398750,
    origin: "settings",
  });
});

test("should lower the 1M default with a pct of 50", () => {
  assert.deepEqual(ceil({ env: { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: "50" } }), { tokens: 140000, origin: "model-default" });
});

test("should leave the 1M default untouched with a pct of 100", () => {
  assert.deepEqual(ceil({ env: { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: "100" } }), { tokens: 307000, origin: "model-default" });
});

test("should apply a pct of 1 as the lower boundary", () => {
  assert.deepEqual(ceil({ env: { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: "1" } }), { tokens: 4000, origin: "model-default" });
});

test("should ignore a pct of 0", () => {
  assert.deepEqual(ceil({ env: { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: "0" } }), { tokens: 307000, origin: "model-default" });
});

test("should keep the margin when the compaction point is just above it", () => {
  assert.deepEqual(ceil({ env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "100000", CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: "61" } }), { tokens: 1000, origin: "env" });
});

test("should use the compaction point itself when it equals the margin", () => {
  assert.deepEqual(ceil({ env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "100000", CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: "60" } }), { tokens: 60000, origin: "env" });
});

test("should ignore a pct of 101", () => {
  assert.deepEqual(ceil({ env: { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: "101" } }), { tokens: 307000, origin: "model-default" });
});

test("should ignore a malformed pct", () => {
  assert.deepEqual(ceil({ env: { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: "50%" } }), { tokens: 307000, origin: "model-default" });
});

test("should ignore a decimal pct", () => {
  assert.deepEqual(ceil({ env: { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: "50.5" } }), { tokens: 307000, origin: "model-default" });
});

test("should not raise the point when the pct is above the default ratio", () => {
  assert.deepEqual(ceil({ env: { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: "95" } }), { tokens: 307000, origin: "model-default" });
});

test("should use a window of 200000 for the pct on a 4.6 model", () => {
  assert.deepEqual(ceil({ model: OPUS_46, env: { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: "50" } }), {
    tokens: 40000,
    origin: "model-default",
  });
});

test("should use a window of 200000 for the pct on an unknown model", () => {
  assert.deepEqual(ceil({ model: undefined, env: { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: "50" } }), {
    tokens: 40000,
    origin: "conservative-default",
  });
});

test("should use the explicit env window for the pct", () => {
  const env = { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "500000", CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: "50" };
  assert.deepEqual(ceil({ env }), { tokens: 190000, origin: "env" });
});

test("should use the explicit settings window for the pct", () => {
  const settings = [{ autoCompactWindow: 500000 }, {}, {}];
  assert.deepEqual(ceil({ settings, env: { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: "50" } }), { tokens: 190000, origin: "settings" });
});

test("should keep the explicit point when the pct is higher than the inferred ratio", () => {
  const env = { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "500000", CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: "95" };
  assert.deepEqual(ceil({ env }), { tokens: 398750, origin: "env" });
});

test("should give the conservative default to a 4.6 model when the engine declares no 4.6 list", () => {
  const engine = { compactionDefaults: { nativeOneMillion: claudeCode.compactionDefaults.nativeOneMillion } };
  assert.deepEqual(ceilingFor({ engine, model: "claude-opus-4-6" }), { tokens: 140000, origin: "conservative-default" });
});

test("should read a null env as an empty one", () => {
  assert.deepEqual(ceilingFor({ engine: claudeCode, model: OPUS_1M, env: null, settings: [{}, {}, {}], configCeiling: null }), {
    tokens: 307000,
    origin: "model-default",
  });
});

test("should give the conservative default to a Haiku the source does not list", () => {
  for (const model of ["claude-haiku-5-9", "claude-haiku-6-0"]) {
    assert.deepEqual(ceil({ model }), { tokens: 140000, origin: "conservative-default" }, model);
  }
});
