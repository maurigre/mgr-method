import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ADVERSE_STATES, parse } from "../../src/sdd/spec-parser.js";
import { check } from "../../src/sdd/spec-rules.js";
import { blocking, findingTexts } from "../../src/sdd/findings.js";
import { getMessages } from "../../src/core/messages.js";
import { renderText } from "../../src/core/ui-text.js";
import { tempDir } from "../../scripts/lib/tmp.mjs";

const BIN = fileURLToPath(new URL("../../bin/mgr.js", import.meta.url));
const DISK = ADVERSE_STATES.disk.map((state) => `disk/${state}`);

const closed = (identity, rest = "refused (CA-1)") => `- **${identity}:** ${rest}`;
const inventory = ({ header = "**IN-1 [disk]:** the plan", states = DISK.map((identity) => closed(identity)) } = {}) =>
  [header, ...states].join("\n");
const replacing = (identity, line) => inventory({ states: DISK.map((each) => (each === identity ? line : closed(each))) });
const without = (identity) => inventory({ states: DISK.filter((each) => each !== identity).map((each) => closed(each)) });

const source = ({ version = 2, criteria = "- [ ] **CA-1:** observed", inputs = inventory(), premises = "" } = {}) =>
  `<!-- mgr-spec-format: ${version} -->\n${criteria}\n${inputs}\n${premises}\n`;
const findingsOf = (options) => check(parse(source(options)), "03-spec.md");
const codesOf = (options) => findingsOf(options).map((finding) => finding.code);

const DECISIONS = [
  ["format 1 without an inventory", { version: 1, inputs: "" }, ["SPEC-9"]],
  ["format 1 with a broken inventory", { version: 1, inputs: "**IN-1 [network]:** x", premises: "**PM-1:**" }, ["SPEC-9"]],
  ["format 2 without an inventory", { inputs: "" }, ["SPEC-5"]],
  ["format 3 without an inventory", { version: 3, inputs: "" }, ["SPEC-5", "SPEC-10"]],
  ["format 3 with a complete inventory", { version: 3 }, ["SPEC-10"]],
  ["format 2 without a criterion", { criteria: "", inputs: "" }, ["SPEC-1"]],
  ["format 3 without a criterion", { version: 3, criteria: "", inputs: "" }, ["SPEC-1", "SPEC-10"]],
  ["IN-none with a reason", { inputs: "**IN-none:** the change reads nothing" }, []],
  ["IN-none without a reason", { inputs: "**IN-none:**" }, ["SPEC-5"]],
  ["IN-none with a reason made of punctuation", { inputs: "**IN-none:** ." }, ["SPEC-5"]],
  ["IN-none together with an input", { inputs: `**IN-none:** nothing\n${inventory()}` }, ["SPEC-5"]],
  ["an empty IN-none together with an input", { inputs: `**IN-none:**\n${inventory()}` }, ["SPEC-5"]],
  ["an empty IN-none followed by one with a reason", { inputs: "**IN-none:**\n**IN-none:** nothing" }, []],
  ["an IN-none with a reason followed by an empty one", { inputs: "**IN-none:** nothing\n**IN-none:**" }, []],
  ["two empty IN-none", { inputs: "**IN-none:**\n**IN-none:**" }, ["SPEC-5"]],
  ["an empty IN-none, one with a reason and an input", { inputs: `**IN-none:**\n**IN-none:** nothing\n${inventory()}` }, ["SPEC-5"]],
  ["every state closed", {}, []],
  ["every state limited", { inputs: inventory({ states: DISK.map((identity) => closed(identity, "limit: not reachable")) }) }, []],
  ["a missing state", { inputs: without("disk/absent") }, ["SPEC-6"]],
  ["a criterion written with a leading zero", { criteria: "- [ ] **CA-01:** observed" }, []],
  ["a criterion that does not exist", { inputs: replacing("disk/absent", closed("disk/absent", "refused (CA-99)")) }, ["SPEC-7"]],
  ["a cited criterion that differs from the declared one only past the safe integers", { criteria: "- [ ] **CA-9007199254740992:** observed", inputs: inventory({ states: DISK.map((identity) => closed(identity, identity === "disk/absent" ? "refused (CA-9007199254740993)" : "limit: not reachable")) }) }, ["SPEC-7"]],
  ["two declared criteria that differ only past the safe integers", { criteria: "- [ ] **CA-9007199254740992:** observed\n- [ ] **CA-9007199254740993:** observed", inputs: inventory({ states: DISK.map((identity) => closed(identity, "refused (CA-9007199254740993)")) }) }, []],
  ["a limit that cites a missing criterion", { inputs: replacing("disk/absent", closed("disk/absent", "limit: later (CA-99)")) }, ["SPEC-7"]],
  ["a closed state without a criterion", { inputs: replacing("disk/absent", closed("disk/absent", "refused")) }, ["SPEC-7"]],
  ["a limit without a reason", { inputs: replacing("disk/absent", closed("disk/absent", "limit:")) }, ["SPEC-7"]],
  ["an outcome made of punctuation", { inputs: replacing("disk/absent", closed("disk/absent", "(CA-1).")) }, ["SPEC-7"]],
  ["a missing criterion after a nested pair", { inputs: replacing("disk/absent", closed("disk/absent", "refused (mode A (CA-1), CA-99)")) }, ["SPEC-7"]],
  ["a missing criterion before a nested pair", { inputs: replacing("disk/absent", closed("disk/absent", "refused (CA-99, mode (CA-1))")) }, ["SPEC-7"]],
  ["a nested criterion inside the outermost pair", { inputs: replacing("disk/absent", closed("disk/absent", "refused (mode A (CA-1))")) }, []],
  ["a parenthesis of the outcome before the criterion", { inputs: replacing("disk/absent", closed("disk/absent", "refused (see (a) log) (CA-1)")) }, []],
  ["a missing criterion in a pair before the last one", { inputs: replacing("disk/absent", closed("disk/absent", "refused (see CA-99) (CA-1)")) }, []],
  ["an unclosed parenthesis before the criterion", { inputs: replacing("disk/absent", closed("disk/absent", "refused ((CA-1)")) }, []],
  ["a criterion before a parenthesis that nothing opened", { inputs: replacing("disk/absent", closed("disk/absent", "refused CA-1)")) }, ["SPEC-7"]],
  ["a missing criterion before a parenthesis that nothing opened, after the pair", { inputs: replacing("disk/absent", closed("disk/absent", "refused (CA-1), see CA-99)")) }, []],
  ["a premise with a body", { premises: "**PM-1:** measured" }, []],
  ["a premise repeated by number", { premises: "**PM-1:** a\n**PM-01:** b" }, ["SPEC-8"]],
  ["an empty premise", { premises: "**PM-1:**" }, ["SPEC-8"]],
  ["a premise made of punctuation", { premises: "**PM-1:** —" }, ["SPEC-8"]],
  ["an orphan state above every input", { inputs: `${closed("disk/absent")}\n${inventory()}` }, ["SPEC-6"]],
  ["an orphan state after IN-none", { inputs: `**IN-none:** nothing\n${closed("disk/absent")}` }, ["SPEC-6"]],
  ["an orphan state of an unknown class", { inputs: `- **and/or:** both\n${inventory()}` }, ["SPEC-6"]],
  ["a state out of the vocabulary under an input", { inputs: `${inventory()}\n${closed("disk/unknown")}` }, ["SPEC-6"]],
  ["a state with an uppercase letter under an environment input", { inputs: inventory({ header: "**IN-1 [environment]:** the variable", states: [closed("environment/inherited"), closed("environment/Inherited")] }) }, ["SPEC-6"]],
  ["a state with a digit under an environment input", { inputs: inventory({ header: "**IN-1 [environment]:** the variable", states: [closed("environment/inherited"), closed("environment/inherited2")] }) }, ["SPEC-6"]],
  ["a state with an underscore under an environment input", { inputs: inventory({ header: "**IN-1 [environment]:** the variable", states: [closed("environment/inherited"), closed("environment/inherited_2")] }) }, ["SPEC-6"]],
  ["a state with a non-ASCII letter under an environment input", { inputs: inventory({ header: "**IN-1 [environment]:** the variable", states: [closed("environment/inherited"), closed("environment/não-lido")] }) }, ["SPEC-6"]],
  ["a criterion whose label is glued to its id and holds a slash", { criteria: "- [ ] **CA-1(validator/x):** observed" }, []],
  ["an input whose class is glued to its id and holds a slash", { inputs: inventory({ header: "- **IN-1[disk/race]:** the plan" }) }, ["SPEC-6", "SPEC-6", "SPEC-6", "SPEC-6", "SPEC-6"]],
];

for (const [name, options, expected] of DECISIONS) {
  test(`should report ${expected.join(" and ") || "nothing"} for ${name}`, () => {
    assert.deepEqual(codesOf(options), expected);
  });
}

test("should report every SPEC-5 to SPEC-8 finding as an error and SPEC-10 as a warning", () => {
  const findings = [
    ...findingsOf({ inputs: "" }),
    ...findingsOf({ version: 3, inputs: without("disk/absent"), premises: "**PM-1:**" }),
    ...findingsOf({ inputs: replacing("disk/absent", closed("disk/absent", "refused")) }),
  ];

  assert.deepEqual(findings.map((finding) => [finding.code, finding.severity]), [
    ["SPEC-5", "error"], ["SPEC-6", "error"], ["SPEC-8", "error"], ["SPEC-10", "warning"], ["SPEC-7", "error"],
  ]);
});

test("should report SPEC-5 on the line of the first empty IN-none when two are empty", () => {
  const [finding, ...rest] = findingsOf({ inputs: "**IN-none:**\n**IN-none:**" });

  assert.deepEqual(rest, []);
  assert.equal(finding.code, "SPEC-5");
  assert.equal(finding.line, 3);
});

test("should name the input and the missing state when ancestor-swapped is not closed", () => {
  const [finding, ...rest] = findingsOf({ inputs: without("disk/ancestor-swapped") });

  assert.deepEqual(rest, []);
  assert.equal(finding.code, "SPEC-6");
  assert.equal(finding.task, "IN-1");
  assert.equal(finding.line, 3);
  assert.equal(finding.message, "input `IN-1` does not close these required states: `disk/ancestor-swapped`");
});

const EN_CLASSES = [
  "\n- `process-output`: the output of a process, or a text that is parsed",
  "\n- `disk`: a file or a folder of the file system",
  "\n- `environment`: a value that comes from the environment of the process that runs the command",
  "\n- `race`: something that another actor can change while it is being used",
].join("");
const PT_CLASSES = [
  "\n- `process-output`: a saída de um processo, ou um texto que é interpretado",
  "\n- `disk`: um arquivo ou uma pasta do sistema de arquivos",
  "\n- `environment`: um valor que vem do ambiente do processo que roda o comando",
  "\n- `race`: algo que outro agente pode mudar enquanto está sendo usado",
].join("");

const EN_5 = "Declare one `IN-<n> [<class>]` for each external input the change reads, or only `IN-none: <reason>` when it reads none.";
const PT_5 = "Declare um `IN-<n> [<classe>]` para cada entrada externa que a mudança lê, ou só `IN-none: <razão>` quando ela não lê nenhuma.";
const EN_7 = "Close the state with an outcome and an existing `CA-<n>` between parentheses at the end of the line, or with `limit: <reason>`.";
const PT_7 = "Feche o estado com um desfecho e um `CA-<n>` existente entre parênteses no fim da linha, ou com `limit: <razão>`.";
const EN_8 = "Give each premise its own number and state what must be measured, with the source to read or the command to run.";
const PT_8 = "Dê a cada premissa um número próprio e escreva o que precisa ser medido, com a fonte a ler ou o comando a rodar.";

const CASES = [
  {
    name: "a missing declaration", code: "SPEC-5", options: { inputs: "" },
    en: ["spec declares neither an external input nor `IN-none` with a reason", EN_5],
    pt: ["a spec não declara entrada externa nem `IN-none` com razão", PT_5],
  },
  {
    name: "a contradictory declaration", code: "SPEC-5", options: { inputs: `**IN-none:** nothing\n${inventory()}` },
    en: ["spec declares `IN-none` and also an external input", EN_5],
    pt: ["a spec declara `IN-none` e também uma entrada externa", PT_5],
  },
  {
    name: "an unknown class", code: "SPEC-6", options: { inputs: "**IN-1 [network]:** x" },
    en: ["input `IN-1` declares a class outside the vocabulary: `network`", `Use only these classes between the brackets:${EN_CLASSES}`],
    pt: ["a entrada `IN-1` declara classe fora do vocabulário: `network`", `Use só estas classes entre os colchetes:${PT_CLASSES}`],
  },
  {
    name: "an input without a class", code: "SPEC-6", options: { inputs: "**IN-1:** x" },
    en: ["input `IN-1` declares no class", `Write at least one of these classes between brackets:${EN_CLASSES}`],
    pt: ["a entrada `IN-1` não declara classe", `Escreva entre colchetes ao menos uma destas classes:${PT_CLASSES}`],
  },
  {
    name: "a repeated class", code: "SPEC-6", options: { inputs: inventory({ header: "**IN-1 [disk, disk]:** x" }) },
    en: ["input `IN-1` declares the class `disk` more than once", "Write each class once between the brackets."],
    pt: ["a entrada `IN-1` declara a classe `disk` mais de uma vez", "Escreva cada classe uma vez entre os colchetes."],
  },
  {
    name: "a missing state", code: "SPEC-6", options: { inputs: without("disk/absent") },
    en: [
      "input `IN-1` does not close these required states: `disk/absent`",
      "Close each state with an outcome and a `CA-<n>`, or with `limit: <reason>`:\n- `disk/absent`: the path does not exist",
    ],
    pt: [
      "a entrada `IN-1` não fecha estes estados obrigatórios: `disk/absent`",
      "Feche cada estado com um desfecho e um `CA-<n>`, ou com `limit: <razão>`:\n- `disk/absent`: o caminho não existe",
    ],
  },
  {
    name: "a state of another class", code: "SPEC-6",
    options: { inputs: `${inventory()}\n${closed("environment/inherited")}` },
    en: [
      "input `IN-1` has the state `environment/inherited`, which does not belong to its classes",
      "Remove the state, or add its class between the brackets of the input.",
    ],
    pt: [
      "a entrada `IN-1` tem o estado `environment/inherited`, que não pertence às classes dela",
      "Remova o estado, ou acrescente a classe dele entre os colchetes da entrada.",
    ],
  },
  {
    name: "a repeated state", code: "SPEC-6", options: { inputs: `${inventory()}\n${closed("disk/absent")}` },
    en: ["input `IN-1` writes the state `disk/absent` more than once", "Keep one line for each state of the input."],
    pt: ["a entrada `IN-1` escreve o estado `disk/absent` mais de uma vez", "Mantenha uma linha para cada estado da entrada."],
  },
  {
    name: "a state without an input", code: "SPEC-6",
    options: { inputs: `**IN-none:** nothing\n${closed("disk/absent")}` },
    en: ["the state `disk/absent` has no input above it", "Move the state below its `IN-<n>`, with no heading or `IN-none` in between."],
    pt: ["o estado `disk/absent` não tem entrada acima dele", "Mova o estado para baixo do `IN-<n>` dele, sem título nem `IN-none` no meio."],
  },
  {
    name: "a repeated input", code: "SPEC-6",
    options: { inputs: `${inventory()}\n${inventory({ header: "**IN-01 [disk]:** again" })}` },
    en: ["input `IN-01` repeats the number of the input on line 3", "Give each input its own number."],
    pt: ["a entrada `IN-01` repete o número da entrada da linha 3", "Dê a cada entrada um número próprio."],
  },
  {
    name: "a state without an outcome", code: "SPEC-7",
    options: { inputs: replacing("disk/absent", "- **disk/absent:**") },
    en: ["state `disk/absent` has neither an outcome nor a limit with its reason", EN_7],
    pt: ["o estado `disk/absent` não tem desfecho nem limite com a razão", PT_7],
  },
  {
    name: "a state without a criterion", code: "SPEC-7",
    options: { inputs: replacing("disk/absent", closed("disk/absent", "refused")) },
    en: ["state `disk/absent` cites no acceptance criterion", EN_7],
    pt: ["o estado `disk/absent` não cita critério de aceitação", PT_7],
  },
  {
    name: "a state citing a missing criterion", code: "SPEC-7",
    options: { inputs: replacing("disk/absent", closed("disk/absent", "refused (CA-99)")) },
    en: ["state `disk/absent` cites `CA-99`, which is not a criterion of this spec", EN_7],
    pt: ["o estado `disk/absent` cita `CA-99`, que não é um critério desta spec", PT_7],
  },
  {
    name: "a repeated premise", code: "SPEC-8", options: { premises: "**PM-1:** a\n**PM-1:** b" },
    en: ["premise `PM-1` repeats the number of the premise on line 8", EN_8],
    pt: ["a premissa `PM-1` repete o número da premissa da linha 8", PT_8],
  },
  {
    name: "an empty premise", code: "SPEC-8", options: { premises: "**PM-2:**" },
    en: ["premise `PM-2` is empty", EN_8],
    pt: ["a premissa `PM-2` está vazia", PT_8],
  },
];

for (const { name, code, options, en, pt } of CASES) {
  test(`should explain ${name} as ${code} in each language`, () => {
    const findings = findingsOf(options);
    assert.deepEqual(findings.map((finding) => finding.code), [code]);
    const { message, remediation } = findingTexts(findings[0]);
    for (const [language, expected] of [["en", en], ["pt-BR", pt]]) {
      const table = getMessages(language);
      assert.deepEqual([renderText(table, message), renderText(table, remediation)], expected);
    }
  });
}

const EVERY_PROBLEM = {
  criteria: "- [ ] **CA-1:** observed\n- [ ] **CA-1:** again\n- [ ] **CA-3:**",
  inputs: `**IN-none:** nothing\n${inventory({
    states: [closed("disk/unexpected-type", "refused (CA-99)"), closed("disk/no-permission"), closed("disk/ancestor-swapped")],
  })}`,
  premises: "**PM-1:**",
};
const FORMAT_1_CODES = ["SPEC-2", "SPEC-3", "SPEC-4"];
const FORMAT_2_CODES = [...FORMAT_1_CODES, "SPEC-5", "SPEC-6", "SPEC-7", "SPEC-8"];

const VERSIONS = [
  [0, [...FORMAT_1_CODES, "SPEC-9"]],
  [1, [...FORMAT_1_CODES, "SPEC-9"]],
  [2, FORMAT_2_CODES],
  [3, [...FORMAT_2_CODES, "SPEC-10"]],
];

for (const [version, expected] of VERSIONS) {
  test(`should report ${expected.join(", ")} for the same broken spec in format ${version}`, () => {
    assert.deepEqual(codesOf({ ...EVERY_PROBLEM, version }), expected);
  });
}

test("should report only SPEC-0 for the same broken spec without the format marker", () => {
  const unmarked = source(EVERY_PROBLEM).split("\n").slice(1).join("\n");

  assert.deepEqual(check(parse(unmarked), "03-spec.md").map((finding) => finding.code), ["SPEC-0"]);
});

const FIXTURES = new URL("../fixtures/specs/", import.meta.url);
const FIXTURE_CODES = {
  "formato-1.md": ["SPEC-9"],
  "legado-checkbox.md": ["SPEC-0"],
  "legado-numerado.md": ["SPEC-0"],
};

test("should have an expected list of codes for every spec fixture", () => {
  assert.deepEqual(readdirSync(FIXTURES).sort(), Object.keys(FIXTURE_CODES).sort());
});

for (const [fixture, expected] of Object.entries(FIXTURE_CODES)) {
  test(`should report ${expected.join(" and ")} for the fixture ${fixture}`, () => {
    const parsed = parse(readFileSync(new URL(fixture, FIXTURES), "utf8"));

    assert.deepEqual(check(parsed, fixture).map((finding) => finding.code), expected);
  });
}

const EXEMPT_ALONE = [
  ["SPEC-9", { version: 1, inputs: "" }],
  ["SPEC-10", { version: 3 }],
];

for (const [code, options] of EXEMPT_ALONE) {
  test(`should not block in strict mode on ${code} alone`, () => {
    const findings = findingsOf(options);

    assert.deepEqual(findings.map((finding) => finding.code), [code]);
    assert.equal(blocking(findings, { strict: true }), 0);
  });
}

test("should exit 1 from spec validate when a format 2 spec has no inventory", () => {
  const repo = tempDir("mgr-spec-format-2-");
  const folder = path.join(repo, "specs", "x");
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, "03-spec.md"), source({ inputs: "" }));

  const run = spawnSync(process.execPath, [BIN, "spec", "validate", "--all", "--json"], { cwd: repo, encoding: "utf8" });

  assert.equal(run.status, 1, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout).findings.map((finding) => finding.code), ["SPEC-5"]);
});
