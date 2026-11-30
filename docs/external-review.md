# External review

**External review** lets a reviewer from **another provider** review a feature, besides the
`mgr-review` gate that runs on the same engine that implemented it. The reviewer is called with no
conversation and in read-only mode, answers in a fixed format, and MGR checks every citation
against the project rules guide and the feature spec before it counts as a finding.

It is **off by default**. A project that never turns it on sees no change in its flow: no new step,
nothing sent anywhere, and `spec archive` keeps its three conditions. The only visible trace is one
line at the end of `mgr install` that says it is off.

The first and only reviewer in this version is the [`codex`](https://developers.openai.com/codex)
CLI from OpenAI.

## What leaves your machine

Read this before turning it on.

- On every `review external`, the reviewer reads, in your project folder, the files the feature
  changed, the rules guide (`docs/sdd/09-review-rules.md`) and the feature PRD and spec, and sends
  what it reads to **its provider** (OpenAI, for `codex`).
- Each review consumes the **quota of the account** logged in to the reviewer on the machine that
  runs it.
- MGR stores no credential of the reviewer. Authentication is the reviewer's own login.

## Commands

| Command | What it does |
|---|---|
| `mgr review enable [--reviewer <id>]` | turns it on for the project, after showing what changes and asking for confirmation in a terminal |
| `mgr review disable` | turns it off; `spec archive` is back to three conditions and the recorded proofs stay |
| `mgr review consent [--reviewer <id>]` | records **your** consent to send your code, once per person and project, after a confirmation in a terminal |
| `mgr review revoke [--reviewer <id>]` | removes your consent |
| `mgr review set [--reviewer <id>] --model <model> --effort <level>` | the model and effort the reviewer uses; with none set, the reviewer's own default applies |
| `mgr review status [--json]` | on or off, where the value came from, the reviewers, their options and your consent |
| `mgr review external <slug> --base <ref> [--reviewer <id>]` | reviews the feature: the files changed since `<ref>`, outside `specs/` |
| `mgr review waive <slug> --reason "<why>"` | waives the review of one feature after a reviewer failure, in a terminal |

`review external` and `review status` also run in the project runtime. The others change the
project policy or need a person at a terminal, so they run only through the lifecycle CLI.

`mgr install` and `mgr update` **never** turn it on. The install prints one line with its state;
when the `externalReview` configuration is invalid, it finishes the installation, keeps its exit
code and prints a prominent warning with the field, the value found and the expected one, while
`review status`, `review external` and `spec archive` keep refusing that configuration.

## Turning it on: team and person

The two decisions live in different places on purpose:

- **The team turns on the requirement** (`review enable`), in `.mgr-core/config.json`, the team
  layer of the config. From then on, `spec archive` requires a valid external review.
- **Each person consents to sending their own code** (`review consent`), in
  `.mgr-core/config.local.json`, the personal layer, outside git. Without it, `review external`
  sends nothing and says why.

`review enable`, `review consent` and `review waive` always ask in a terminal, with "no" as the
default. In a non-interactive terminal they refuse and write nothing. There is no flag to skip
the confirmation.

## The proof

A successful review writes `specs/<slug>/external-review.json`. The file accumulates entries and
moves with the feature when it is archived:

- `review`: reviewer, version it reports, session id, base and HEAD commits, model and effort
  when set, and **every reviewed path in that HEAD**: a file with the sha256 of its content, a
  submodule with the commit it points to, or a path the feature removed, plus the findings and
  suggestions;
- `failure`: the reviewer failed (not installed, not logged in, failed, answered outside the
  format, no session id). It is not a review; it exists so a waiver can cite it;
- `waiver`: who waived, when, why, and the failure it follows.

The file hashes are read **before** the reviewer is called, pinned to that HEAD commit. Before the
call, the working copy of each reviewed file must be **byte for byte** the one in that commit: the
reviewer reads the disk, and the proof may only attest what it read. This is checked on the bytes,
not through `git status`, so a file hidden by `git update-index --assume-unchanged` or
`--skip-worktree` is caught too. A path below a directory that is a link or a file in your working
copy counts as absent: nothing outside the repository is read. If HEAD or the working tree changes while the reviewer runs,
**nothing is recorded, not even a reviewer failure**, and the command asks you to run it again.

The review is refused before calling the reviewer when:
- a reviewed file name is not valid UTF-8: the proof stores names as text and could not record it
  faithfully (rename the file to review it);
- the working copy of a reviewed file differs from the commit (see above), or a submodule is checked
  out at another commit than the one recorded;
- a reviewed path is not a safe relative path.

Submodules are always part of the reviewed paths and of the dirty-tree check, even when the project
sets `submodule.<name>.ignore`.

When the feature has neither a PRD nor a spec, the reviewer is asked to abstain on the Spec axis; an
answer that claims it reviewed that axis is treated as outside the format: a `failure` entry is
written to the proof file (when the tree did not change), and it does not count as a review.

A finding blocks only with a verbatim citation of a rule of `docs/sdd/09-review-rules.md` or a line
of the feature spec. For a rule, the quote must be inside **the item of that rule**: from its
`N. (ID)` line to the next item, a blank line, a heading or a block quote; a rule ID that only
appears in prose is not citable, and a rule ID that starts more than one item is ambiguous and
cannot block (`sdd-check` warns about it with `guide-rule-duplicate` and the lines). A finding whose citation MGR cannot find there becomes a
suggestion, recorded with the reason (`quote-not-in-rule`, `rule-not-in-guide`, `rule-ambiguous`,
`quote-not-in-guide`), the rule or source and the quote the reviewer sent.

A review exits 0 with or without findings: the exit code says the review happened, not that the
code conforms. Each finding is then fixed, decided by `mgr-review`, or taken to a person; after two
rounds, what is still in disagreement goes to the person running the feature.

## `spec archive` with external review on

With it on, `spec archive` adds a **fourth condition**: the last `review` of the proof must cover
the current files, that is, every reviewed path must be the same in HEAD now: the same content for
a file, the same commit for a submodule, and still absent or a directory for a removed path (a removed path that
came back, as a file or as a submodule, makes the proof stale; a 0.7.0 proof path with no exact match is stale too
when HEAD holds a name that is not UTF-8 and decodes to the same text, whatever that name holds). This also holds after the merge. Each failure has its own reason, and nothing is moved:

- no review yet (with a hint to consent first when your consent is missing);
- the proof cannot be read;
- some reviewed file or submodule changed, appeared or disappeared since the review: run it again;
- no git repository to check against.

It applies to **every** feature archived while it is on, including one that was ready before it
was turned on.

## Waiving

When the reviewer is down or the quota is exhausted, a person can waive the review of one feature:

```
mgr review waive <slug> --reason "quota exhausted until tomorrow"
```

- It is accepted only when the last entry of the proof is a reviewer `failure`: a waiver exists
  for a reviewer that is down, not to skip the review.
- It needs a reason and your initials (`mgr spec initials set <xx>`).
- `spec archive` then archives and prints, highlighted, that the feature was archived **without**
  external review, by whom, when and why. `spec status --archived` marks it.

## Known limits of this version

- **The proof is local and not cryptographic.** It shows the review happened over those files; it
  does not prevent someone from editing the file on purpose, or from turning the feature off to
  skip the fourth condition. A strong guarantee in CI is planned for after 1.0.
- **Another feature that changes the same files before the archive invalidates the proof.** Archive
  right after the merge.
- **Two writes to the same proof at the same time are not supported** (two reviews, or a review and a
  `review waive` whose confirmation is open): one may overwrite the entry of the other. Run them one
  after the other.
- **Byte-for-byte working copy.** When `core.autocrlf`, an `eol` attribute or a `clean`/`smudge`
  filter makes the bytes of a reviewed file on disk differ from the commit, the review is refused,
  even when git calls them equal. When the bytes match (for example, `core.autocrlf=input` on a file
  already stored with LF), the review runs.
- **A file name that is not valid UTF-8 cannot be reviewed**; rename it.
- **The working copy is read without following links, with one residual race.** Each file is opened
  with `O_NOFOLLOW` and checked against what `lstat` saw, and its parent directories are checked again
  after the read. Node has no directory-anchored open (`openat`), so a parent directory swapped and
  swapped back between the two checks is not caught. What is read is only compared locally; it is never
  sent.
- **A submodule is identified by the commit it points to**; its content is not hashed.
- **Only the `N. (ID)` item format of the guide is citable.** A guide written in another format has
  no citable rule.
- **Plugging another reviewer** means adding a reviewer sheet to the package; a sheet of your own in
  the project is not supported yet.
- **`spec-execute` does not call the review by itself yet.** In this version you run
  `review external`; the conditional step in `spec-execute` comes in 0.8.0.
