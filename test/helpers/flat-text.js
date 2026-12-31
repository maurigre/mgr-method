import { readFileSync } from "node:fs";

// The text of a file on one line, so an assertion on a sentence does not depend on where the line breaks.
export const readFlat = (file) => readFileSync(file, "utf8").replace(/\s+/g, " ");
