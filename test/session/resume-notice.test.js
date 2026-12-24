import { test } from "node:test";
import assert from "node:assert/strict";

import { DEFAULT_MIN_CONTEXT_TOKENS, resumeNotice as decideNotice, resumeNoticeOutput } from "../../src/session/resume-notice.js";
import { getMessages } from "../../src/core/messages.js";

const without = (object, key) => Object.fromEntries(Object.entries(object).filter(([name]) => name !== key));

const base = { prompt_cache_likely_expired: true, context_tokens: 250000, seconds_since_last_response: 7200 };
const RESUMING_ENGINE = { hookEvents: { sessionResume: "SessionStart" } };
const resumeNotice = (input, env) => decideNotice({ text: JSON.stringify(input), env, engine: RESUMING_ENGINE });
const state = (input, env = {}) => resumeNotice(input, env).state;

test("should notice when the cache expired and the context is at the default minimum", () => {
  assert.equal(state({ ...base, context_tokens: DEFAULT_MIN_CONTEXT_TOKENS }), "notice");
});

test("should stay silent one token below the default minimum", () => {
  assert.equal(state({ ...base, context_tokens: DEFAULT_MIN_CONTEXT_TOKENS - 1 }), "silent");
});

test("should fall back to the default minimum when the env digits exceed the safe integer range", () => {
  const env = { CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS: `${Number.MAX_SAFE_INTEGER}0` };
  assert.equal(state({ ...base, context_tokens: DEFAULT_MIN_CONTEXT_TOKENS }, env), "notice");
  assert.equal(state({ ...base, context_tokens: DEFAULT_MIN_CONTEXT_TOKENS - 1 }, env), "silent");
});

test("should stay silent for an unknown or absent engine even with a notice-worthy input", () => {
  const text = JSON.stringify(base);
  assert.deepEqual(decideNotice({ text, env: {}, engine: undefined }), { state: "silent" });
  assert.deepEqual(decideNotice({ text, env: {}, engine: { hookEvents: {} } }), { state: "silent" });
});

test("should stay silent for an engine without the resume entry even when the text is not JSON", () => {
  assert.deepEqual(decideNotice({ text: "not json", env: {}, engine: undefined }), { state: "silent" });
});

test("should be invalid when the text is not JSON for an engine with the resume entry", () => {
  for (const text of ["not json", ""]) {
    assert.deepEqual(decideNotice({ text, env: {}, engine: RESUMING_ENGINE }), { state: "invalid" });
  }
});

test("should stay silent when the cache did not expire even above the minimum", () => {
  assert.equal(state({ ...base, prompt_cache_likely_expired: false }), "silent");
});

test("should stay silent when the expired flag is absent", () => {
  const input = without(base, "prompt_cache_likely_expired");
  assert.equal(state(input), "silent");
});

test("should stay silent when the context tokens are absent", () => {
  const input = without(base, "context_tokens");
  assert.equal(state(input), "silent");
});

test("should use the env minimum when it is an integer at 100000 or more", () => {
  const env = { CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS: "150000" };
  assert.equal(state({ ...base, context_tokens: 150000 }, env), "notice");
  assert.equal(state({ ...base, context_tokens: 149999 }, env), "silent");
});

test("should accept exactly 100000 as the env minimum", () => {
  const env = { CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS: "100000" };
  assert.equal(state({ ...base, context_tokens: 100000 }, env), "notice");
});

test("should ignore an env minimum below 100000", () => {
  const env = { CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS: "99999" };
  assert.equal(state({ ...base, context_tokens: 150000 }, env), "silent");
});

test("should ignore a non-integer env minimum", () => {
  for (const raw of ["abc", "150000.5", "1e5", "", "-200000"]) {
    const env = { CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS: raw };
    assert.equal(state({ ...base, context_tokens: 150000 }, env), "silent", raw);
    assert.equal(state({ ...base, context_tokens: 200000 }, env), "notice", raw);
  }
});

test("should convert the idle seconds into hours and keep the tokens", () => {
  const result = resumeNotice({ ...base, seconds_since_last_response: 5400 }, {});
  assert.equal(result.hours, 1.5);
  assert.equal(result.contextTokens, 250000);
});

test("should omit the cost when the estimate is absent", () => {
  const result = resumeNotice(base, {});
  assert.equal("costUsd" in result, false);
  assert.doesNotMatch(resumeNoticeOutput(result, getMessages("en")), /US\$/);
});

test("should carry the cost when the estimate is present", () => {
  assert.equal(resumeNotice({ ...base, estimated_cache_write_usd: 1.25 }, {}).costUsd, 1.25);
});

test("should be invalid when a present field has the wrong type", () => {
  const wrong = [
    { prompt_cache_likely_expired: "true" },
    { context_tokens: "250000" },
    { seconds_since_last_response: "7200" },
    { estimated_cache_write_usd: "1.25" },
    { context_tokens: Number.NaN },
  ];
  for (const patch of wrong) assert.equal(state({ ...base, ...patch }), "invalid", JSON.stringify(patch));
});

test("should be invalid on a wrong type of the idle seconds even when the cache did not expire", () => {
  assert.equal(state({ ...base, prompt_cache_likely_expired: false, seconds_since_last_response: "7200" }), "invalid");
});

test("should be invalid on a wrong type even below the minimum", () => {
  assert.equal(state({ ...base, context_tokens: 10, estimated_cache_write_usd: "x" }), "invalid");
});

test("should be invalid when the input is not an object", () => {
  for (const input of [null, undefined, "x", 3, []]) assert.equal(state(input), "invalid");
});

test("should be invalid when a notice has no idle seconds to report", () => {
  const input = without(base, "seconds_since_last_response");
  assert.equal(state(input), "invalid");
});

test("should output an empty string when silent", () => {
  assert.equal(resumeNoticeOutput({ state: "silent" }, getMessages("en")), "");
});

test("should output the English notice with hours, tokens and cost", () => {
  const out = JSON.parse(resumeNoticeOutput(resumeNotice({ ...base, estimated_cache_write_usd: 1.25 }, {}), getMessages("en")));
  assert.match(out.systemMessage, /2 h/);
  assert.match(out.systemMessage, /250000/);
  assert.match(out.systemMessage, /1\.25/);
  assert.match(out.systemMessage, /\/clear/);
});

test("should output the pt-BR notice with hours, tokens and cost", () => {
  const out = JSON.parse(resumeNoticeOutput(resumeNotice({ ...base, estimated_cache_write_usd: 1.25 }, {}), getMessages("pt-BR")));
  assert.match(out.systemMessage, /expirou/);
  assert.match(out.systemMessage, /2 h/);
  assert.match(out.systemMessage, /250000/);
  assert.match(out.systemMessage, /1\.25/);
  assert.match(out.systemMessage, /hand-off/);
});

test("should output the unavailable message in both languages when invalid", () => {
  for (const lang of ["en", "pt-BR"]) {
    const messages = getMessages(lang);
    const out = JSON.parse(resumeNoticeOutput({ state: "invalid" }, messages));
    assert.equal(out.systemMessage, messages.resumeNoticeInvalid);
  }
  assert.notEqual(getMessages("en").resumeNoticeInvalid, getMessages("pt-BR").resumeNoticeInvalid);
});
