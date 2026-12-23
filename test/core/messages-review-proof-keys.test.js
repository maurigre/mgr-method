import { test } from "node:test";
import assert from "node:assert/strict";
import { getMessages } from "../../src/core/messages.js";
import { COMMIT_CHECK_REASONS, REVIEWED_REASONS } from "../../src/sdd/internal-review.js";
import { UNREADABLE_STATES } from "../../src/sdd/local-copy.js";

const LANGUAGES = [getMessages("en"), getMessages("pt-BR")];
const FILE = "specs/x/internal-review.json";
const PATHS = { paths: ["src/a.js"] };
const SHAPES = {
  "uncovered": PATHS, "changed-after-review": PATHS, "path-not-utf8": PATHS, "path-unsafe": PATHS,
  "changed-while-recording": PATHS, "index-unmerged": PATHS,
  "unreadable-path": { paths: [{ path: "src/a.js", state: UNREADABLE_STATES[0] }] },
  "internal-review-invalid": { file: FILE, detail: "entries[0].at" },
  "write-failed": { file: FILE, error: "EACCES" },
  "unknown-task": { task: "P1.2" },
  "no-plan": { slug: "x" },
  "not-a-regular-file": { file: FILE }, "no-permission": { file: FILE }, "internal-review-changed": { file: FILE },
  "degraded-needs-reason": {}, "not-a-git-repo": {}, "not-repo-root": {}, "nothing-changed": {},
};
const sampleOf = (code) => {
  assert.ok(Object.hasOwn(SHAPES, code), `no reason shape for the code ${code}`);
  return { code, ...SHAPES[code] };
};

const pascal = (code) => code.split("-").map((word) => word[0].toUpperCase() + word.slice(1)).join("");
const COMMANDS = [["specReviewed", REVIEWED_REASONS], ["specCommitCheck", COMMIT_CHECK_REASONS]];

const isWhole = (text) => typeof text === "string" && text.trim() !== "" && !/undefined|null|\[object/.test(text);

for (const [prefix, reasons] of COMMANDS) {
  for (const code of Object.values(reasons)) {
    test(`should render the refusal ${code} of ${prefix} as a whole and different text in each language`, () => {
      const key = `${prefix}${pascal(code)}`;
      const texts = LANGUAGES.map((messages) => messages[key]?.(sampleOf(code)));
      for (const text of texts) assert.ok(isWhole(text), `${key}: ${text}`);
      assert.notEqual(texts[0], texts[1], key);
    });
  }
}

for (const prefix of ["specReviewed", "specCommitCheck"]) {
  test(`should have a whole and distinct ${prefix} internal-review-invalid sentence for each unreadable state and one for the detail, in each language`, () => {
    for (const messages of LANGUAGES) {
      const render = messages[`${prefix}InternalReviewInvalid`];
      const sentences = [...UNREADABLE_STATES.map((state) => render({ file: FILE, state })), render({ file: FILE, detail: "entries[0].at" })];
      for (const sentence of sentences) assert.ok(isWhole(sentence) && sentence.includes(FILE), sentence);
      assert.equal(new Set(sentences).size, sentences.length);
    }
  });
}

test("should have a whole and distinct unreadable-path sentence for each unreadable state, naming the path, in each language", () => {
  for (const messages of LANGUAGES) {
    const sentences = UNREADABLE_STATES.map((state) => messages.specReviewedUnreadablePath({ paths: [{ path: "src/a.js", state }] }));
    for (const sentence of sentences) assert.ok(isWhole(sentence) && sentence.includes("src/a.js"), sentence);
    assert.equal(new Set(sentences).size, sentences.length);
  }
});

const COMMAND_KEYS = [
  ["specReviewedRecording", ["P1.2", FILE]],
  ["specReviewedRecorded", ["P1.2", FILE]],
  ["specReviewedUnchanged", ["P1.2"]],
  ["specReviewedRefused", ["x", "P1.2"]],
  ["specCommitCheckCovered", ["3"]],
  ["specCommitCheckRefused", ["x"]],
];

for (const [key, args] of COMMAND_KEYS) {
  test(`should render ${key} in each language with its first argument and a different text per language`, () => {
    const texts = LANGUAGES.map((messages) => messages[key](...args));
    for (const text of texts) assert.ok(isWhole(text) && text.includes(args[0]), text);
    assert.notEqual(texts[0], texts[1]);
  });
}

for (const key of ["specReviewedNeedsArgs", "specCommitCheckNeedsArgs"]) {
  test(`should have the usage text ${key} naming its command in each language`, () => {
    const texts = LANGUAGES.map((messages) => messages[key]);
    for (const text of texts) assert.ok(isWhole(text) && text.includes(key === "specReviewedNeedsArgs" ? "spec reviewed" : "spec commit-check"), text);
    assert.notEqual(texts[0], texts[1]);
  });
}

test("should fail loud, never print an empty line, for a state with no sentence", () => {
  for (const messages of LANGUAGES) {
    assert.throws(() => messages.specReviewedUnreadablePath({ paths: [{ path: "src/a.js", state: "link" }] }), /no sentence for the state link/);
    for (const prefix of ["specReviewed", "specCommitCheck"]) {
      assert.throws(() => messages[`${prefix}InternalReviewInvalid`]({ file: FILE, state: "link" }), /no sentence for the state link/);
    }
  }
});

for (const language of ["en", "pt-BR"]) {
  test(`should list spec reviewed and spec commit-check in the package help and in the runtime help in ${language}`, () => {
    const messages = getMessages(language);
    for (const command of ["spec reviewed", "spec commit-check"]) {
      assert.ok(messages.help.includes(`  ${command} `), `${command} in help`);
      assert.ok(messages.runtimeHelp.includes(`${command} <slug>`), `${command} in runtimeHelp`);
    }
  });
}
