import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { lookupUnlessChanged } from "../../src/sdd/local-copy.js";
import { CHANGES, DENIALS } from "../helpers/disk-faults.js";

const failingWith = (code) => () => {
  throw Object.assign(new Error(code), { code });
};

const LOOKUPS = [
  ["lookupUnlessChanged", lookupUnlessChanged],
];

const VALUES = [
  ["a value", "content"],
  ["the undefined of a missing entry", undefined],
];

for (const [lookupName, lookup] of LOOKUPS) {
  for (const [name, value] of VALUES) {
    test(`should return ${name} as the value outcome from ${lookupName}`, () => {
      assert.deepEqual(lookup(() => value), { kind: "value", value });
    });
  }

  for (const code of CHANGES) {
    test(`should return the changed outcome from ${lookupName} on ${code}`, () => {
      assert.deepEqual(lookup(failingWith(code)), { kind: "changed" });
    });
  }

  for (const code of DENIALS) {
    test(`should return the denied outcome from ${lookupName} on ${code}`, () => {
      assert.deepEqual(lookup(failingWith(code)), { kind: "denied" });
    });
  }

  test(`should rethrow EIO from ${lookupName}`, () => {
    assert.throws(() => lookup(failingWith("EIO")), { code: "EIO" });
  });
}

const SOURCE_ROOT = fileURLToPath(new URL("../../src/", import.meta.url));
const LOOKUP_NAMES = LOOKUPS.map(([lookupName]) => lookupName);

const NAMED_LOCAL_COPY_IMPORT = /import\s*\{([^}]*)\}\s*from\s*["'`][^"'`]*\/local-copy\.js["'`]/g;
const LOCAL_COPY_SPECIFIER = /(?:\bfrom|\bimport)\s*\(?\s*["'`][^"'`]*\/local-copy\.js["'`]/g;

const sourceModules = () => readdirSync(SOURCE_ROOT, { recursive: true })
  .filter((file) => file.endsWith(".js"))
  .map((file) => ({ file, source: readFileSync(path.join(SOURCE_ROOT, file), "utf8") }));

function importedLookups(source) {
  return [...source.matchAll(NAMED_LOCAL_COPY_IMPORT)]
    .flatMap(([, list]) => list.split(","))
    .map((entry) => entry.trim().split(/\s+as\s+/))
    .filter(([imported]) => LOOKUP_NAMES.includes(imported))
    .map((names) => names.at(-1));
}

function textAfterCall(source, openingAt) {
  let depth = 0;
  for (let i = openingAt; i < source.length; i += 1) {
    if (source[i] === "(") depth += 1;
    if (source[i] === ")") depth -= 1;
    if (depth === 0) return source.slice(i + 1);
  }
  return "";
}

function nullComparisons(source) {
  const lookups = importedLookups(source);
  if (lookups.length === 0) return [];
  const wrapper = new RegExp(String.raw`\b(?:const|let)\s+(\w+)\s*=\s*(?:\([^()]*\)|\w+)\s*=>\s*(?:${lookups.join("|")})\s*\(`, "g");
  const calls = [...lookups, ...[...source.matchAll(wrapper)].map(([, name]) => name)].join("|");
  const single = new RegExp(String.raw`(?<![.\w])(\w+)\s*=\s*(?:${calls})\s*\(`, "g");
  const destructured = new RegExp(String.raw`\[([\w\s,]*)\]\s*=\s*\[\s*(?:${calls})\s*\(`, "g");
  const results = [
    ...[...source.matchAll(single)].map(([, name]) => name),
    ...[...source.matchAll(destructured)].flatMap(([, list]) => list.split(",").map((name) => name.trim()).filter(Boolean)),
  ];
  const direct = [...source.matchAll(new RegExp(String.raw`(?<![.\w])(?:${calls})\s*\(`, "g"))]
    .filter((match) => /^\s*[!=]==?\s*null\b/.test(textAfterCall(source, match.index + match[0].length - 1)))
    .map(([call]) => `${call}...) compared with null`);
  const reversed = [...source.matchAll(new RegExp(String.raw`\bnull\s*[!=]==?\s*(?:${calls})\s*\(`, "g"))].map(([found]) => found);
  const named = results.flatMap((name) => {
    const comparison = new RegExp(String.raw`(?<![.\w])${name}\s*[!=]==?\s*null\b|\bnull\s*[!=]==?\s*${name}(?![\w.([?])`, "g");
    return [...source.matchAll(comparison)].map(([found]) => found);
  });
  return [...direct, ...reversed, ...named];
}

const PLANTED_HEAD = `import { lookupUnlessChanged } from "./local-copy.js";
const statOf = (absolute, reads) => lookupUnlessChanged(() => reads.lstat(absolute));
`;

const PLANTED = [
  ["the call itself", "if (lookupUnlessChanged(() => reads.lstat(path.join(a, b))) === null) return;"],
  ["a call of an arrow wrapper", "if (statOf(repo, reads) !== null) return;"],
  ["a reversed comparison with a call", "if (null == statOf(repo, reads)) return;"],
  ["a variable holding the return", "const mine = statOf(repo, reads);\nif (mine != null) return;"],
  ["a reversed comparison with a variable", "const mine = statOf(repo, reads);\nif (null === mine) return;"],
  ["a destructured return", "const [mine, theirs] = [statOf(repo, reads), statOf(root, reads)];\nif (theirs === null) return;"],
];

for (const [name, planted] of PLANTED) {
  test(`should flag a null comparison with ${name}`, () => {
    assert.equal(nullComparisons(`${PLANTED_HEAD}${planted}`).length, 1);
  });
}

const PLANTED_IMPORTS = [
  ["the explicit name", `import { lookupUnlessChanged } from "./local-copy.js";\nif (lookupUnlessChanged(() => read()) === null) return;`],
  ["a renamed import", `import { lookupUnlessChanged as lookup } from "./local-copy.js";\nconst found = lookup(() => read());\nif (found === null) return;`],
];

for (const [name, planted] of PLANTED_IMPORTS) {
  test(`should flag a null comparison with the return of ${name}`, () => {
    assert.equal(nullComparisons(planted).length, 1);
  });
}

test("should reach local-copy only through a named import in the src modules, so none leaves the guard unseen", () => {
  const unseen = sourceModules()
    .filter(({ source }) => [...source.matchAll(LOCAL_COPY_SPECIFIER)].length !== [...source.matchAll(NAMED_LOCAL_COPY_IMPORT)].length)
    .map(({ file }) => file);
  assert.deepEqual(unseen, []);
});

test("should compare no lookup return with null in the src modules that import a lookup", () => {
  const modules = sourceModules().filter(({ source }) => importedLookups(source).length > 0);
  assert.notEqual(modules.length, 0);
  assert.deepEqual(modules.flatMap(({ file, source }) => nullComparisons(source).map((found) => `${file}: ${found}`)), []);
});
