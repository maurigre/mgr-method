import { test } from "node:test";
import assert from "node:assert/strict";
import { getMessages } from "../../src/core/messages.js";
import { UNREADABLE_STATES } from "../../src/sdd/local-copy.js";
import { ADVERSE_STATES } from "../../src/sdd/spec-parser.js";
import { SPEC_FORMAT_CODES } from "../../src/sdd/spec-rules.js";

const en = getMessages("en");
const ptBR = getMessages("pt-BR");

const assertSentencePerLanguage = (key, identity, code) => {
  const sentences = [en[key](identity), ptBR[key](identity)];
  assert.notEqual(sentences[0], sentences[1]);
  for (const sentence of sentences) {
    assert.ok(sentence.trim().length > 0, identity);
    assert.ok(!sentence.endsWith(code), sentence);
  }
};

const assertStateSentence = (key, args, state, named) => {
  const sentences = [en[key](...args), ptBR[key](...args)];
  const [enProse, ptProse] = sentences.map((sentence) => sentence.replace(/`[^`]*`/g, ""));
  assert.notEqual(sentences[0], sentences[1]);
  assert.doesNotMatch(enProse, /[áàâãéêíóôõúç]/i);
  assert.doesNotMatch(ptProse, /\b(the|not|could|is|it)\b/i);
  for (const sentence of sentences) {
    assert.ok(sentence.trim().length > 0, state);
    assert.ok(sentence.includes(`\`${state}\``), sentence);
    assert.ok(sentence.includes(named), sentence);
  }
};

for (const state of UNREADABLE_STATES) {
  test(`should say that specs/ could not be listed as ${state} with a whole sentence in each language`, () => {
    assertStateSentence("specsNotListed", [state], state, "`specs/`");
  });

  test(`should say that a pointer target is ${state} with a whole sentence in each language`, () => {
    const target = "src/core/markdown.js";
    assertStateSentence("artifactProv2UnreadableMessage", [target, state], state, `\`${target}\``);
  });
}

for (const code of SPEC_FORMAT_CODES) {
  test(`should carry a message, a remediation and an example for ${code} in each language`, () => {
    for (const suffix of ["Message", "Remediation", "Example"]) {
      const key = `artifact${code.replace("SPEC-", "Spec")}${suffix}`;
      assert.ok(Object.hasOwn(en, key), key);
      assert.ok(Object.hasOwn(ptBR, key), key);
    }
  });
}

for (const [cls, states] of Object.entries(ADVERSE_STATES)) {
  test(`should name the class ${cls} with a whole sentence in each language`, () => {
    assertSentencePerLanguage("adverseClassSentence", cls, cls);
  });

  for (const state of states) {
    test(`should name the state ${cls}/${state} with a whole sentence in each language`, () => {
      assertSentencePerLanguage("adverseStateSentence", `${cls}/${state}`, state);
    });
  }
}
