// Normalizes the `install` output to compare it with the 05fe549 reference (CA-3; E-10 and R6-P2).
// Only what changes without the code changing is removed: inside the box, the `│` borders, spaces and
// line breaks (the wrap width depends on the path length); everywhere, the project path and the version
// in `Installer v…`, and the runtime file count (it changes with every runtime module; the tests assert
// it separately against `RUNTIME_FILES.length + 1`). Lines outside the box stay exact.
const BORDER = "│";
const VERSION = /Installer v\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?/;

const isBoxLine = (line) => line.startsWith(BORDER) && line.trimEnd().length > 1 && line.trimEnd().endsWith(BORDER);

export function normalizeInstallOutput(text, projectPath) {
  const withoutSpaces = (value) => value.replace(/\s/g, "");
  const lines = [];
  let box = null;
  const closeBox = () => {
    if (box !== null) lines.push(`[box] ${box.replaceAll(withoutSpaces(projectPath), "<PROJECT>")}`);
    box = null;
  };
  for (const line of text.split("\n")) {
    if (isBoxLine(line)) {
      box = (box ?? "") + withoutSpaces(line.trimEnd().slice(1, -1));
      continue;
    }
    closeBox();
    lines.push(line.replaceAll(projectPath, "<PROJECT>"));
  }
  closeBox();
  return replaceRuntimeCount(lines.join("\n").replace(VERSION, "Installer v<VERSION>"));
}

export function replaceRuntimeCount(text) {
  return text.replace(/\(\d+files,/g, "(<N>files,").replace(/\(\d+ files\)/g, "(<N> files)");
}
