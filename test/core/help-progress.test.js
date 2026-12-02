import { test } from "node:test";
import assert from "node:assert/strict";
import { getMessages } from "../../src/core/messages.js";

for (const language of ["en", "pt-BR"]) {
  const messages = getMessages(language);
  for (const [name, help] of [["help", messages.help], ["runtimeHelp", messages.runtimeHelp]]) {
    test(`should list spec done and spec progress with their flags in the ${name} of ${language}`, () => {
      const lines = help.split("\n");
      const done = lines.find((line) => /^\s+spec done\b/.test(line));
      const doneSyntax = (done ?? "").split("spec progress")[0];
      assert.ok(doneSyntax.includes("<slug> <task>") && doneSyntax.includes("--json"), help);
      const line = lines.find((candidate) => /\bspec progress\b/.test(candidate)) ?? "";
      const progress = line.slice(line.indexOf("spec progress"));
      assert.ok(progress.includes("--write") && progress.includes("--json"), help);
    });
  }
}

test("should describe spec done and spec progress in the words of each language in the package help", () => {
  const describe = (language) => getMessages(language).help.split("\n").filter((line) => /^\s+spec (done|progress)\b/.test(line));
  const english = describe("en");
  const portuguese = describe("pt-BR");
  assert.equal(english.length, 2);
  assert.equal(portuguese.length, 2);
  english.forEach((line, index) => assert.notEqual(line, portuguese[index]));
});
