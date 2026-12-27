import { test } from "node:test";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { tempDir } from "../../scripts/lib/tmp.mjs";
import { createReviewIo, lerArvore, lerBatch, lerRaizECommit, parseIndex, parseOids, parseStatusEntries, parseStatusPaths, parseToplevel, separarPorNulo, withoutRepositoryLocalVariables } from "../../bin/review-io.js";
import { joinStaged } from "../../src/sdd/internal-review.js";
import { envSemCodex } from "../helpers/codex-falso.js";
import { isolatedGitEnv } from "../helpers/review-proof-git.js";

const GIT_ENV = isolatedGitEnv(envSemCodex());

const OID_A = "a".repeat(40);
const OID_B = "b".repeat(40);
const OID_C = "c".repeat(40);
const OID_D64 = "d".repeat(64);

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
    malformed: [" M a.js\x00\x00?? b.js\x00", "M a.js\x00", " M \x00", " Ma.js\x00", "XY a.js\x00",
      "?M a.js\x00", "   a.js\x00", "!! a.js\x00", "R  a.js\x00", " R a.js\x00", "C  a.js\x00", "UM a.js\x00", "DM a.js\x00"],
  },
  {
    name: "status --porcelain=v1 -z, entries in bytes",
    parse: parseStatusEntries,
    valid: " M a.js\x00?? b.js\x00",
    acceptedPrefixes: [0, 8, 16],
    malformed: [" M a.js\x00\x00?? b.js\x00", "M a.js\x00", " M \x00", " M\x00", " Ma.js\x00", "XY a.js\x00",
      "?M a.js\x00", "!! a.js\x00", "R  a.js\x00", "UM a.js\x00", " MM a.js\x00", "R  a.js\x00b.js\x00"],
  },
  {
    name: "rev-parse --show-toplevel",
    parse: parseToplevel,
    valid: "/repo/m\n",
    acceptedPrefixes: [],
    malformed: ["/repo\nm\n", "/repo/m\n\n", "repo/m\n", "\n", "/repo/m"],
  },
  {
    name: "ls-files -s -z",
    parse: parseIndex,
    valid: `100644 ${OID_A} 0\ta.js\x00160000 ${OID_D64} 3\tb\x00`,
    acceptedPrefixes: [0, ...recordEnds(`100644 ${OID_A} 0\ta.js\x00160000 ${OID_D64} 3\tb\x00`, "\x00")],
    malformed: [
      `100644 ${OID_A} 4\ta.js\x00`,
      ...[39, 41, 63, 65].map((length) => `100644 ${"a".repeat(length)} 0\ta.js\x00`),
      `1006440 ${OID_A} 0\ta.js\x00`,
      `100648 ${OID_A} 0\ta.js\x00`,
      `100644 ${OID_A} 0 x\ta.js\x00`,
      `100644 ${OID_A}\ta.js\x00`,
      `100644 ${OID_A} 0\t\x00`,
      `100644 ${OID_A} 0 a.js\x00`,
      `10064 ${OID_A} 0\ta.js\x00`,
      `100644 ${OID_A} 0\ta.js\x00\x00`,
    ],
  },
  {
    name: "hash-object -- <path>...",
    parse: (bytes) => parseOids(bytes, 2),
    valid: `${OID_A}\n${OID_D64}\n`,
    acceptedPrefixes: [],
    malformed: [`${OID_A}\n${OID_B}\n${OID_C}\n`, `${OID_A}\n`, `${OID_A}\n\n`, `${OID_A} x\n${OID_B}\n`,
      ...[39, 41, 63, 65].map((length) => `${OID_A}\n${"b".repeat(length)}\n`)],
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
  assert.deepEqual(parseStatusPaths(Buffer.from(" M a.js\x00?? dir/b c.js\x00")), [Buffer.from("a.js"), Buffer.from("dir/b c.js")]);
});

test("should return the raw bytes of a status path that is not valid UTF-8", () => {
  const name = Buffer.from([0x61, 0xff, 0xfe, 0x62]);
  const output = Buffer.concat([Buffer.from(" M "), name, Buffer.from([0x00])]);
  assert.deepEqual(parseStatusPaths(output), [name]);
});

test("should accept every XY pair git-status documents for porcelain v1 without renames nor ignored files", () => {
  const pairs = [" A", " M", " D", " T", "M ", "MM", "MT", "MD", "T ", "TM", "TT", "TD", "A ", "AM", "AT", "AD", "D ",
    "DD", "AU", "UD", "UA", "DU", "AA", "UU", "??"];
  for (const pair of pairs) assert.deepEqual(parseStatusPaths(Buffer.from(`${pair} a.js\x00`)), [Buffer.from("a.js")], pair);
});

test("should drop exactly the variables the installed git lists as local to a repository", () => {
  const local = execFileSync("git", ["rev-parse", "--local-env-vars"], { encoding: "utf8" }).trim().split("\n");
  const env = Object.fromEntries([...local, "PATH", "HOME"].map((name) => [name, "x"]));
  assert.deepEqual(Object.keys(withoutRepositoryLocalVariables(env)), ["PATH", "HOME"]);
});

test("should return the XY pair and the raw bytes of each path of a status output", () => {
  const notUtf8 = Buffer.from([0x66, 0xff, 0x2e, 0x6a, 0x73]);
  const output = Buffer.concat([Buffer.from(" M a.js\x00?? "), notUtf8, Buffer.from("\x00")]);
  assert.deepEqual(parseStatusEntries(output), [{ xy: " M", path: Buffer.from("a.js") }, { xy: "??", path: notUtf8 }]);
});


const gitRepository = () => {
  const repo = tempDir("review-io-git-");
  execFileSync("git", ["init", "-q"], { cwd: repo, env: GIT_ENV });
  return repo;
};

test("should give the changed paths with a line break and with bytes that are not UTF-8 intact, in raw bytes", () => {
  const repo = gitRepository();
  const notUtf8 = Buffer.from([0x66, 0xff, 0x2e, 0x74, 0x78, 0x74]);
  writeFileSync(path.join(repo, "line\nbreak.txt"), "a\n");
  writeFileSync(Buffer.concat([Buffer.from(`${repo}/`), notUtf8]), "b\n");
  const result = createReviewIo({ env: GIT_ENV }).git.changed(repo);
  assert.equal(result.ok, true);
  const paths = result.entries.map((entry) => [entry.xy, entry.path.toString("hex")]).sort();
  assert.deepEqual(paths, [["??", notUtf8.toString("hex")], ["??", Buffer.from("line\nbreak.txt").toString("hex")]].sort());
});

test("should give the absolute root of the work tree from a subfolder, and no root outside a repository", () => {
  const repo = gitRepository();
  mkdirSync(path.join(repo, "sub"));
  const git = createReviewIo({ env: GIT_ENV }).git;
  assert.deepEqual(git.toplevel(path.join(repo, "sub")), { ok: true, root: realpathSync(repo) });
  assert.deepEqual(git.toplevel(tempDir("review-io-no-git-")), { ok: false });
});

test("should accept a status entry whose path has a single byte", () => {
  assert.deepEqual(parseStatusEntries(Buffer.from(" M a\x00")), [{ xy: " M", path: Buffer.from("a") }]);
});

test("should give no changed paths outside a repository", () => {
  assert.deepEqual(createReviewIo({ env: GIT_ENV }).git.changed(tempDir("review-io-no-git-")), { ok: false });
});

test("should give no root when the root of the work tree has a line break", () => {
  const repo = path.join(tempDir("review-io-git-"), "line\nbreak");
  mkdirSync(repo);
  execFileSync("git", ["init", "-q"], { cwd: repo, env: GIT_ENV });
  assert.deepEqual(createReviewIo({ env: GIT_ENV }).git.toplevel(repo), { ok: false });
});

test("should give no changed paths when git exits 0 with an output that does not close", () => {
  const bin = tempDir("review-io-fake-git-");
  writeFileSync(path.join(bin, "git"), "#!/bin/sh\nprintf ' M a.js'\n");
  chmodSync(path.join(bin, "git"), 0o755);
  const env = { ...GIT_ENV, PATH: `${bin}${path.delimiter}${GIT_ENV.PATH}` };
  assert.deepEqual(createReviewIo({ env }).git.changed(gitRepository()), { ok: false });
});

const stagedOf = (repo) => {
  const git = createReviewIo({ env: GIT_ENV }).git;
  return joinStaged(git.stagedNames(repo).names, git.index(repo).entries);
};

test("should give the index entries of each staged path with its stage, a staged rename as a removal plus an addition", () => {
  const repo = gitRepository();
  writeFileSync(path.join(repo, "old.txt"), "same\n");
  execFileSync("git", ["add", "old.txt"], { cwd: repo, env: GIT_ENV });
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "base"], { cwd: repo, env: GIT_ENV });
  execFileSync("git", ["mv", "old.txt", "new.txt"], { cwd: repo, env: GIT_ENV });
  const oid = execFileSync("git", ["hash-object", "new.txt"], { cwd: repo, env: GIT_ENV, encoding: "utf8" }).trim();
  assert.deepEqual(stagedOf(repo), [
    { kind: "indexed", mode: "100644", oid, stage: 0, path: Buffer.from("new.txt") },
    { kind: "removed", path: Buffer.from("old.txt") },
  ]);
});

const spyGit = () => {
  const bin = tempDir("review-io-spy-git-");
  const record = path.join(bin, "argv");
  writeFileSync(path.join(bin, "git"), `#!/bin/sh\nprintf '%s\\n' "$@" > '${record}'\nprintf '%s\\n' ${OID_A} ${OID_B}\n`);
  chmodSync(path.join(bin, "git"), 0o755);
  return { bin, record, git: createReviewIo({ env: { ...GIT_ENV, PATH: `${bin}${path.delimiter}${GIT_ENV.PATH}` } }).git };
};

test("should give an empty list of oids for an empty list of paths without calling git", () => {
  const { bin, record, git } = spyGit();
  assert.deepEqual(git.blobOids(bin, []), { ok: true, oids: [] });
  assert.equal(existsSync(record), false);
});

test("should call hash-object with the paths after -- and nothing else, never writing", () => {
  const { bin, record, git } = spyGit();
  assert.deepEqual(git.blobOids(bin, ["a.js", "b.js"]), { ok: true, oids: [OID_A, OID_B] });
  assert.deepEqual(readFileSync(record, "utf8").split("\n").slice(0, -1), ["hash-object", "--", "a.js", "b.js"]);
});

test("should refuse the oids when hash-object prints another number of oids than paths", () => {
  const { bin, git } = spyGit();
  assert.deepEqual(git.blobOids(bin, ["a.js"]), { ok: false });
});

test("should accept exactly an empty output for zero paths", () => {
  assert.deepEqual(parseOids(Buffer.from(""), 0), []);
  assert.equal(parseOids(Buffer.from(`${OID_A}\n`), 0), null);
});

test("should give the oid of each path in the order of the paths, as the index records them", () => {
  const repo = gitRepository();
  writeFileSync(path.join(repo, "a.txt"), "first\n");
  writeFileSync(path.join(repo, "b.txt"), "second\n");
  execFileSync("git", ["add", "a.txt", "b.txt"], { cwd: repo, env: GIT_ENV });
  const indexed = execFileSync("git", ["ls-files", "-s"], { cwd: repo, env: GIT_ENV, encoding: "utf8" }).trim().split("\n").map((line) => line.split(" ")[1]);
  assert.deepEqual(createReviewIo({ env: GIT_ENV }).git.blobOids(repo, ["b.txt", "a.txt"]), { ok: true, oids: [indexed[1], indexed[0]] });
});

test("should give one indexed entry per stage of a staged path with a conflict", () => {
  const repo = gitRepository();
  const run = (...argv) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...argv], { cwd: repo, env: GIT_ENV, stdio: "pipe" });
  writeFileSync(path.join(repo, "f.txt"), "base\n");
  run("add", "f.txt");
  run("commit", "-qm", "base");
  run("checkout", "-qb", "other");
  writeFileSync(path.join(repo, "f.txt"), "other\n");
  run("commit", "-qam", "other");
  run("checkout", "-q", "-");
  writeFileSync(path.join(repo, "f.txt"), "main\n");
  run("commit", "-qam", "main");
  assert.throws(() => run("merge", "-q", "other"));
  assert.deepEqual(stagedOf(repo).map((entry) => [entry.kind, entry.stage, entry.path.toString()]), [
    ["indexed", 1, "f.txt"], ["indexed", 2, "f.txt"], ["indexed", 3, "f.txt"],
  ]);
});

const FAKE_GIT = [
  "#!/bin/sh",
  "case \"$1:$FAKE_MODE\" in",
  "  diff:names-cut) printf 'a.js' ;;",
  "  diff:*) printf 'a.js\\000' ;;",
  "  ls-files:index-fails) exit 1 ;;",
  `  ls-files:index-cut) printf '100644 ${OID_A} 0\\ta.js' ;;`,
  `  ls-files:*) printf '100644 ${OID_A} 0\\ta.js\\000' ;;`,
  "  hash-object:hash-fails) exit 1 ;;",
  "esac",
  "",
].join("\n");

const fakeGit = (mode) => {
  const bin = tempDir("review-io-fake-git-");
  writeFileSync(path.join(bin, "git"), FAKE_GIT);
  chmodSync(path.join(bin, "git"), 0o755);
  return { git: createReviewIo({ env: { ...GIT_ENV, FAKE_MODE: mode, PATH: `${bin}${path.delimiter}${GIT_ENV.PATH}` } }).git, cwd: bin };
};

test("should give no staged names and no index outside a repository", () => {
  const git = createReviewIo({ env: GIT_ENV }).git;
  const cwd = tempDir("review-io-no-git-");
  assert.deepEqual([git.stagedNames(cwd), git.index(cwd)], [{ ok: false }, { ok: false }]);
});

test("should give the staged names and the index as separate calls when both close", () => {
  const { git, cwd } = fakeGit("both-close");
  assert.deepEqual(git.stagedNames(cwd), { ok: true, names: [Buffer.from("a.js")] });
  assert.deepEqual(git.index(cwd), { ok: true, entries: [{ mode: "100644", oid: OID_A, stage: 0, path: Buffer.from("a.js") }] });
});

for (const [mode, call, failure] of [
  ["names-cut", "stagedNames", "the staged names do not close"],
  ["index-fails", "index", "ls-files fails"],
  ["index-cut", "index", "the index does not close"],
]) {
  test(`should give no ${call} when ${failure}`, () => {
    const { git, cwd } = fakeGit(mode);
    assert.deepEqual(git[call](cwd), { ok: false });
  });
}

test("should give no oids when hash-object fails", () => {
  const { git, cwd } = fakeGit("hash-fails");
  assert.deepEqual(git.blobOids(cwd, ["a.js"]), { ok: false });
});

for (const [call, argv] of [
  ["changed", []],
  ["stagedNames", []],
  ["index", []],
  ["blobOids", [["a.js"]]],
  ["toplevel", []],
]) {
  test(`should run exactly one git subprocess for ${call}, so the log wrapper has a line before and after it`, () => {
    const bin = tempDir("review-io-count-git-");
    const record = path.join(bin, "calls");
    writeFileSync(path.join(bin, "git"), `#!/bin/sh\necho "$1" >> '${record}'\n`);
    chmodSync(path.join(bin, "git"), 0o755);
    const git = createReviewIo({ env: { ...GIT_ENV, PATH: `${bin}${path.delimiter}${GIT_ENV.PATH}` } }).git;
    git[call](bin, ...argv);
    assert.equal(readFileSync(record, "utf8").split("\n").length - 1, 1);
  });
}

test("should list a file changed only in a commit that a rewrite dropped from the history", () => {
  const repo = gitRepository();
  const run = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: repo, env: GIT_ENV, encoding: "utf8" }).trim();
  const commitFile = (content) => {
    writeFileSync(path.join(repo, "dropped.txt"), content);
    run("add", "dropped.txt");
    run("commit", "-q", "-m", content);
    return run("rev-parse", "HEAD");
  };
  const base = commitFile("one");
  const dropped = commitFile("two");
  run("reset", "-q", "--hard", base);
  writeFileSync(path.join(repo, "HEAD"), "a file named like the revision");
  const { git } = createReviewIo({ env: GIT_ENV });
  assert.deepEqual(git.filesSince(repo, dropped), { ok: true, files: [Buffer.from("dropped.txt")] });
  assert.deepEqual(git.filesSince(repo, base), { ok: true, files: [] });
  assert.deepEqual(git.filesSince(repo, "0".repeat(40)), { ok: false });
});
