import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('../', import.meta.url))

const AGENTS = 'template/.claude/agents/'
const SKILLS = 'template/.claude/skills/'

/**
 * The lines the Herdr mod sends to a master and the comments the master posts for the mod to
 * show (ADR-0004), each with the files that state it: the master prompt, the runbook that holds
 * the rules, the mod's README and, for the lines `docs/factory.md` cites, that file.
 */
const MOD_FILES = [`${AGENTS}master.md`, 'herdr/master.md', 'herdr/mod/README.md']
const MOD_LINES: Record<string, string[]> = {
  'approved, sign off #N': [...MOD_FILES, 'docs/factory.md'],
  'answer #N:': MOD_FILES,
  'retry #N': MOD_FILES,
  'log #N |': [...MOD_FILES, 'docs/factory.md'],
  'time #N:': [...MOD_FILES, 'docs/factory.md'],
  '**Decision needed**': MOD_FILES,
  'held |': MOD_FILES,
}

/**
 * The words the factory's steps share, each with the files that state it today.
 * A step that changes in one of these files and not in the others fails here, instead
 * of reaching the reviewer. A new shared term is added to this table (planner, step 3).
 */
const STEPS: Record<string, string[]> = {
  ...MOD_LINES,
  '**Gate 2, round K (master)** · red': ['herdr/master.md', 'herdr/mod/README.md'],
  'sent back (not a round)': ['herdr/master.md', 'herdr/mod/README.md'],
  lane: [
    'docs/engineering-standard.md',
    'docs/factory.md',
    'AGENTS.md',
    `${AGENTS}master.md`,
    `${AGENTS}worker.md`,
    `${SKILLS}ship-pr/SKILL.md`,
    `${SKILLS}blind-review/SKILL.md`,
    `${SKILLS}verify-pr/SKILL.md`,
    'herdr/master.md',
  ],
  calibration: [`${AGENTS}master.md`, 'herdr/master.md', 'docs/factory.md'],
  '(calibration: full)': [
    `${AGENTS}master.md`,
    'herdr/master.md',
    'docs/factory.md',
    'packages/factory-tools/README.md',
  ],
  'lint-lane': [`${AGENTS}master.md`, 'herdr/master.md', 'docs/factory.md'],
  'lint-draft': [
    'herdr/master.md',
    `${AGENTS}master.md`,
    `${AGENTS}worker.md`,
    'packages/factory-tools/README.md',
  ],
  'revert-proof': [
    `${AGENTS}worker.md`,
    `${AGENTS}verifier.md`,
    `${SKILLS}verify-pr/SKILL.md`,
    'docs/factory.md',
    'herdr/master.md',
    'packages/factory-tools/README.md',
  ],
  'lint-log': ['herdr/master.md', 'packages/factory-tools/README.md'],
  'docs-hits': ['herdr/master.md', 'docs/factory.md', 'packages/factory-tools/README.md'],
  'verify-draft': [
    `${AGENTS}master.md`,
    `${SKILLS}ship-pr/SKILL.md`,
    `${SKILLS}verify-pr/SKILL.md`,
    'herdr/master.md',
    'docs/factory.md',
  ],
  'approved, sign off #N #M': [
    `${AGENTS}master.md`,
    `${SKILLS}ship-pr/SKILL.md`,
    'herdr/master.md',
    'docs/factory.md',
  ],
  'packet directory': ['herdr/master.md', 'herdr/mod/README.md', 'herdr/mod/factory/lib/detail.js'],
  '`## Progress`': ['herdr/master.md', 'herdr/mod/README.md'],
  'test-edit:': ['packages/factory-tools/README.md', 'packages/factory-tools/src/lint-draft.ts'],
  'previous.patch': [
    `${AGENTS}reviewer.md`,
    `${SKILLS}blind-review/SKILL.md`,
    'herdr/master.md',
    'docs/factory.md',
  ],
  'run by the master on the host': [
    `${AGENTS}planner.md`,
    `${AGENTS}master.md`,
    `${AGENTS}verifier.md`,
    `${SKILLS}verify-pr/SKILL.md`,
    'herdr/master.md',
    'docs/factory.md',
  ],
  'logs/': [
    `${AGENTS}master.md`,
    `${AGENTS}verifier.md`,
    `${AGENTS}worker.md`,
    `${SKILLS}ship-pr/SKILL.md`,
    `${SKILLS}verify-pr/SKILL.md`,
    'herdr/master.md',
    'docs/factory.md',
  ],
  'decisions.md': [
    `${AGENTS}master.md`,
    `${AGENTS}reviewer.md`,
    `${AGENTS}worker.md`,
    `${SKILLS}blind-review/SKILL.md`,
    `${SKILLS}verify-pr/SKILL.md`,
    'herdr/master.md',
    'docs/factory.md',
  ],
  'factory-log |': [
    `${AGENTS}master.md`,
    `${SKILLS}ship-pr/SKILL.md`,
    'herdr/master.md',
    'docs/factory.md',
  ],
  scribe: [`${AGENTS}master.md`, 'herdr/master.md', 'docs/factory.md', 'docs/factory-log.md'],
  'could become a check, a skill or a rule': [
    `${AGENTS}master.md`,
    `${SKILLS}ship-pr/SKILL.md`,
    'herdr/master.md',
    'docs/factory.md',
    'docs/factory-log.md',
  ],
  '--repo owner/repo': [
    `${AGENTS}master.md`,
    'docs/factory.md',
    'packages/factory-tools/README.md',
  ],
  'lane:': ['packages/factory-tools/README.md', 'docs/factory.md'],
  'time:': [
    'packages/factory-tools/README.md',
    `${AGENTS}planner.md`,
    `${SKILLS}ship-pr/SKILL.md`,
    'herdr/master.md',
    'docs/factory.md',
  ],
  'whatever K is, 0 and 1 included': [`${SKILLS}verify-pr/SKILL.md`],
  'the check command': [
    `${AGENTS}verifier.md`,
    `${AGENTS}worker.md`,
    `${SKILLS}ship-pr/SKILL.md`,
    `${SKILLS}verify-pr/SKILL.md`,
    '.github/pull_request_template.md',
    'herdr/master.md',
    'docs/factory.md',
    'template/.claude/TEAM.md',
  ],
  'factory-slot.sh': [
    `${AGENTS}master.md`,
    `${AGENTS}verifier.md`,
    `${AGENTS}worker.md`,
    'herdr/master.md',
    'docs/factory.md',
  ],
  'herdr/factory-slot.sh': [
    `${AGENTS}master.md`,
    `${AGENTS}verifier.md`,
    `${AGENTS}worker.md`,
    'herdr/master.md',
    'docs/factory.md',
  ],
  'factory-clean.sh': [`${AGENTS}master.md`, 'herdr/master.md', 'docs/factory.md'],
  'herdr agent get': ['herdr/factory-slot.sh', 'docs/factory.md'],
  'hc get': ['herdr/factory-slot.sh', 'herdr/master.md', 'docs/factory.md'],
  'hc run --bg': ['herdr/master.md', 'fixtures/factory/run-canary.sh'],
  'hc run --name': [`${AGENTS}master.md`, 'herdr/master.md', 'docs/factory.md'],
  'factory-agent.sh': ['herdr/master.md', 'docs/factory.md'],
  "the repository's stack": [
    `${AGENTS}worker.md`,
    `${AGENTS}verifier.md`,
    `${SKILLS}verify-pr/SKILL.md`,
    `${SKILLS}ship-pr/SKILL.md`,
    'template/.claude/TEAM.md',
    'docs/factory.md',
  ],
  FACTORY_TMP: ['herdr/master.md', 'docs/factory.md'],
  'podman.sock': ['herdr/master.md', 'docs/factory.md'],
  'Verified by the maintainer on the stack': [`${AGENTS}planner.md`, 'docs/factory.md'],
  'Done closes the issue': [
    'herdr/master.md',
    'docs/factory.md',
    'docs/workflows.md',
    `${SKILLS}ship-pr/SKILL.md`,
  ],
  'maintainer said to close': ['herdr/master.md', 'docs/factory.md'],
  '## Depends on': [
    'template/.github/ISSUE_TEMPLATE/task.md',
    'template/.claude/agents/planner.md',
    'docs/factory.md',
  ],
  'production or staging': [
    `${AGENTS}master.md`,
    `${AGENTS}planner.md`,
    `${AGENTS}reviewer.md`,
    `${AGENTS}verifier.md`,
    `${AGENTS}worker.md`,
    `${SKILLS}verify-pr/SKILL.md`,
    'template/.claude/TEAM.md',
  ],
  'the tests the change makes false': [`${AGENTS}planner.md`],
  'cargo-deny: true': ['.github/workflows/ci.yml', 'docs/workflows.md'],
  'owner/repo#N': [`${AGENTS}master.md`, 'herdr/master.md', 'herdr/mod/README.md'],
  'worker-<tag><N>': ['herdr/master.md', 'herdr/mod/README.md'],
  '(a baseline)': [`${AGENTS}worker.md`],
  'Lane raised:': ['docs/factory.md', 'packages/factory-tools/README.md'],
}

/** One line per listed file that does not contain its term, naming the file. */
function missingTerms(read: (path: string) => string): string[] {
  return Object.entries(STEPS).flatMap(([term, files]) =>
    files
      .filter((file) => !read(file).includes(term))
      .map((file) => `${file} does not name "${term}"`)
  )
}

const readRepo = (path: string): string => readFileSync(join(ROOT, path), 'utf8')

describe("the terms the factory's steps share", () => {
  it('every file listed for a factory step names its term', () => {
    expect(missingTerms(readRepo)).toEqual([])
  })

  it('every file that states the check command uses the same term', () => {
    const files = STEPS['the check command'] ?? []
    expect(files.length).toBeGreaterThan(0)
    // a file that spells the command another way names the npm script instead of the term
    const other = files.filter((file) => /npm (run )?check|\bnpm ci\b/.test(readRepo(file)))
    expect(other).toEqual([])
    for (const file of files) expect(readRepo(file), file).toContain('the check command')
  })

  it('the review levels say what each lane is read from', () => {
    const doc = readRepo('docs/factory.md')
    const start = doc.indexOf("## The maintainer's review levels")
    expect(start).toBeGreaterThan(0)
    const rest = doc.slice(start + 1)
    const levels = rest.slice(0, rest.indexOf('\n## ') < 0 ? undefined : rest.indexOf('\n## '))
    for (const term of ['express', 'normal', 'verify-draft', 'Decision 8']) {
      expect(levels, term).toContain(term)
    }
    // each lane's own line names what that lane is read from first
    expect(levels).toMatch(/`express`: the diff/)
    expect(levels).toMatch(/`normal`: the reviewer's report, then the diff/)
    expect(levels).toMatch(/It is not the lane calibration/)
    // ship-pr records the same order in the time line
    expect(readRepo(`${SKILLS}ship-pr/SKILL.md`)).toContain('`diff` in `express`')
  })

  it("the lines the mod sends and the comments the master posts for it are named by the master prompt, the runbook and the mod's README", () => {
    for (const files of Object.values(MOD_LINES))
      expect(files).toEqual(expect.arrayContaining(MOD_FILES))
    const terms = new Set(Object.keys(MOD_LINES))
    const missing = missingTerms(readRepo).filter((line) =>
      [...terms].some((term) => line.endsWith(`does not name "${term}"`))
    )
    expect(missing).toEqual([])
  })

  it("ship-pr replaces an open pull request's body before it pushes a later round", () => {
    const skill = readRepo(`${SKILLS}ship-pr/SKILL.md`)
    const start = skill.indexOf('\n## Push and open the pull request')
    expect(start).toBeGreaterThan(-1)
    const end = skill.indexOf('\n## ', start + 1)
    const section = skill.slice(start, end < 0 ? undefined : end)
    const step = section
      .split('\n')
      .find((line) => line.startsWith('2. A pull request that is already open'))
    expect(step).toBeDefined()
    const patch = step!.indexOf('gh api -X PATCH repos/<owner>/<repo>/pulls/<n> -F body=@<file>')
    const push = step!.indexOf('only then push')
    expect(patch).toBeGreaterThan(-1)
    expect(push).toBeGreaterThan(patch)
  })

  it('a listed file that drops the term fails and names the file', () => {
    const dropped = 'template/.claude/skills/ship-pr/SKILL.md'
    const read = (path: string): string =>
      path === dropped ? readRepo(path).replaceAll('factory-log |', 'factory log') : readRepo(path)
    const missing = missingTerms(read)
    expect(missing).toEqual([`${dropped} does not name "factory-log |"`])
  })
})
