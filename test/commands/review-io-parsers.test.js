import { test } from "node:test";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { lerArvore, lerBatch, lerRaizECommit, parseStatusPaths, separarPorNulo } from "../../bin/review-io.js";

const OID_A = "a".repeat(40);
const OID_B = "b".repeat(40);
const OID_C = "c".repeat(40);

const refused = (result) => result === null || result.ok === false;

const recordEnds = (text, separator) => {
  const ends = [];
  for (let index = 0; index < text.length; index += 1) if (text[index] === separator) ends.push(index + 1);
  return ends;
};

const PARSERS = [
  {
    name: "cat-file --batch",
    parse: (bytes) => lerBatch(bytes, [OID_A, OID_B]),
    valid: `${OID_A} blob 3\nabc\n${OID_B} missing\n`,
    acceptedPrefixes: [],
    malformed: [
      `${OID_A} blob 3 x\nabc\n${OID_B} missing\n`,
      `${OID_A} blob\nabc\n${OID_B} missing\n`,
      `${OID_A} blob 3\nabc\n\n${OID_B} missing\n`,
      `${OID_A} blob 3\nabc\n${OID_B} missing\n${OID_C} missing\n`,
    ],
  },
  {
    name: "ls-tree -r -z",
    parse: lerArvore,
    valid: `100644 blob ${OID_A}\ta.js\x00160000 commit ${OID_C}\tm\x00`,
    acceptedPrefixes: [0, ...recordEnds(`100644 blob ${OID_A}\ta.js\x00160000 commit ${OID_C}\tm\x00`, "\x00")],
    malformed: [
      `100644 blob ${OID_A} x\ta.js\x00`,
      `100644 ${OID_A}\ta.js\x00`,
      `100644 blob ${OID_A}\ta.js\x00\x00`,
      `\x00100644 blob ${OID_A}\ta.js\x00`,
    ],
  },
  {
    name: "rev-parse --show-toplevel HEAD",
    parse: lerRaizECommit,
    valid: `/repo/m\n${OID_C}\n`,
    acceptedPrefixes: [],
    malformed: [`/repo/m\n${OID_C}\n\n`, `${OID_C}\n`, `/repo/m\n${OID_C} x\n`, `\n${OID_C}\n`],
  },
  {
    name: "diff --name-only -z",
    parse: separarPorNulo,
    valid: "a.js\x00b.js\x00",
    acceptedPrefixes: [0, 5, 10],
    malformed: ["a.js\x00\x00b.js\x00", "\x00a.js\x00"],
  },
  {
    name: "status --porcelain=v1 -z",
    parse: parseStatusPaths,
    valid: " M a.js\x00?? b.js\x00",
    acceptedPrefixes: [0, 8, 16],
    malformed: [" M a.js\x00\x00?? b.js\x00", "M a.js\x00", " M \x00", " Ma.js\x00", "XY a.js\x00"],
  },
];

for (const parser of PARSERS) {
  test(`should accept the complete valid output of ${parser.name}`, () => {
    assert.equal(refused(parser.parse(Buffer.from(parser.valid))), false);
  });

  test(`should refuse every prefix of ${parser.name} that is not a complete output`, () => {
    for (let length = 0; length < Buffer.byteLength(parser.valid); length += 1) {
      const prefix = Buffer.from(parser.valid).subarray(0, length);
      const expectedRefused = !parser.acceptedPrefixes.includes(length);
      assert.equal(refused(parser.parse(prefix)), expectedRefused, `${parser.name} prefix ${JSON.stringify(prefix.toString("utf8"))}`);
    }
  });

  test(`should refuse an empty record, a missing field and an extra field in ${parser.name}`, () => {
    for (const output of parser.malformed) {
      assert.equal(refused(parser.parse(Buffer.from(output))), true, `${parser.name} ${JSON.stringify(output)}`);
    }
  });
}

test("should return the paths of a complete status output", () => {
  assert.deepEqual(parseStatusPaths(Buffer.from(" M a.js\x00?? dir/b c.js\x00")), ["a.js", "dir/b c.js"]);
});
