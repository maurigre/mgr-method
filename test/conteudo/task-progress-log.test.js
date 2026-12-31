import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import * as bundle from "../../src/core/bundle.js";
import { specValidate } from "../../src/commands/spec.js";
import { getMessages } from "../../src/core/messages.js";
import { readFlat } from "../helpers/flat-text.js";
import { tempDir } from "../../scripts/lib/tmp.mjs";

const SPEC_EXECUTE = readFlat(path.join(bundle.skillsDir(), "spec-execute", "SKILL.md"));

test("should tell spec-execute to close a task with spec done instead of editing the status by hand", () => {
  assert.ok(SPEC_EXECUTE.includes("close it with `node {{MGR_RUNTIME}} spec done <slug> <taskId>` instead of editing its `status` by hand"));
  assert.ok(!SPEC_EXECUTE.includes("set `- **status:** done` on it in `04-plan.md`"));
});

test("should tell spec-execute to regenerate the progress block after editing the plan by hand", () => {
  assert.ok(SPEC_EXECUTE.includes("`node {{MGR_RUNTIME}} spec progress <slug> --write`"));
});

test("should describe the log block of a task in every format and the refusal it enables", () => {
  assert.ok(SPEC_EXECUTE.includes("`## <taskId> — <title>` with the fields `files`, `decisions`, `tests` and `review`"));
  assert.ok(SPEC_EXECUTE.includes("with `N` 1, 2 or 3"));
  assert.ok(SPEC_EXECUTE.includes("`spec done` refuses the task until they exist"));
});

test("should restrict the review of a task of risk to the pack of the task and keep the full review for the closing gate", () => {
  assert.ok(SPEC_EXECUTE.includes("the diff of the task and the spec lines it cites"));
  assert.ok(SPEC_EXECUTE.includes("line 2 is `review-pack: <path>`"));
  assert.ok(SPEC_EXECUTE.includes("The closing gate is commissioned without a pack"));
  assert.ok(SPEC_EXECUTE.includes("The review of a task of risk is never skipped"));
  assert.ok(SPEC_EXECUTE.includes("`independent · no review pack (<reason>)`"));
});

const TEMPLATES = path.join(bundle.skillsDir(), "spec-create", "templates");
const template = (file) => readFileSync(path.join(TEMPLATES, file), "utf8");

test("should ship both plan examples at todo and cite spec done and spec progress --write in the plan template", () => {
  const plan = template("04-plan.md");
  assert.equal((plan.match(/- \*\*status:\*\* todo/g) ?? []).length, 2);
  assert.ok(!plan.includes("- **status:** done\n"));
  assert.ok(plan.includes("`spec done <slug> <taskId>`"));
  assert.ok(plan.includes("`spec progress <slug> --write`"));
});

test("should open the execution template with the format marker, a block with the four fields and the cost table", () => {
  const log = template("05-execution.md");
  assert.ok(log.startsWith("<!-- mgr-execution-format: 3 -->\n"));
  for (const field of ["files", "decisions", "tests", "review"]) assert.ok(log.includes(`\n- **${field}:** `), field);
  assert.ok(log.includes("\n## Custo de comissão\n\n| task | agent | model | effort | turns | cache read | cache created | output | determined | lines |\n|---|---|---|---|---|---|---|---|---|---|\n"));
});

const TEST_VALUES = [
  ["<feature>", "demo"], ["<title, in the user's language>", "First"], ["<title>", "First"],
  ["<path>", "a.js"], ["<name, shape, signature and QUANTITY — the rail>", "one function"],
  ["<name, shape, signature and QUANTITY>", "one function"], ["<observable criterion>", "tests green"],
  ["<junit-clean | code-analyzer | none>", "none"], ["<paths>", "a.js"], ["<decisions taken, each with its source>", "none"],
  ["<result, with the command that produced it>", "green"],
  ["independent · <reviewer> · <findings> (or: degraded · <reason>)", "independent · mgr-review · 0 standards · 0 spec"],
  ["<behavior delivered by the block>", "the first behavior"], ["<number of findings left open>", "0"],
  ["<number of places found outside the plan's list>", "0"],
  ["<agent>", "orquestrador"], ["<model>", "opus"], ["<effort>", "—"], ["<turns, or —>", "—"], ["<cache read, or —>", "—"], ["<cache created, or —>", "—"], ["<output, or —>", "—"],
  ["<forma or decisao>", "decisao"], ["<lines>", "10"],
];

const fill = (text) => TEST_VALUES.reduce((filled, [placeholder, value]) => filled.replaceAll(placeholder, value), text);

test("should give a project made from the two templates with test values a spec validate without errors, with P0.1 done", () => {
  const root = tempDir("task-progress-log-templates-");
  mkdirSync(path.join(root, "specs", "demo"), { recursive: true });
  const plan = fill(template("04-plan.md")).replace("- **status:** todo", "- **status:** done");
  writeFileSync(path.join(root, "specs", "demo", "04-plan.md"), plan);
  const log = fill(template("05-execution.md"));
  writeFileSync(path.join(root, "specs", "demo", "05-execution.md"), log);
  const out = [];
  const io = { out: (line) => out.push(line), err: (line) => out.push(line), style: { dim: (text) => text } };
  const exitCode = specValidate({ root, cwd: root, flags: { json: true }, positional: ["demo"], io, M: getMessages("en") });
  const result = JSON.parse(out.join("\n"));
  assert.equal(result.summary.errors, 0, JSON.stringify(result.findings));
  assert.equal(exitCode, 0);
  assert.ok(!/<[a-z]/.test(`${plan}${log}`.replace(/<!--[\s\S]*?-->/g, "")), "every placeholder outside the comments has a test value");
});

test("should keep each template comment whole, with no comment border quoted inside it", () => {
  for (const file of ["04-plan.md", "05-execution.md"]) {
    for (const comment of template(file).match(/<!--[\s\S]*?-->/g)) {
      assert.ok(!comment.slice(4).includes("<!--"), `${file}: ${comment.slice(0, 60)}`);
    }
  }
});

test("should tell spec-execute to write a review made in the authoring context as degraded, the form a marked log accepts", () => {
  assert.ok(SPEC_EXECUTE.includes("`degraded · reviewed in the authoring context`"));
});
