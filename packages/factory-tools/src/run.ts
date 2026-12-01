import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { errorLine } from './errors.js'
import { OWNER_REPO, issueFromGh, issueFromMarkdown, parseTarget } from './issue.js'
import type { Issue, IssueRef } from './issue.js'
import { issueLane, parseLanes, readRepoLanes, readRestIssue } from './lane.js'
import type { LaneGlobs } from './lane.js'
import { metrics } from './metrics.js'
import { renderMetrics } from './render.js'
import { report } from './report.js'
import { hasBareDependency, lintIssue } from './rules.js'
import type { IssueClosed } from './rules.js'
import { fixtureSource, ghSource } from './source.js'
import type { Source } from './source.js'

/** What `run` needs from the outside world, so that tests can replace the network and the clock. */
export interface RunDeps {
  /** Reads an issue with `gh api repos/<repo>/issues/<n>`. */
  readIssue: (ref: IssueRef) => Promise<Issue>
  isClosed: IssueClosed
  /** Reads a file given with `--file`, relative to the working directory. */
  readText: (path: string) => Promise<string>
  /**
   * The `## Lanes` block of an `AGENTS.md`, for the `lane` rule; `null` when there is none, and
   * then every issue is `full`. Given the issue's repository, it reads that repository's
   * `AGENTS.md` (the default asks `gh`); given `null`, for `--file` without `--repo`, the
   * `AGENTS.md` at the root of the repository the command runs in.
   */
  readLanes?: (repo: string | null) => Promise<LaneGlobs | null>
  /** The day of the run, `YYYY-MM-DD`. */
  today: () => string
  /** The root of the repository the command runs in, where `docs/factory-log.md` is. */
  repoRoot?: () => Promise<string>
  /**
   * The repository `gh` is in, as `owner/repo`, for `metrics` without `--repo` and for a bare `#n`
   * of `lint-issue --file` without `--repo`.
   */
  currentRepo?: () => Promise<string>
  /** Where `metrics` reads GitHub from: the recording in `fixtures`, or `gh api` for `repo`. */
  metricsSource?: (repo: string, fixtures: string | null) => Source
}

/** The outcome of a run: the exit code and what goes to standard output and standard error. */
export interface RunResult {
  /** 0 when every rule passes, 1 when one fails, 2 on a usage or read error. */
  code: 0 | 1 | 2
  stdout: string
  stderr: string
}

const USAGE = `Usage:
  factory-tools lint-issue <owner/repo#n>
  factory-tools lint-issue --file <path> [--repo <owner/repo>]
  factory-tools metrics --milestone <title> [--repo <owner/repo>] [--maintainer <login>]
                        [--log <path>] [--fixtures <dir>]
`

/**
 * Runs `factory-tools` with its arguments, without touching the process.
 *
 * @param argv - The arguments after the program name, starting with the command.
 */
export async function run(argv: string[], deps: RunDeps = defaultDeps): Promise<RunResult> {
  const [command, ...args] = argv
  if (command === 'metrics') return runMetrics(args, deps)
  if (command !== 'lint-issue') return usage(command ? `unknown command "${command}"` : '')
  const options = parseArgs(args)
  if (typeof options === 'string') return usage(options)
  let issue: Issue
  try {
    issue =
      'file' in options
        ? await issueFromFile(options.file, options.repo, deps)
        : await deps.readIssue(options.ref)
  } catch (error) {
    return { code: 2, stdout: '', stderr: `error: ${errorLine(error)}\n` }
  }
  let globs: LaneGlobs | null
  try {
    globs = await (deps.readLanes ?? defaultReadLanes)(
      'file' in options ? options.repo : options.ref.repo
    )
  } catch (error) {
    return { code: 2, stdout: '', stderr: `error: ${errorLine(error)}\n` }
  }
  const results = await lintIssue(issue, deps.isClosed, globs)
  const target = 'file' in options ? options.file : `${options.ref.repo}#${options.ref.number}`
  return {
    code: results.every((item) => item.ok) ? 0 : 1,
    stdout: report(target, deps.today(), results, issueLane(issue.title, issue.body, globs).lane),
    stderr: '',
  }
}

/**
 * The issue of `--file`. With no `--repo`, a body with a bare `#n` dependency belongs to the
 * repository the command runs in; any other body keeps no repository, and nothing is asked.
 */
async function issueFromFile(path: string, repo: string | null, deps: RunDeps): Promise<Issue> {
  const issue = issueFromMarkdown(await deps.readText(path), repo)
  if (repo !== null || !hasBareDependency(issue.body)) return issue
  return { ...issue, repo: await (deps.currentRepo ?? defaultDeps.currentRepo)() }
}

/**
 * `factory-tools metrics`: reads the milestone and prints the tables of `renderMetrics`.
 * The exit code is 0, or 2 when the arguments are wrong or something cannot be read.
 */
async function runMetrics(args: string[], deps: RunDeps): Promise<RunResult> {
  const options = parseMetricsArgs(args)
  if (typeof options === 'string') return usage(options)
  try {
    const repo =
      options.fixtures === null
        ? (options.repo ?? (await (deps.currentRepo ?? defaultDeps.currentRepo)()))
        : ''
    const source = (deps.metricsSource ?? defaultMetricsSource)(repo, options.fixtures)
    const log =
      options.log ??
      (options.fixtures === null
        ? join(await (deps.repoRoot ?? defaultDeps.repoRoot)(), 'docs', 'factory-log.md')
        : join(options.fixtures, 'factory-log.md'))
    const result = await metrics(source, {
      milestone: options.milestone,
      ...(options.maintainer === null ? {} : { maintainer: options.maintainer }),
      log: await deps.readText(log),
    })
    return { code: 0, stdout: renderMetrics(result, deps.today()), stderr: '' }
  } catch (error) {
    return { code: 2, stdout: '', stderr: `error: ${errorLine(error)}\n` }
  }
}

interface MetricsOptions {
  milestone: string
  repo: string | null
  maintainer: string | null
  log: string | null
  fixtures: string | null
}

function parseMetricsArgs(args: string[]): MetricsOptions | string {
  const values = new Map<string, string>()
  for (let i = 0; i < args.length; i++) {
    const name = args[i] ?? ''
    if (!['--milestone', '--repo', '--maintainer', '--log', '--fixtures'].includes(name)) {
      return `unknown argument "${name}"`
    }
    const value = args[++i]
    if (value === undefined) return `${name} needs a value`
    values.set(name, value)
  }
  const milestone = values.get('--milestone')
  if (milestone === undefined) return 'metrics needs --milestone <title>'
  const repo = values.get('--repo') ?? null
  if (repo !== null && !new RegExp(`^${OWNER_REPO}$`).test(repo))
    return `"${repo}" is not owner/repo`
  return {
    milestone,
    repo,
    maintainer: values.get('--maintainer') ?? null,
    log: values.get('--log') ?? null,
    fixtures: values.get('--fixtures') ?? null,
  }
}

const exec = promisify(execFile)

/** The property `name` of `json`, `undefined` when `json` is no object or has none. */
const field = (json: unknown, name: string): unknown =>
  typeof json === 'object' && json !== null
    ? Object.getOwnPropertyDescriptor(json, name)?.value
    : undefined

const defaultMetricsSource = (repo: string, fixtures: string | null): Source =>
  fixtures === null ? ghSource(repo) : fixtureSource(fixtures)

/**
 * The root of the git repository that contains `cwd`. `npm run --workspace` starts in the
 * package's folder, so the correction log cannot be found from the working directory.
 *
 * @throws `Error` when `cwd` is not in a git repository.
 */
export async function repoRoot(cwd: string): Promise<string> {
  try {
    const { stdout } = await exec('git', ['rev-parse', '--show-toplevel'], { cwd })
    return stdout.trim()
  } catch {
    throw new Error(`${cwd} is not in a git repository; give the log with --log <path>`)
  }
}

/**
 * The `## Lanes` block of an `AGENTS.md`: the one of `repo` on its default branch, read with
 * `gh api repos/<repo>/contents/AGENTS.md` (the repository of a target, or of `--file --repo`); with
 * no `repo` (`--file` alone), the one at the root of the repository the command runs in (the working directory when it is not in one).
 *
 * @returns `null` when there is no `AGENTS.md`, or none with a `## Lanes` block.
 * @throws `Error` when `gh` fails for any reason but a 404.
 */
async function defaultReadLanes(repo: string | null): Promise<LaneGlobs | null> {
  if (repo !== null) return readRepoLanes(repo)
  let root = process.cwd()
  try {
    root = await repoRoot(root)
  } catch {
    // Not in a repository: look in the working directory.
  }
  try {
    return parseLanes(await readFile(join(root, 'AGENTS.md'), 'utf8'))
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null
    throw error
  }
}

const defaultDeps = {
  repoRoot: () => repoRoot(process.cwd()),
  readIssue: async (ref) => issueFromGh(await readRestIssue(ref), ref.repo),
  isClosed: async (ref) => {
    const json = await readRestIssue(ref)
    const state = field(json, 'state')
    if (typeof state !== 'string') throw new Error('gh printed no state')
    // The number may be a pull request's. A merged one is `closed` over REST and does not count: its
    // GraphQL state, read before, is `MERGED`. One closed without merging was `CLOSED` and counts.
    return state === 'closed' && !field(field(json, 'pull_request'), 'merged_at')
  },
  readText: (path) => readFile(path, 'utf8'),
  today: () => new Date().toISOString().slice(0, 10),
  currentRepo: async () => {
    const { stdout } = await exec('gh', [
      'repo',
      'view',
      '--json',
      'nameWithOwner',
      '--jq',
      '.nameWithOwner',
    ])
    return stdout.trim()
  },
} satisfies RunDeps

type Options = { ref: IssueRef } | { file: string; repo: string | null }

function parseArgs(args: string[]): Options | string {
  let file: string | null = null
  let repo: string | null = null
  const positional: string[] = []
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ''
    if (arg === '--file' || arg === '--repo') {
      const value = args[++i]
      if (value === undefined) return `${arg} needs a value`
      if (arg === '--file') file = value
      else repo = value
    } else {
      positional.push(arg)
    }
  }
  if (file !== null) {
    if (positional.length) return 'give either a target or --file, not both'
    if (repo !== null && !new RegExp(`^${OWNER_REPO}$`).test(repo))
      return `"${repo}" is not owner/repo`
    return { file, repo }
  }
  if (positional.length !== 1 || repo !== null) return 'give one target, owner/repo#n'
  const ref = parseTarget(positional[0] ?? '')
  return ref ? { ref } : `"${positional[0]}" is not owner/repo#n`
}

function usage(problem: string): RunResult {
  return { code: 2, stdout: '', stderr: `${problem ? `error: ${problem}\n` : ''}${USAGE}` }
}
