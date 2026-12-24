// The rows of class C3 of review-proof-by-hash, derived from the exported schema (`INTERNAL_REVIEW_FIELDS`): the
// parser test runs them against `parseInternalReview`, and the disk test runs them through `planReviewed`.
import { Buffer } from "node:buffer";
import { INTERNAL_REVIEW_FIELDS } from "../../src/sdd/internal-review.js";

export const SLUG = "demo";
export const OID40 = "b".repeat(40);
export const OID64 = "c".repeat(64);

export const validProof = () => ({
  schemaVersion: 1,
  slug: SLUG,
  entries: [
    {
      task: "P1.2", reviewer: "mgr-review", at: "2026-12-03T12:00:00.000Z",
      files: [
        { path: "src/a.js", state: "present", sha256: "a".repeat(64), oid: OID40 },
        { path: "src/b.js", state: "deleted" },
        { path: "vendor/lib", state: "submodule", commit: OID64 },
      ],
    },
    {
      task: "P1.3", reviewer: "degraded", reason: "engine without isolation", at: "2026-12-03T13:00:00.000Z",
      files: [{ path: "src/c.js", state: "present", sha256: "d".repeat(64), oid: OID64 }],
    },
  ],
});

const FILE_POSITION = { present: 0, deleted: 1, submodule: 2 };

export const MISSING_FIELD_ROWS = [
  ...INTERNAL_REVIEW_FIELDS.root.map((field) => [`root without ${field}`, (proof) => delete proof[field], field]),
  ...INTERNAL_REVIEW_FIELDS.entry.required.map((field) => [`entry without ${field}`, (proof) => delete proof.entries[0][field], `entries[0].${field}`]),
  ...Object.entries(INTERNAL_REVIEW_FIELDS.file).flatMap(([state, fields]) => fields.map((field) => [
    `${state} file without ${field}`,
    (proof) => delete proof.entries[0].files[FILE_POSITION[state]][field],
    `entries[0].files[${FILE_POSITION[state]}].${field}`,
  ])),
];

export const EXTRA_FIELD_ROWS = [
  ["root with an extra field", (proof) => Object.assign(proof, { extra: 1 }), "extra"],
  ["entry with an extra field", (proof) => Object.assign(proof.entries[0], { extra: "x" }), "entries[0].extra"],
  ["file with an extra field", (proof) => Object.assign(proof.entries[0].files[0], { extra: "x" }), "entries[0].files[0].extra"],
  ["deleted file with sha256", (proof) => Object.assign(proof.entries[0].files[1], { sha256: "a".repeat(64) }), "entries[0].files[1].sha256"],
  ["deleted file with oid", (proof) => Object.assign(proof.entries[0].files[1], { oid: OID40 }), "entries[0].files[1].oid"],
  ["submodule file with oid", (proof) => Object.assign(proof.entries[0].files[2], { oid: OID40 }), "entries[0].files[2].oid"],
];

export const DOMAIN_ROWS = [
  ["schemaVersion", "schemaVersion 2", (proof) => Object.assign(proof, { schemaVersion: 2 }), "schemaVersion"],
  ["schemaVersion", "schemaVersion as a string", (proof) => Object.assign(proof, { schemaVersion: "1" }), "schemaVersion"],
  ["slug", "slug of another slice", (proof) => Object.assign(proof, { slug: "other" }), "slug"],
  ["entries", "entries that is not a list", (proof) => Object.assign(proof, { entries: {} }), "entries"],
  ["entries", "entry that is not an object", (proof) => proof.entries.splice(0, 1, "P1.2"), "entries[0]"],
  ["task", "task in lower case", (proof) => Object.assign(proof.entries[0], { task: "p1.2" }), "entries[0].task"],
  ["task", "task that is not an id", (proof) => Object.assign(proof.entries[0], { task: "P1" }), "entries[0].task"],
  ["reviewer", "reviewer outside the list", (proof) => Object.assign(proof.entries[0], { reviewer: "codex" }), "entries[0].reviewer"],
  ["reason", "reason with mgr-review", (proof) => Object.assign(proof.entries[0], { reason: "x" }), "entries[0].reason"],
  ["reason", "degraded without reason", (proof) => delete proof.entries[1].reason, "entries[1].reason"],
  ["reason", "degraded with an empty reason", (proof) => Object.assign(proof.entries[1], { reason: "" }), "entries[1].reason"],
  ["reason", "degraded with a reason of spaces", (proof) => Object.assign(proof.entries[1], { reason: "  " }), "entries[1].reason"],
  ["at", "at that toISOString does not give back", (proof) => Object.assign(proof.entries[0], { at: "2026-12-03T12:00:00Z" }), "entries[0].at"],
  ["at", "at that is not a date", (proof) => Object.assign(proof.entries[0], { at: "yesterday" }), "entries[0].at"],
  ["files", "empty files", (proof) => Object.assign(proof.entries[0], { files: [] }), "entries[0].files"],
  ["path", "empty path", (proof) => Object.assign(proof.entries[0].files[0], { path: "" }), "entries[0].files[0].path"],
  ["path", "absolute path", (proof) => Object.assign(proof.entries[0].files[0], { path: "/etc/a.js" }), "entries[0].files[0].path"],
  ["path", "path with ..", (proof) => Object.assign(proof.entries[0].files[0], { path: "src/../../a.js" }), "entries[0].files[0].path"],
  ["path", "path inside specs/", (proof) => Object.assign(proof.entries[0].files[0], { path: "specs/demo/04-plan.md" }), "entries[0].files[0].path"],
  ["path", "path that is specs", (proof) => Object.assign(proof.entries[0].files[1], { path: "specs" }), "entries[0].files[1].path"],
  ["path", "path repeated in the entry", (proof) => Object.assign(proof.entries[0].files[1], { path: "src/a.js" }), "entries[0].files[1].path"],
  ["state", "state outside the list", (proof) => Object.assign(proof.entries[0].files[1], { state: "renamed" }), "entries[0].files[1].state"],
  ["present.sha256", "sha256 in upper case", (proof) => Object.assign(proof.entries[0].files[0], { sha256: "A".repeat(64) }), "entries[0].files[0].sha256"],
  ...[63, 65].map((length) => ["present.sha256", `sha256 of ${length} hex`, (proof) => Object.assign(proof.entries[0].files[0], { sha256: "a".repeat(length) }), "entries[0].files[0].sha256"]),
  ...[39, 41, 63, 65].map((length) => ["present.oid", `oid of ${length} hex`, (proof) => Object.assign(proof.entries[0].files[0], { oid: "b".repeat(length) }), "entries[0].files[0].oid"]),
  ["submodule.commit", "commit that is not hex", (proof) => Object.assign(proof.entries[0].files[2], { commit: "z".repeat(40) }), "entries[0].files[2].commit"],
  ...[39, 65].map((length) => ["submodule.commit", `commit of ${length} hex`, (proof) => Object.assign(proof.entries[0].files[2], { commit: "c".repeat(length) }), "entries[0].files[2].commit"]),
];

const locations = (proof) => [
  ...INTERNAL_REVIEW_FIELDS.root.map((field) => [proof, field, field]),
  ...INTERNAL_REVIEW_FIELDS.entry.required.map((field) => [proof.entries[0], field, `entries[0].${field}`]),
  ...INTERNAL_REVIEW_FIELDS.entry.optional.map((field) => [proof.entries[1], field, `entries[1].${field}`]),
  ...Object.entries(INTERNAL_REVIEW_FIELDS.file).flatMap(([state, fields]) => fields.map((field) =>
    [proof.entries[0].files[FILE_POSITION[state]], field, `entries[0].files[${FILE_POSITION[state]}].${field}`])),
];

export const WRONG_TYPE_ROWS = locations(validProof()).flatMap(([, field, detail], index) => [{}, null, 1, true, []].map((value) => [
  `${detail} of type ${Array.isArray(value) ? "array" : value === null ? "null" : typeof value}`,
  (proof) => {
    const [holder] = locations(proof)[index];
    holder[field] = value;
  },
  detail,
])).filter(([description]) => !/^(schemaVersion of type number|entries of type array)$/.test(description));

export const BYTE_ROWS = [
  ["bytes that are not UTF-8", Buffer.from([0x7b, 0xff, 0x7d]), "encoding"],
  ["text that is not JSON", Buffer.from("{schemaVersion"), "json"],
  ["a byte order mark", Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(JSON.stringify(validProof()))]), "json"],
  ["a null root", Buffer.from("null"), "json"],
  ["a list root", Buffer.from("[]"), "json"],
  ["a number root", Buffer.from("1"), "json"],
];
