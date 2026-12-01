# @micelio/factory-tools

The commands of the Micelio software factory: `lint-issue` (Gate 1, the Definition of Ready, as a
script), [`lint-log`](#lint-log) (a `factory-log |` line checked before it is posted),
[`issue-ready`](#issue-ready) (what the workflow does with its result, and the project fields of
`project-fields-backfill`),
[`metrics`](#metrics) (the factory's numbers for a milestone), [`lint-draft`](#lint-draft) (the
shape of a draft's section "Instructions that were wrong or missing", and its "For review" answers
for the existing tests the diff edits, the check command in its Tests section, and a `wc -w` there),
[`docs-hits`](#docs-hits) (the Markdown files that still name a term a diff removed or a file it changes, and the header comment of that file),
[`lint-lane`](#lint-lane) (an issue's lane, and a diff checked against it),
[`revert-proof`](#revert-proof) (a test run on the merge base's production code, to show it fails there) and
[`verify-draft`](#verify-draft) (gate 4 of the `normal` lane: a draft's commands rerun and their
numbers compared).

## lint-issue

It checks a task against the rules below (section 12 of the engineering
standard, "Decisions and planning", and the Task template
`template/.github/ISSUE_TEMPLATE/task.md`) and prints a Markdown report that can be posted as an
issue comment.

```bash
# From this repository, until the package is published
npm run lint-issue --workspace packages/factory-tools -- bogd3v/micelio#729
npm run lint-issue --workspace packages/factory-tools -- --file test/fixtures/pass.md

# Once published
npx @micelio/factory-tools lint-issue bogd3v/micelio#729
```

A target `owner/repo#n` is read with `gh api repos/<owner>/<repo>/issues/<n>`, so `gh` must be installed
and signed in. `--file <path>` reads a Markdown file instead: the first line is `# <title>`, the
rest is the body; give `--repo owner/repo`, the issue's repository, for every issue outside the
repository the command runs in: it resolves a bare `#n` in "Depends on" and sets the repository of
the lane (below). Without `--repo`, a bare `#n` is resolved against the repository the command runs
in, the one `gh repo view` names, which is asked only when the body has such a reference. The exit
code is 0 when every rule passes, 1 when one fails, 2 when the arguments are wrong or the issue or
that repository cannot be read.

The report starts with `lane: <lane>`, the lane of the issue (`lint-lane`'s function, from the
`## Lanes` block of the `AGENTS.md` of the issue's own repository, read with `gh api`; with `--file`,
from the `AGENTS.md` at the root of the repository the command runs in, and with `--repo`, from that
repository's, read with `gh api` as for a target, so `--file --repo` needs `gh` signed in (a 404 for
`AGENTS.md` is no block; any other `gh` failure is exit 2); with no such file or block the lane is
`full`), so the `issue-ready` comment shows it.

```text
lane: full
**lint-issue** · `bogd3v/micelio#729` · 2026-10-24 · 1 of 8 rules fail

- `depends-on`: depends on bogd3v/micelio-plugin-core#44 is open.
```

### Rules

| Rule           | Passes when                                                                                                                                                                                                                                                                                    |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `title`        | The title starts with a type of the Task template (`feat`, `fix`, `docs`, `refactor`, `style`, `test`, `ci`, `perf`, `chore`), an optional `(scope)` and `: `; with a `!` before the colon when a line or list item of the body starts with `BREAKING CHANGE:` (section 7)                     |
| `task-parts`   | The five parts of a task are headings with something under them: Why, What to build, Requirements, Acceptance criteria, Progress. HTML comments and empty bullets left by the template do not count                                                                                            |
| `criteria`     | At least one item of "Acceptance criteria" names a command, a test or a file: it contains a backtick or `npm run`                                                                                                                                                                              |
| `citations`    | The body, outside HTML comments, cites a file path (`a/b.ts`, `dir/`, `AGENTS.md`; not a URL, nor `Node.js`) and an ADR or document: `ADR-n`, a `.md` file or a path under `docs/`, or a section of the standard                                                                               |
| `out-of-scope` | There is a non-empty "Out of scope" section, or a line outside code that starts with "Out of scope" and says something                                                                                                                                                                         |
| `delivery`     | There is a non-empty "Delivery" section                                                                                                                                                                                                                                                        |
| `depends-on`   | Every issue listed after "Depends on" (up to the end of that sentence) or in a "Depends on" section, is closed (the `state` of `gh api repos/<owner>/<repo>/issues/<n>`; a merged pull request does not count, one closed without merging does). A bare `#n` belongs to the issue's repository |
| `lane`         | Exactly one item of "Acceptance criteria" starts "Verified by the maintainer", and it reads "by reading the diff" in `express` and `normal`, or "on the stack" (or "on the run `AGENTS.md` names") in `full`. The report names the lane and the sentence it expected                           |

The `lane` rule checks that sentence against the lane `lint-lane` prints, so a lane raised with a
`Lane raised: <normal|full> (<comment URL>)` line ([`lint-lane`](#lint-lane)) asks for the sentence
of the raised lane. The rule also fails on more than one such line, on a line with no lane or no
comment URL, and on a line whose lane is not above the lane the title and paths set. `lint-issue`
does not read the comment.

Headings are matched at any level, ignoring case, emphasis and a trailing colon, by their name or
a name that starts with it as a whole word (`## Why this matters`, `## Out of scope (see #40)`).
A section runs to the next heading of the same or a higher level, so a part may have
subheadings, but the parts and the "Out of scope", "Delivery" and "Depends on" sections never
nest (`### Progress` under `## Delivery` ends it). HTML comments are ignored everywhere, so the
template's guidance cites nothing; `BREAKING CHANGE:`, "Depends on" and an "Out of scope" line are
also ignored inside fenced code blocks. After "Depends on" only the list up to the end of its
sentence counts (`Depends on #35. Part of #34.` depends on #35 alone). Setext headings (`Why`
over `===`) are not recognised.

`test/fixtures/` has `pass.md` and one `fail-<rule>.md` per rule; `fail-depends-on.md` names a
bare `#3`, so read without `--repo` its `depends-on` result is that of `#3` in the repository the
command runs in (the tests stub a repository where `#3` is not found).
`test/fixtures/builder-fase-1/` holds the first run on the milestone "Micelio · Builder, fase 1 —
Vista previa": each issue's body as read that day (`<repo>-<n>.input.md`) and its report
(`<repo>-<n>.md`). A test runs the offline rules on each body and compares them with the report.

## `issue-ready`

Turns the result of `lint-issue` into a label, a comment and a project Status; the `issue-ready`
workflow (`docs/workflows.md`) runs it with the Micelio bot's token in `GH_TOKEN`.

```bash
factory-tools issue-ready <owner/repo#n> --passed <true|false> --report <file> \
  --project <owner/number> --author <login> --association <author_association> --state <open|closed> \
  [--ready-status Ready] [--not-ready-status Todo] [--project-fields <file>]
```

An issue that is closed, or whose author is not an `OWNER`, `MEMBER` or `COLLABORATOR`, is skipped
(`skipped: …`, exit 0). A pass adds the issue to the project and sets Ready; a fail never adds it
and only moves a Status that is Ready back to Todo. An issue with the label `maintainer-run` is treated as a fail whatever `lint-issue` says, and its comment starts with a line saying the maintainer runs it (`docs/workflows.md`, "Label: `maintainer-run`").

With `--project-fields` (the workflow passes `.github/project-fields.json` of this repository), it
then sets the item's `Release line` and `Front` from the entry of the issue's milestone, only where
the field has no value:

```json
{
  "Micelio · Corte 0.7 — El sitio y el fediverso": {
    "releaseLine": "0.7",
    "front": "Plugin core",
    "frontByRepository": { "micelio-plugin-fediverse": "Fediverse" }
  }
}
```

The key is the milestone title, compared exactly; `frontByRepository` maps a repository name,
without the owner, to the Front it gets instead of `front`. A milestone with no entry, an issue with
no milestone or one not in the project prints `fields left alone: …` and changes nothing.

`factory-tools project-fields-backfill --milestone <title> --project <owner/number> --project-fields <file> --repositories <name,name,…>`
applies the same rules to every open issue of the milestone in those repositories, after reading
every field, option and issue; the `project-fields-backfill` workflow runs it (`docs/workflows.md`).

It prints one line per change and exits 0, or 2 with the reason (for example a Status option the
project does not have, or a Release line or Front option a milestone's entry names; nothing is changed then). The logic is tested against recorded API
responses in `test/fixtures/ready/`, with no network.

## `lint-draft`

Gate 2 reads the draft's section "Instructions that were wrong or missing" with this command, and
checks the diff for edited tests against "For review" and the "Tests" section for a `wc -w`. The shape of the first is in
`docs/factory.md`, "The learning loop".

```bash
# In the worktree of the branch, after `git add -N .` so that new files are in the diff
node <checkout>/packages/factory-tools/dist/cli.js lint-draft --file <draft> --base "$(git merge-base HEAD origin/main)" --logs <packet>/logs [--issue <file>]
```

It reads the section (the lines under that heading, up to the next heading; a leading `-` is
ignored) and the `files` of `.github/standard-sync.json` of the `micelio-engineering` checkout the
command was built in (the target repository has none), and lists
the lines that break a rule. Exit 0 when none does, 1 when one does, 2 when the arguments are wrong
or a file cannot be read.

- `Nothing` passes.
- A line that ends `fixed in <path>` fails when `git diff --name-only <ref>` lacks the path. In
  `micelio-engineering` a synced file is fixed under `template/<path>`, which is in the diff, so it
  passes.
- A line whose subject is `issue` or `standard` (case ignored) fails when it ends `fixed in <path>`,
  whatever the diff holds: they are reported to the master.
- A line whose subject is a synced file fails when it ends `fixed in <path>` and the path is not
  `template/<subject>`: outside `micelio-engineering` it is reported, inside it the fix is under
  `template/`.
- A line whose subject is an own file, `AGENTS.md` or a skill under `.claude/skills/` that
  `standard-sync.json` does not list, fails when it ends `reported to the master`. The standard, the
  issue and a synced file (outside `micelio-engineering`) end `reported to the master` and pass.
  In `micelio-engineering` (`home`: the worktree has `.github/standard-sync.json`) a synced file
  (with or without `template/`), a path under `template/` and a path under `herdr/` fail too: the
  problem says to fix it on the branch, and for a synced file to end `fixed in template/<path>`.
- A line in neither shape, a missing section and an empty one fail.
- An existing test file the diff removes lines from fails (`G3.3` of `docs/factory.md`), unless a
  line of the draft's "For review" section answers it, with or without a list bullet:
  `test-edit: <path> - <the sentence of the issue that asks for the change>`. The command lists them
  with `git diff --numstat --no-renames <ref>` (a path with one or more deleted lines). A test file
  has `.test.` or `.spec.` in its name, or is under a `__tests__/`, `tests/` or `e2e/` directory,
  and is not under a `fixtures/` directory. A new test file and a test the diff only adds to never
  fail. The line only tells the reviewer where to look: the reviewer still decides whether the issue
  asks for the edit.
- A list item or a line inside a fenced block of the section titled exactly "Tests" (up to the next
  heading) that runs `wc` with its `-w` flag fails: `wc -w`, `wc -lw`, `wc a.md -w`, `wc --words`
  (or a shorter `--w`), `wc -w<a.md`, and `wc` given by a path such as `/usr/bin/wc`. The total
  depends on the machine's locale. The word budgets are read from the test that holds them,
  `test/factory-files.test.ts` and `test/factory-docs.test.ts`. What counts as running it: the rule
  ignores quoted text, drops the words from the first one that starts with `#` (a shell comment),
  splits the line on `|`, `;`, `&` and `$(`, skips leading `VAR=value` words and `env`, and fails
  when the command is `wc` with a word-count flag. It also looks inside `xargs`, `docker run`,
  `docker exec`, `podman run` and `podman exec`: a later word that is `wc`, bare or with a path,
  followed by a word-count flag, fails. For `sh -c` and `bash -c` it reads the quoted argument as a
  line of its own. A line that only mentions `wc -w` (in quotes, or after other
  words), `wc -l`, a plain sentence and a `wc -w` outside that section pass.

- With `--logs <dir>` (without it the check below is skipped), each command of the "Tests" section
  needs a log in the packet, as `verify-draft` does. Two forms are read. A fenced block whose first
  line starts `$ ` fails when it has no line `log: logs/<name>.log`, or when `<dir>/<name>.log` is not
  a file (the path without its leading `logs/`; a folder under it counts). A list item (`- `, `* `,
  `1. `, `1) `) that starts with the command in backticks, read with `testsEntries` of `verify-draft`,
  fails when it names no `logs/<file>`, or when `<dir>/<file>` is not a file. A block whose
  preceding non-blank line holds `without the change`, and an item that holds those words or sits
  under a line that does and does not report `exit 0`, are runs shown failing: they stay inline and
  need no log. The problem names the command.

- With `--logs <dir>`, a line of the "Tests" section that is neither a command entry (the two forms
  above, an item's continuation lines included) nor inside a fenced block, and holds a span in
  backticks that starts with a command, fails: a run reported in a sentence has no log, so the
  problem names the command and says to report it as an entry with its log. A span starts with a
  command when it is a command of the first `## Commands` block of `AGENTS.md` (read as
  `verify-draft` does), or its first word is `npm`, `npx`, `node`, `git`, `bash`, `sh`, `docker`,
  `podman` or `cargo`, or a path that ends `.sh`, `.mjs` or `.js` (a `factory-slot.sh run --`
  prefix is skipped). A line that holds `Not run` or `without the change` is exempt, and so are the
  lines under a line that holds `without the change`. The backticked words of an entry's own
  summary, as in the item "`npm run check`: exit 0, `lint:licenses` ok", belong to the entry and are
  never read.
  A run reported with no command at all is not read.

- With `--logs <dir>`, each file a "Tests" entry names, a `logs/<file>` or a path that ends `.png`
  (read under the packet directory that holds `<dir>`, so `<dir>/..`), whose modification time is
  older than the newest modification time of the files the diff changes (the paths of
  `git diff --name-only <base>` plus the untracked files git does not ignore) fails (`G2.6` of
  `docs/factory.md`). The problem names the file, its time and the changed file that is newer. An
  entry that names its round as `round <k>`, or that sits under a line above its fenced block that
  does, is exempt, and so is a run shown failing `without the change`, as for a missing log. A file
  that does not exist is the missing-log rule's, and a changed file the diff deletes has no time.
  Without the times (a test's dependencies leave them out), the rule is skipped.

- With `--logs <dir>`, each figure of a "Tests" entry that starts with a command and names
  `logs/<file>` is compared with the text of that log, with the rules `verify-draft` applies to a
  run's output (`figures` and `numbersBefore` of `verify-draft`; "What it reads" below): a label
  before the number counts, thousands separators are read, `round <n>`, `exit <n>` and backticks are
  not figures, and a prose figure whose word the log never counts is not compared while the log
  counts another figure of the line. Each figure the log does not hold is a problem that names the
  command, the figure and the log (for example `the figure "700 passed" is not in logs/npm-test.log`).
  An entry that `verify-draft` prints as `earlier:` is compared with its own log too; a run shown
  failing `without the change` is exempt. A log that does not exist is the missing-log rule's.
  Without the log texts (`LintDraftDeps.logContents`, which `createDeps` sets), the rule is skipped.

- With `--issue <file>` (the issue's body; its first line `# <title>` is allowed; without it the check
  is skipped), each item of its "Acceptance criteria" that holds `` `<test file> > "<name>"` `` needs
  the test file in the worktree and a call `it(`, `test(`, `it.each(…)(` or `test.each(…)(` (not
  `.skip` or `.todo`) in it whose first argument is a string literal equal to `<name>`, byte for
  byte, escapes read (`\u2019`, `\'`). A template literal with `${` is not a literal. Otherwise the
  problem names the criterion, the file and the name, and says whether the file does not exist or no
  title matches (a title written with another apostrophe, or a describe and a title joined, matches
  none). A path that leaves the worktree is a file that does not exist.

- A draft whose "Tests" section has no entry that runs the check command and reports `exit 0`
  fails, and the problem names the command and `G2.1` of `docs/factory.md`: the check command is
  green in every lane, whatever the change touches. The command is the `check:` line of the first
  `## Commands` block of the worktree's `AGENTS.md` (read as `verify-draft` reads it); without such
  a line, `npm run check` when the worktree's root `package.json` has a `check` script. With neither,
  the rule does not apply. A `package.json` that is not JSON, or a file that exists and cannot be
  read, is exit 2, not a draft with no check command. An entry runs it when it starts with the command in backticks, after a
  `factory-slot.sh run --` prefix is removed, and its text says `exit 0`; `Not run: \`npm run check\``
  does not.

It does not judge whether a "Nothing" is true, nor whether the check command is green.

## `lint-log`

Checks a `factory-log |` line before the master posts it (`herdr/master.md`, "Correction log"),
because `parseLogLines` reads the destination only when the field before it is a category: with
another category it folds that word into What, and the error shows up in the scribe's pull request.
The scribe runs it on the text of the comments before it collects the lines.

```bash
node <checkout>/packages/factory-tools/dist/cli.js lint-log --file <comment file>
```

It reads the file, which holds the comment's text, as a comment body and checks each line that starts `factory-log |`; other lines
are ignored. The fields are separated by `|`, a space on each side: `factory-log | <date> |
<issue> | <what> | <category> | <destination>`. A line breaks the format when:

- its date is not `YYYY-MM-DD`;
- its issue is empty;
- its what is empty (a `|` inside the what is kept);
- its category, the field before the last, is not one of `lint`, `test`, `skill`, `standard`,
  `issue` or `docs` (`LOG_CATEGORIES` in `src/parse.ts`, the six of `docs/factory-log.md`);
- its last field is empty (`-` is the destination until the retro gives one), or the line has
  fewer than four fields after `factory-log |`; a line of four fields is the older form without a
  destination and passes when its last field is a category, and with another word there it fails
  naming the category;
- `parseLogLines` would read another date, issue, category or destination from it: when a `|`
  has no space on a side the reason asks for the spaces, and when every `|` has them but a field is
  empty (`| |`) the reason names the empty field, as `a field between the what and the category is
empty ("| |")`.

Exit 0 when every such line is right, or there is none. Exit 1 when one breaks the format; it
prints each line with its number in the file and the reason. Exit 2 when the arguments are wrong
(`--file <path>` and nothing else) or the file cannot be read.

## `revert-proof`

A test the draft says "fails without the change" is proof only if it fails on the merge base's production code with the branch's tests. The worker (`template/.claude/agents/worker.md`) and the verifier (`template/.claude/agents/verifier.md`, `template/.claude/skills/verify-pr/SKILL.md`) both run this command, and the draft's line is its output.

```bash
node <checkout>/packages/factory-tools/dist/cli.js revert-proof --base <rev> --cwd <worktree> --log <file> [--test <glob>]… [--link <path>]… -- <command…>
```

It copies the repository (the tracked files and the untracked ones that git does not ignore) into a scratch directory under `$FACTORY_TMP` (default `~/Git/factory/tmp`, as `herdr/factory-slot.sh`), restores each file the worktree changed against `<rev>` to its content at `<rev>`, deletes each file the change adds, leaves the test files as the worktree has them, runs `<command>` there and writes its whole output (standard output and standard error) to `--log`. The scratch directory is removed afterwards and the worktree is never written to. A test is a path that matches `test/**`, `tests/**`, `**/__tests__/**`, `e2e/**`, `**/fixtures/**`, `**/*.test.*`, `**/*.spec.*` or a `--test` glob. `--link` (default `node_modules`, repeatable; a path inside the repository, else exit 2) symlinks a folder the copy does not hold, so the command can run, and what the command writes through it reaches the worktree's folder. The workspace packages in it (symlinks that resolve inside the repository, one level deep and under an `@scope`) point at the copy's own folders, so they load the base's code. The copy has no `.git`; the unit is the file, never part of one. It needs `git` only: dependencies and builds are the repository's.

It prints the files it restored and deleted, the command's exit code and a verdict, and appends the same lines to `--log` after the command's output, so the log ends with the verdict (with no production file changed it holds just those lines, and a command ended by a signal adds its `error:` line):

| Verdict                                                              | Exit |
| -------------------------------------------------------------------- | ---- |
| `proven` (the command fails on the base's code)                      | 0    |
| `not proven: the command passes on the merge base's code`            | 1    |
| `not proven: no production file changed` (the command is not run)    | 1    |
| a usage error, a command that cannot start or was killed by a signal | 2    |

## `verify-draft`

Gate 4 of the `normal` lane (ADR-0003, D7, `docs/adr/0003-route-each-issue-through-a-lane-set-by-its-risk.md`)
is this script instead of the verifier agent: it reruns the commands of a draft's Tests section and
compares their numbers. The `full` lane keeps the verifier (`docs/factory.md`, gate 4).

```bash
node <checkout>/packages/factory-tools/dist/cli.js verify-draft --draft <draft> --logs <packet>/logs --cwd <clean copy>
```

`--logs` may be left out (below). `--timeout <minutes>` limits each run of a command (below); it is
a positive whole number, at most 35791 (the longest delay of a Node timer), and defaults to `10`.
Any other value is a usage error (exit 2).

Nothing is committed before gate 5, so `--cwd` is a clean copy: a fresh clone at the merge base with
the worktree's diff applied (`.claude/skills/verify-pr/SKILL.md`, "Build a clean copy"), and the
master runs the command through `herdr/factory-slot.sh run`. `--cwd` defaults to the current
directory. The script never builds or starts a stack and never names an engine: a draft whose
commands need the stack belongs to `full`.

**What it reads.** The items of the draft's `## Tests` section, bullets (`- `, `* `) and numbered
items (`1. `, `1) `, any number), up to the next heading of the same or a higher level. An item that
starts with a command in backticks is a command, and the rest of
the line is its summary:

```text
- `npm test`: exit 0, 23 test files, 482 passed (`logs/npm-test.log`)
```

- `exit <n>` is the expected exit code.
- Each `<n> <word>` is a figure: the output of the run must hold the same `<n> <word>` (`482 passed`
  matches `Tests  482 passed (482)`; a label before the number counts too: `23 test files` matches
  `Test Files  23 passed (23)`, `482 tests` matches `Tests  482 passed (482)`). Thousands may be written with a space or a comma. `round <n>`
  and anything in backticks are not figures.
  A figure whose word the output does not count at all (`+5 new tests`, `load 7.66 on 8 cores`:
  the output has no `<n> new` and no `<n> cores`) is prose and is not compared, as long as the
  output counts some other figure of the line; when it counts none of them, every figure is a
  mismatch (`<word>: draft <n>, the output has no "<n> <word>"`).
- When two entries run the same command (the same words, after the slot prefix is removed), only
  the last one is run and compared: a baseline on `main` or an earlier round does not run again.
  Each earlier one is printed `earlier:` and is neither a run nor a mismatch. A draft cannot avoid a
  run by repeating a command: the last entry of each command always runs.
- `<k> failed of <n>` marks a figure the repository does not reproduce: the command runs `n` times,
  the number of runs with a non-zero exit is compared as `variance`, and the exit code is not; with
  no log and with `--logs` it is a mismatch, as any command.
- `logs/<file>` names the file of `--logs` that holds the full output; a command with no such file
  is a mismatch. `--logs` is optional: without it (a pull request's CI has no `logs/` directory) a
  command with no log is not a mismatch, and the output has a line `logs: not checked` before the
  verdict.
- A command run through the slot script, `<path>/factory-slot.sh run -- <command>` (the way a worker
  reports the check command), is read as `<command>`: only that prefix, a first word that ends
  `factory-slot.sh` followed by `run --`, is removed, and the rest goes through the same rules as
  any command (below). The prefix is never run.
- A bullet that is under a line, or contains words, `without the change`, and does not report
  `exit 0`, is a run shown failing without the change: it is skipped (a run that reports `exit 0`
  is rerun whatever it says).
- An item that does not start with a command (and is not `no test: …`) is a criterion for the
  master.

**What it runs.** Only a repository command, without a shell, in `--cwd`: a line of the first
`## Commands` block of the `AGENTS.md` at the merge base (`git show HEAD:AGENTS.md` in the clean
copy, never the file the diff may have changed; `--cwd` must be a git clean copy) (the words before the first `<placeholder>`, plus the
arguments the draft gives), or `npm test` / `npm run <script>` for a script of its `package.json`.
Any other command, and any with a pipe, `;`, `&&`, a redirection, `$(…)`, a backtick, a URL or a
path outside the copy, is not run.

**How long a run may take.** Each run of a command (each of the `n` runs of a `k failed of n` figure
too) runs in its own process group and may take `--timeout` minutes (default `10`). A run still
going then is ended with every process it started: the group gets `SIGTERM`, then `SIGKILL` 10 s
later. The entry is a mismatch, `timed out after <n> min`, its output so far is printed (below),
and the next entry runs. In a `k failed of n` figure the same holds: the first run that times out
makes the entry that mismatch, and its other runs do not run.
Because a run's group is not `verify-draft`'s own, a signal sent to `verify-draft`'s group (as
`herdr/factory-slot.sh run` does on `INT`, `TERM` and `HUP`) would not reach it: so `verify-draft` passes a
`SIGINT`, `SIGTERM` or `SIGHUP` it gets on to the group of the run in progress (`SIGKILL` 10 s later
if the group is still there), starts no other run, and then ends on that signal. A process a
command leaves running in its group after the command ends gets `SIGKILL` when `verify-draft` exits.

**What it prints**, one line per item, then a verdict line in the words of the `verify-pr` skill:

| Line                                                | Meaning                                                                                          |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `match: <command>`                                  | the exit code and every compared figure agree with the draft                                     |
| `mismatch: <command>: <what>; …`                    | a different exit code or figure, a figure with no counterpart, no log, a run past `--timeout`    |
| `variance: <command>: draft …, got …`               | a `k failed of n` figure; never a mismatch                                                       |
| `earlier: <command> (a later entry runs it)`        | an entry whose command a later entry runs; not run, not a mismatch, not a command that ran       |
| `skipped: <command> (shown failing …)`              | a run shown failing without the change                                                           |
| `not run: <command>`                                | not a repository command; for the master, not a mismatch                                         |
| `not checked: <criterion>`                          | a bullet that is not a command; for the master                                                   |
| `no command ran: gate 4 of the normal lane needs …` | no entry is a `match`, `mismatch` or `variance`; printed before the verdict, which is then `Red` |
| `Verdict: Pass · 0 mismatches`                      | a command ran and none mismatches (`Verdict: Red · K mismatches` otherwise)                      |

Under a `mismatch:` line of a command that ran, a line `    output (last 40 lines):`, then the last
40 lines of that run's output (standard output, then standard error), each indented by four spaces,
so a pull request's CI log shows why a command exited as it did. A `variance:` line whose count
differs from the draft's gets the same block with the output of its last failing run (none when no
run failed). No other line gets one, and a mismatch with nothing run (`no log` on a variance figure,
a command that is not run) has none.

```text
mismatch: npm run verify:isolated: exit code: draft 0, got 1
    output (last 40 lines):
    npm error code E404
    …
```

A mismatch counts commands, not figures. Exit 0 when a command ran and nothing mismatches, 1 when a
command mismatches or no command ran (the line `no command ran: gate 4 of the normal lane needs at least one repository command in the
Tests section`, then `Verdict: Red · 0 mismatches`: a draft that `verify-draft` cannot check does
not pass), 2 when the
arguments are wrong or a file cannot be read, or the draft has no Tests section. It does not rerun
the tests the draft names as failing without the change, and it does not check the acceptance
criteria: the master reads the `skipped` and `not checked` lines.

## metrics

`metrics` reads one milestone from GitHub with `gh api` (read only; nothing is written back) and
prints the numbers of `docs/factory.md`, "Metrics", as Markdown tables.

```bash
# From this repository, until the package is published
npm run metrics --workspace packages/factory-tools -- --milestone "Micelio · Fábrica"
npm run metrics --workspace packages/factory-tools -- --milestone "Micelio · Fábrica" --fixtures test/fixtures/metrics
```

| Flag                   | Meaning                                                                                                                                                                                          |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `--milestone <title>`  | Required. The title of the milestone, exactly as GitHub shows it; if there is none, the error lists the titles of the repository                                                                 |
| `--repo <owner/repo>`  | The repository of the milestone; by default the one `gh repo view` names                                                                                                                         |
| `--maintainer <login>` | Whose comments count: the master posts as the maintainer, and their `time:` lines and review comments are measured. Default: the author of the lowest-numbered issue of the milestone (its epic) |
| `--log <path>`         | The correction log; default `docs/factory-log.md` of the repository root (`git rev-parse --show-toplevel`, so it works from a package folder), or `factory-log.md` inside `--fixtures`           |
| `--fixtures <dir>`     | Reads a recording instead of `gh api` (see below), so a run needs neither `gh` nor the network                                                                                                   |

The exit code is 0, or 2 when the arguments are wrong, the milestone does not exist or something
cannot be read. The output is six tables, a total row ending the first two, and three summary lines.

| Table                  | Column                                         | Counts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Issues (one per issue) | Times returned at gate 1                       | The maintainer's comments whose first line starts `Gate 1` and says `not ready`, `not started` or `held`, and `lint-issue` reports that name a failing rule, from the maintainer or from the `issue-ready` bot (below); each maintainer comment counts, so an issue held twice counts 2, and the bot's comment counts each time its edit history turns it to failing                                                                                                                                                                                    |
|                        | Gate 3 rounds                                  | The highest `round N` of the comments whose first line starts `Gate 3`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
|                        | Blocking findings                              | Over all the rounds: the `K Blocking` of the first line; if it has none, the lines of the report that start `**B<n>.`                                                                                                                                                                                                                                                                                                                                                                                                                                   |
|                        | Verifier mismatches                            | Over the maintainer's verification reports: the `K mismatch(es)` of the first line; if it has none, the `**Mismatches: K.**` line of the report; else 0. A report is a comment whose first line, without its markup (`<details><summary><b>…`, `# `, `**`), starts `Gate 4` or `Verification report`                                                                                                                                                                                                                                                    |
|                        | False reds, gate 3                             | The `accepted: n` line of the maintainer's `Gate 3` comments, summed: the Important findings the worker justified in "Answers to review" and the master accepted (0 without the line)                                                                                                                                                                                                                                                                                                                                                                   |
|                        | False reds, gate 4                             | The maintainer's `Gate 4` comments whose first line, without its markup, says `passed by the master`: reports whose discrepancies the master let through as noise                                                                                                                                                                                                                                                                                                                                                                                       |
| Pull requests          | Issue                                          | The issue of the milestone the body closes or refers to (`Closes`, `Fixes`, `Resolves` or `Refs #n`), `—` if none                                                                                                                                                                                                                                                                                                                                                                                                                                       |
|                        | Changed lines                                  | Additions plus deletions                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
|                        | Maintainer corrections                         | Comments on the diff (`pulls/<n>/comments`) by the maintainer                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
|                        | Red required checks                            | Over the commits pushed after the pull request opened (committer date later than `created_at`), the checks required on its base branch (`rules/branches/<base>`) that ended `failure`, `timed_out`, `cancelled`, `action_required` or `startup_failure`; once per commit and check. If the branch requires none, every check counts                                                                                                                                                                                                                     |
|                        | Findings with no log row (any kind)            | The `Gate 3` and `Gate 4` comments of the maintainer's with findings (a Blocking or an Important in a review, a mismatch in a verification) on the pull request's issue, when that issue has no `factory-log \| ` comment by the maintainer; 0 when it has one, or when the pull request has no issue. It counts every finding of any kind, though only a correction that could become a check, a skill or a rule gets a line (`docs/factory.md`, "The learning loop"): a finding that is a correction of the change itself counts here and has no line |
|                        | Defects after merge                            | For a merged pull request, the `fix` issues (title starts `fix`) of the repository whose body cites it as `#n` or `/pull/n`                                                                                                                                                                                                                                                                                                                                                                                                                             |
|                        | Minutes, diff / report                         | The maintainer's `time:` notes on the pull request, put together (see below): the minutes of the first reading in its column, 0 in the other, `—` in both when the note has none; `—` in all three when there is no note                                                                                                                                                                                                                                                                                                                                |
|                        | Minutes, Docker or test                        | The `stack`, `docker` or `test` minutes of the maintainer's `time:` notes, `—` when no note gives them                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
|                        | Silent approvals                               | The maintainer's reviews, approved or commented, with no text and no inline comment, on a pull request with no `time:` note from the maintainer. It counts reviews, so a pull request merged with no review and no note scores 0; an empty Minutes cell is what shows that case                                                                                                                                                                                                                                                                         |
|                        | Reports read first                             | 1 when the maintainer's `time:` notes say `report` (the reports were read first), 0 when there is a note that does not, `—` when there is none                                                                                                                                                                                                                                                                                                                                                                                                          |
|                        | Tokens, by role                                | From the master's `tokens \|` comments on the pull request's issue (below): input plus output by role, in the order the roles first appear, with the cache reads in brackets (`worker 225000 (cache 1400000)`); `—` when the issue has no such comment, never 0. The pull requests of one issue show the same cell, and its total row is empty                                                                                                                                                                                                          |
| Lanes (one per lane)   | Lane, Pull requests                            | `express`, `normal` and `full`, one row each. The lane of an issue is the `lane: <lane>` line of the last `Gate 1` comment of the maintainer that has one (below); without one it is `full`, so a recording made before the lanes reads every pull request as `full`. A pull request takes its issue's lane, and one with no issue is `full`                                                                                                                                                                                                            |
|                        | Defects after merge                            | The "Defects after merge" of the lane's pull requests, added                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
|                        | Tokens, by role                                | The `tokens \|` records of the lane's issues by role, in the format of "Tokens, by role" above, each issue counted once however many pull requests it has; `—` with none. The `master` and `canary` records are not here                                                                                                                                                                                                                                                                                                                                |
|                        | Minutes, diff / report / stack, Docker or test | The `time:` minutes of the lane's pull requests, added (0 where there is none)                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
|                        | Lead time, hours; median hours                 | For each merged pull request of the lane with an issue, the hours from the issue's first comment (anyone's) to the merge, to one decimal, and the median of those (`—` with none)                                                                                                                                                                                                                                                                                                                                                                       |
|                        | Calibration runs; found something              | The issues of the lane whose last lane line reads `(calibration: full)` ("The `lane:` line" below), and, of those, the ones with a Blocking finding at gate 3 or a mismatch at gate 4: the sample of ADR-0003, Decision 8. The issue keeps its lane in the table                                                                                                                                                                                                                                                                                        |
| Blocking by category   | Category, Findings                             | The `**B<n>.` lines of the reports, by the section 11 check (`Correctness`, `Contracts`, `Security`, `Tests`, `Documentation`, `Scope`) the `## ` heading above them starts with; any other heading is `uncategorised`; the Blocking of a first line the report does not list is `uncategorised`                                                                                                                                                                                                                                                        |
| Correction log         | Rows, With a destination, Learnings converted  | The rows of `docs/factory-log.md`; those whose Destination is not empty (`single …` and `declined` included); and those whose Destination is an issue, `#n`, the only ones that became a change                                                                                                                                                                                                                                                                                                                                                         |

The pull requests are those with the milestone, and those without any milestone whose body closes
or refers to one of its issues; one that belongs to another milestone is left out. The `Gate` lines
are the master's, and only comments by the maintainer's login are read. The one other thing read is
the failing `lint-issue` report that the `issue-ready` workflow posts: a comment by an app (a login
ending `[bot]`) whose first line is the marker `<!-- micelio:issue-ready -->` and the next one a
report with failing rules, so the bot's login does not matter. The workflow edits that one comment in
place, so the comment alone shows only its last state. `metrics` reads its edit history (GraphQL
`IssueComment.userContentEdits`, through `gh api graphql`, read only) and counts each version that
fails when the one before it did not: fail → pass counts 1, and fail → pass → fail counts 2. A
comment that was never edited counts 1 if it fails and 0 if it passes. `Gate` lines from the bot, or
the marker in a comment by a person, are not read.

A table after the correction log gives **Tokens of the milestone, by role**: input, output, cache reads
and input plus output of every `tokens |` record of the milestone (those of its issues and the
`master` and `canary` ones), one row per role in the order the roles first appear, and a total row;
`none` when there is no record.

Three lines follow. **Tokens per merged pull request without a later fix** is the tokens of every
`tokens |` record of the milestone's issues (input plus output; cache reads are not added; the
`master` and `canary` records are not in it) divided by the merged pull requests whose "Defects after
merge" is 0, with both numbers in brackets; `—` when there is no record or no such pull request. The
same line **with cache reads** adds the cache reads of those records to the tokens. The "Tokens, by
role" cell of an issue repeats on each of its pull requests, but both lines count the issue's
records once. The third, **Gate 3 rounds per issue**, gives the median of the "Gate 3 rounds" column
over the issues that have a round (the mean of the two middle values when the count is even), and the
number of rereads: the rounds after the first whose previous `Gate 3` round says `0 Blocking`, which
`herdr/master.md` ("Gate 3") starts with a sonnet reviewer on the changed hunks; a round after one with
a Blocking finding is a full round and is not counted. `—` when no issue has a round.

### The `tokens |` line

After each agent of a round ends, the master posts a comment on the issue with one line per agent
(the master's own record: `metrics` reads no Claude Code transcript and no telemetry):

```text
tokens | 2026-10-24 | #35 | worker | 1 | 120000 | 30000 | 900000
```

The fields are `tokens | <date> | <issue> | <role> | <round> | <input> | <output> | <cache read>`,
separated by `|`: the date is `YYYY-MM-DD`; the role is `worker`, `reviewer`, `verifier`, …; the three
numbers are the whole numbers the agent's session reports, with no separators. Only comments by the
maintainer's login are read; a line with another number of fields, a bad date, an empty field or a
number that is not whole is not read. Lines of the same role add up over the rounds, and a comment
may hold several lines. The `issue` field is not checked: the issue is the one the comment is on.
The roles `master` and `canary` are the exception: their lines belong to the milestone and not to the
issue the comment is on (the master posts its own on the epic at the end of each session, and the canary's at close), so they appear in the
milestone table only, never in a pull request's cell or in the per-pull-request lines.

### The `lane:` line

The master's `Gate 1` comment (its first line, without markup, starts `Gate 1`) may carry a line
`lane: <lane>`, with `express`, `normal` or `full` (case does not matter; a list bullet and
backticks around the lane are accepted):

```text
**Gate 1 (#237): ready**
lane: normal
```

One in five `express` and `normal` issues runs every gate of `full` as a calibration (ADR-0003,
Decision 8): the issues whose number is a multiple of 5. The master writes the line as
`lane: <lane> (calibration: full)`; the issue keeps its lane, and `metrics` marks it as a
calibration run (`IssueRow.calibration`) and counts it in the lane's two calibration columns. The
mark on a `full` lane is not read.

Only the maintainer's comments are read, and the last `lane:` line of a `Gate 1` comment, over all
the issue's comments, wins. Any other word, a `lane:` line in another comment and a comment by
someone else are not read. An issue with no such line is `full`. `record.sh` keeps the line when it
records a comment. Writing the line is the master's job (#238); `metrics` only reads it.

### The `time:` line

The maintainer writes a `time:` note on each pull request, in a comment of its conversation or in a
review (approving or only commenting; factory pull requests are opened from the maintainer's own
account, so there may be no approval). It lists minutes, each followed by its kind:

```text
time: 10m diff
time: 5 minutes report
time: 3m diff, 0m docker
time: 2m diff, 2m test (the admin page, headed Chromium, on a host copy of the branch)
time: diff read not stated, 2m test
time: 4m diff, 2m stack
time: 5m docker (diff read time not given)
time: maintainer's Docker check 4m (the demo site)
time: maintainer's stack check 4m
```

| Part     | Accepted                                                                                                                       | Examples                       |
| -------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------ |
| `time:`  | At the start of the line; case does not matter                                                                                 | `time:`, `Time:`               |
| Minutes  | Whole minutes, then the unit `m`, `min`, `mins`, `minute` or `minutes`, with or without a space                                | `10m`, `2 minute`              |
| Kind     | `diff` (the maintainer read the diff first) or `report` (the reports); `stack`, `docker` or `test` (the hands-on check)        | `3m diff`, `2m test`           |
| Lists    | Clauses separated by commas; `diff read not stated` (or `not given`) gives no minutes                                          | `3m diff, 0m docker`           |
| Stack    | `maintainer's stack check <n>m` (`Docker` or `test` in place of `stack`), as the maintainer writes a check made after the note | `maintainer's Docker check 4m` |
| The rest | A remark may follow, in parentheses or after a full stop; any other text in the list makes the line no note                    | `time: 10m diff.`              |

The `stack`, `docker` and `test` minutes are one column, "Minutes, Docker or test"; `stack` is read
as `docker` is (the standard says "the stack", and the factory host runs Podman), and a note with
more than one adds them. A note that is in none of these forms is not read (`time: 10 hours diff`, `time: 10m`). If
there are several notes, the latest wins, column by column: a later note that gives a diff or report
time replaces the earlier one, and one that gives only the hands-on time (`time: 2m docker`) keeps
the earlier diff or report time, and the other way round. The kinds are those of "The maintainer's
review levels" of `docs/factory.md`.

### Recorded fixtures

`test/fixtures/metrics/` is the recording of the milestone "Micelio · Fábrica" of this repository
and its pull requests #46 to #49, made by `record.sh` with `gh api`. Each file is what GitHub
returned, cut down by `record.jq` to what `metrics` reads, so that nothing but a login stands for a
person; the tests run `record.jq` on a sample comment and check that it keeps every line the
parsers read (`factory-log |`, `tokens |`, `accepted:`, headings, finding lines and the mismatch
count). `factory-log.md` is a copy of `docs/factory-log.md`, and `expected.md` is the output the
tests compare with.

What GitHub does not have is written by hand in `test/fixtures/metrics/overlay/`, with the same
layout, and `fixtureSource` reads it after the recording: its rows are added to a list file (a row
with the `number` of a recorded one replaces it), and any other file of it wins over the recorded
one. It holds issue #9052 and its pull request #9053 (a Gate 3 and a Gate 4 with findings and no
`factory-log |` line, with numbers GitHub does not have) and the `tokens |` lines and the `passed by
the master` report that the master had not posted on #35 to #37 when it was recorded. A recording
never touches it. `record.sh` writes to a temporary directory and replaces the recorded files only
when every call has succeeded, so a failed run leaves the fixtures as they were. Every pull
request of the recording has a `time:` note, so its Silent approvals are 0; the tests build the
other cases. Record again with `ISSUES=51 test/fixtures/metrics/record.sh
bogd3v/micelio-engineering 2 46 47 48 49`.

### Limits

- "Pushed after the pull request opened" is the committer date of each commit against the
  pull request's `created_at`: GitHub's API has no push time, so a commit made before opening and
  pushed after counts as before. Required checks are those of `rules/branches/<base>`; a repository
  that protects the branch with the classic protection instead has none there, and every check
  counts.
- Blocking findings and rounds are per issue, because the master's `Gate` comments are on issues;
  an issue with two pull requests shows them once, and no column says which pull request they
  belong to.
- Report formats differ from round to round: a Blocking finding the report does not list as a
  `**B<n>.` line is counted from the first line and filed as `uncategorised`; a round whose first
  line has no count and whose report lists none counts 0.

The library exports `lintIssue`, `RULE_IDS`, `report` and `run`, `runReady`, `applyReadiness`, `neutralise`, `GhError`, `MARKER`, `READY_LABEL`, `TRUSTED_ASSOCIATIONS` and the types of `ready.ts`, the readers `issueFromGh`,
`issueFromMarkdown`, `parseTarget` and `sections`, `metrics`, `renderMetrics`, the sources `ghSource`
and `fixtureSource`, the parsers `parseTime`, `parseEvent`, `parseLogLines`, `blockingByCategory` and
`countLog`, and their types. Before 1.0.0 any of them may
change in a `0.y` release (standard, section 7).

## `docs-hits`

Gate 2 runs it after `lint-draft`: "A document the change made false was left" is the commonest
correction of `docs/factory-log.md`, and a document cannot be listed once for all.

```bash
# In the worktree of the branch, after `git add -N .` so that new files are in the diff
node <checkout>/packages/factory-tools/dist/cli.js docs-hits --base "$(git merge-base HEAD origin/main)" --draft <draft>
```

It reads `git diff -U0 --no-renames <base>` and takes the terms of the lines the diff removes from
files that are neither Markdown (`.md`) nor tests (the test-file rule of `lint-draft`): a token of 6 or
more characters with a letter and a joiner (`.`, `:`, `/`, `-`) between word characters, or written
in capitals with `_` (`shared.playground`, `config.preview-token`, `DRAFT_PAGE_POPULATE`). Then it
lists each line of a tracked Markdown file that names one, with no word character next to it, as
`<path>:<line>: <term>`, and a verdict line. Exit 0 when nothing is listed, 1 when a hit is, 2 when
the arguments are wrong or git or a file fails. `--cwd <worktree>` (default the current directory)
is where git runs and where a relative `--draft` is read.

- A Markdown file the diff touches (a new one included) is not listed for a term: the worker read it.
- A second kind of hit comes from each file the diff changes that is neither Markdown nor a test: each
  line of a tracked Markdown file that names it by its path from the root, or by its path from that
  Markdown file's directory, is listed as `<path>:<line>: names <changed file>`, also in a Markdown
  file the diff touches; and, when the diff does not touch its leading comment block (the comment
  lines before its first line of code), `<changed file>:<line>: header comment`, the line being the
  first of the block. Both kinds count in the verdict's `<n> hit(s)`.
- `--draft <file>`: a line of its "For review" section, `docs-hits: <path> - <why it is still
true>` (a bullet and a `:<line>` after the path are ignored), answers every hit of that file, and
  it is not listed. The path of a changed file answers its header comment, and the path of a
  document the lines of it that name a changed file.
- It does not subtract the lines the diff adds: a term the new code names too is still a hit.
  Three rules give no term where the diff only moved text: a removed line whose text, without
  leading and trailing whitespace, equals a line the diff adds to the same file (it was reindented
  or moved, not removed); a file for which `git check-attr linguist-generated` prints `set` or
  `true` (the attribute GitHub folds in a diff; the root `.gitattributes` marks
  `packages/eslint-config/standard-hashes.json`, and another repository marks its own files); and a
  capitals token that starts inside a word (`fooBAR_BAZ` gives no term, `BAR_BAZ`).

It only reads. It does not catch a changed number, a behaviour described in other words (when the
document does not name the file), a table row that should gain an entry, a term in a source comment
other than the header comment of a changed file, a file that is not Markdown, nor a
hit in a file it lists that is true; the reviewer's check 5 stays the net for those.

## `lint-lane`

Sets an issue's lane at gate 1 and checks the diff against it at gate 2 (ADR-0003, D2 and D3,
`docs/adr/0003-route-each-issue-through-a-lane-set-by-its-risk.md`). The issue form reads the
`## Lanes` block of the `AGENTS.md` of the issue's repository on its default branch with `gh api`,
wherever it runs (a 404 is no block, so the lane is `full`; any other `gh` failure is exit 2);
`--file` and `--diff` read the `AGENTS.md` in the current directory, and `--diff` runs in the
worktree of the issue's repository.

```bash
node <checkout>/packages/factory-tools/dist/cli.js lint-lane bogd3v/micelio#729   # needs gh
node <checkout>/packages/factory-tools/dist/cli.js lint-lane --file <issue.md>    # first line "# <title>"
node <checkout>/packages/factory-tools/dist/cli.js lint-lane --diff "$(git merge-base HEAD origin/main)" --lane normal
```

**The issue form** prints `lane: express|normal|full` and one line per reason: the title's `!`, or
each path with the glob it matched (or `is normative`, or `matches no glob`). The paths are the
ones the body names in backticks: a token with a `/`, or one that ends in an extension that starts
with a letter; fenced blocks and HTML comments are not read. `gh` is needed only for
`<owner/repo#n>`.

**The diff form** takes the paths of `git diff --name-only <base>` plus the untracked files that git
does not ignore (add them with `git add -N .` or leave them untracked: both count). It exits 0 when
every path fits `--lane`; otherwise it exits 1, prints `lane: <the lane the diff fits>` and the
paths that raise it above `--lane`, each with its lane. Add the lane the diff fits to the issue
and run the gates it skipped. Unlike the issue form, it also reads the content of `package.json`
and `package-lock.json` (at `<base>` and in the worktree) to find a version file.

Rules, in this order:

- `express` (the diff form only): a **version file**, ahead of `contract:` and of "matches no
  glob". A changed `package.json` or `package-lock.json` is one when it exists at `<base>` and in
  the worktree, is not normative and matches no `stack:` glob, and its parsed JSON differs between
  the two only in string values that each are the `version` of a released package (its own
  top-level `version`, or in a lock the `version` of its `packages["<dir>"]` entry, or the lock's
  top-level `version` for the package at the lock's folder) or a pin of a
  released package (its value under `dependencies`, `devDependencies`, `peerDependencies` or
  `optionalDependencies`, with only the old version replaced by the new: `^0.2.10` to `^0.2.11`).
  A released package is a version file's `package.json` whose top-level `version` changes; a pin
  moved with no such `package.json` in the diff (a Dependabot upgrade) is not a version file. The
  two JSON texts must also have the same keys in the same order (the order of `exports` conditions
  carries meaning). The
  reason reads `<path> only moves the version of <name> <old> → <new>`. A path that fails the rule
  keeps the lane and the reason of the rules below.
- `full`: a `!` in the title's conventional prefix (`feat(x)!:`), or a path that matches `stack:` or
  `contract:`.
- `express`: the issue names at least one path, every path matches `express:`, and none is normative.
- `normal`: the rest. A path that matches no glob, and an issue that names no path, are `normal`,
  never `express`.
- Normative paths are fixed in the code and never `express`: `docs/engineering-standard.md`,
  `docs/standard/`, `docs/factory.md`, `AGENTS.md`, `CLAUDE.md`, `.claude/`, `template/` and
  `herdr/`. A normative path that also matches `stack:` or `contract:` is `full`.
- With no `## Lanes` block, or no `AGENTS.md`, every issue is `full`, and a diff fits only `full`.

The block is a `## Lanes` heading in `AGENTS.md`, up to the next heading of level 1 or 2, with the
lines `stack:`, `contract:` and `express:`, each a comma-separated list of globs. A line may start
with a list bullet, a glob may be in backticks, and the lines may sit in a fenced block. A line
that is missing, or empty, is an empty list.

```text
## Lanes

stack: compose.yaml, images/**, **/Dockerfile
contract: api/**, docs/contracts/*.md
express: docs/**/*.md, README.md, .github/project-fields.json
```

A glob matches the whole path, written with `/`: `*` is any run of characters but `/`, `**` is any
run including `/` (`**/` also matches nothing), `?` is one character but `/`, and a glob that ends
in `/` is a folder and matches everything under it.

**A raised lane.** The maintainer may raise a lane (`L.3`), and the issue says so with one line of
its body:

```text
Lane raised: full (https://github.com/<owner>/<repo>/issues/<n>#issuecomment-<id>)
```

The line starts with `Lane raised:`, after an optional list bullet, then `normal` or `full`, then
the URL of the comment that records the decision, bare or in parentheses; HTML comments, fenced
blocks and inline code are not read. The comment is not read either. With one such line, the issue
form prints the higher of that lane and the one the title and paths set, with the reason
`raised by the maintainer: <lane> (<URL>)`. A line that is not above that lane changes nothing,
and its reason says `the raise to <lane> is not above <lane>: not applied`. A line with no lane or
URL, and two lines or more, change nothing. `--diff` reads no issue, so the line does not change
it.

There is no option to force a lane: nobody lowers one with this command. Exit codes: 0 when the lane
is printed or the diff fits, 1 when the diff does not fit, 2 on a usage error or a file or `gh` that
cannot be read.
