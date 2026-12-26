import { test } from "node:test";
import assert from "node:assert/strict";
import { read, sourceFiles } from "../helpers/source-files.js";

const SLUG_SOURCE = "src/sdd/artifacts.js";
const SLUG_FILTER = /\.filter\(\s*\(?\s*(\w+)\s*\)?\s*=>\s*(?:\1\s*===\s*slug\b|slug\s*===\s*\1\b)/;

test("should filter the feature names by the slug only inside the artifacts module", () => {
  const offenders = sourceFiles().filter((file) => file !== SLUG_SOURCE && SLUG_FILTER.test(read(file)));
  assert.deepEqual(offenders, [], `feature names filtered by slug outside ${SLUG_SOURCE}: ${offenders.join(", ")}`);
});
