import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// The source files of `src/` and their text, for the architecture tests that sweep the core (QUAL-6).
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function jsFilesUnder(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return jsFilesUnder(file);
    return /\.[cm]?js$/.test(entry.name) ? [path.relative(ROOT, file).split(path.sep).join("/")] : [];
  });
}

export const read = (relative) => readFileSync(path.join(ROOT, relative), "utf8");
export const sourceFiles = () => {
  const files = jsFilesUnder(path.join(ROOT, "src"));
  if (files.length === 0) throw new Error("no source file under src/: an empty sweep would pass in silence");
  return files;
};
