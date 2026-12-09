import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { tempDir } from './support/temp.js'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const CHECK = readFileSync(join(ROOT, '.github/workflows/check.yml'), 'utf8')
const ACTION = readFileSync(join(ROOT, '.github/actions/lint-standard/action.yml'), 'utf8')

/** The text of the job `id` of `check.yml`, up to the next job. */
function job(id: string): string {
  const start = CHECK.indexOf(`\n  ${id}:\n`)
  expect(start, `job ${id}`).toBeGreaterThan(-1)
  return CHECK.slice(start + 1).split(/\n {2}[a-z]+:\n/)[0] ?? ''
}

/** The shell of one step of a job, by its name, without the YAML indentation. */
function stepScript(jobId: string, name: string): string {
  const step =
    job(jobId)
      .split(`- name: ${name}\n`)[1]
      ?.split(/\n {6}- name: /)[0] ?? ''
  expect(step, `step ${name}`).not.toBe('')
  return (step.split('run: |\n')[1] ?? '').replace(/^ {10}/gm, '')
}

/**
 * Runs a step script as Actions does (`bash -e`) with `env` and returns its status and output. stdin
 * is `ignore`: with a socket as stdin, a bash built with `SSH_SOURCE_BASHRC` reads the host's
 * `~/.bashrc`, and the step scripts read nothing from stdin.
 */
function run(
  script: string,
  env: Record<string, string>,
  cwd = ROOT
): { status: number | null; output: string } {
  const result = spawnSync('bash', ['-e', '-c', script], {
    cwd,
    env: { PATH: process.env.PATH ?? '', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
  })
  return { status: result.status, output: result.stdout + result.stderr }
}

/**
 * The `uses:` lines of a workflow that break the pinning rule (section 10): a remote action must be
 * pinned by commit SHA with `# vX.Y.Z`; the one local action allowed is the lint-standard action,
 * and only when the checkout step before it has `ref: ${{ inputs.tools-ref }}`.
 */
function unpinned(workflow: string): string[] {
  const problems: string[] = []
  let checkoutRef: string | undefined
  for (const step of workflow.split(/\n(?= +- name: )/)) {
    for (const line of step.split('\n').filter((l) => /^\s*(- )?uses:/.test(l))) {
      if (line.includes('uses: ./')) {
        const allowed =
          line === '        uses: ./.micelio-engineering/.github/actions/lint-standard' &&
          checkoutRef === '${{ inputs.tools-ref }}'
        if (!allowed) problems.push(line)
      } else if (!/uses: [\w.-]+\/[\w.-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/.test(line)) {
        problems.push(line)
      }
      if (line.includes('uses: actions/checkout@')) {
        checkoutRef = /\n +ref: (.*)\n/.exec(`${step}\n`)?.[1]
      }
    }
  }
  return problems
}

/** The steps that open each `typescript` job: the check of the inputs, the checkout and the install. */
const SETUP = [
  'Check the inputs',
  'Checkout',
  'Enable pnpm',
  'Setup Node.js',
  'Install dependencies',
]

/**
 * The jobs of `check.yml`, with the names of their steps: `Checks` for `rust`, the `typescript`
 * checks side by side (#479), and the two steps that run the lint-standard action where there is no
 * package.json (#163).
 */
const JOBS: Record<string, { name: string; steps: string[] }> = {
  checks: {
    name: 'Checks',
    steps: [
      'Check the inputs',
      'Checkout',
      'Install dependencies',
      'Audit dependencies',
      'Test',
      'Copy of the standard',
      'Checkout the lint-standard action',
      'Copy of the standard without npm',
    ],
  },
  types: { name: 'Types', steps: [...SETUP, 'Type check'] },
  lint: { name: 'Lint', steps: [...SETUP, 'Lint', 'Format', 'Unused exports'] },
  tests: { name: 'Tests', steps: [...SETUP, 'Test'] },
  dependencies: {
    name: 'Dependencies',
    steps: [
      ...SETUP,
      'Audit dependencies',
      'Licences',
      'Copy of the standard',
      'Checkout the lint-standard action',
      'Copy of the standard without npm',
    ],
  },
  reuse: { name: 'REUSE', steps: ['Checkout', 'Licensing metadata (REUSE)'] },
  build: {
    name: 'Build',
    steps: ['Checkout', 'Enable pnpm', 'Setup Node.js', 'Install dependencies', 'Build'],
  },
  check: { name: 'Check', steps: ['All jobs passed'] },
}

/** The `typescript` jobs that run the checks of the `Checks` job of `rust`. */
const TYPESCRIPT_JOBS = ['types', 'lint', 'tests', 'dependencies']

/** The ids of the jobs of `check.yml`, in order. */
function jobIds(): string[] {
  const jobs = CHECK.slice(CHECK.indexOf('\njobs:\n'))
  return [...jobs.matchAll(/^ {2}(\w+):$/gm)].map((m) => m[1] ?? '')
}

/** The names of the steps of a job, in order. */
function stepNames(id: string): string[] {
  return [...job(id).matchAll(/^ {6}- name: (.*)$/gm)].map((m) => m[1] ?? '')
}

/** The text of one step of a job, by its name, from its `- name:` line to the next step or job. */
function stepText(jobId: string, name: string): string {
  const step = job(jobId)
    .split(`\n      - name: ${name}\n`)[1]
    ?.split(/\n {6}- name: /)[0]
  expect(step, `${jobId}: step ${name}`).toBeDefined()
  // The comments above the next job are not part of the step.
  return `- name: ${name}\n${step ?? ''}`.trimEnd().replace(/(\n {2}#.*)+$/, '')
}

/** The ids of the jobs the `check` job needs, in the order of its `needs:` line. */
function needs(): string[] {
  const line = /\n {4}needs: \[(.*)\]\n/.exec(job('check'))?.[1]
  expect(line, 'needs of check').toBeDefined()
  return (line ?? '').split(',').map((id) => id.trim())
}

/**
 * A directory with stubs of the tools the `Install dependencies` and `Test` steps call, each of which
 * records its command line. `cargo deny` and `reuse` exit 127 until the step has installed them, as
 * on a runner that has neither. Returns the directory, the `PATH` that finds the stubs first and the
 * commands recorded so far.
 */
function installStubs(): { dir: string; env: { PATH: string }; calls: () => string[] } {
  const dir = tempDir('micelio-install-')
  const bin = join(dir, 'bin')
  mkdirSync(bin)
  const log = join(dir, 'calls')
  const stub = `#!/bin/sh
line="\${0##*/} $*"
echo "$line" >> "${log}"
case "$line" in
  'cargo install cargo-deny --locked --version 0.21.0') : > "${join(dir, 'has-deny')}" ;;
  'pipx install reuse==6.2.0') : > "${join(dir, 'has-reuse')}" ;;
  'cargo deny '*) [ -f "${join(dir, 'has-deny')}" ] || exit 127 ;;
  'reuse '*) [ -f "${join(dir, 'has-reuse')}" ] || exit 127 ;;
esac
`
  for (const tool of ['cargo', 'pipx', 'rustup', 'rustc', 'reuse', 'npm', 'pnpm']) {
    writeFileSync(join(bin, tool), stub)
    chmodSync(join(bin, tool), 0o755)
  }
  return {
    dir,
    env: { PATH: `${bin}:${process.env.PATH ?? ''}` },
    calls: () => (existsSync(log) ? readFileSync(log, 'utf8').trimEnd().split('\n') : []),
  }
}

describe('run()', () => {
  it('a step script does not read the .bashrc of HOME', () => {
    const home = tempDir('bashrc-')
    writeFileSync(join(home, '.bashrc'), 'echo BASHRC-MARKER >&2\n')
    const result = run('echo ok', { HOME: home })
    expect(result.output).not.toContain('BASHRC-MARKER')
    expect(result.output.trim()).toBe('ok')
  })
})

describe('check.yml', () => {
  it('defaults to the typescript profile and keeps the Check status name', () => {
    expect(CHECK).toMatch(/\n {6}profile:\n(?: {8}.*\n)*? {8}default: typescript\n/)
    // The jobs and their steps, by name: Checks for rust, the typescript checks side by side.
    expect(jobIds()).toEqual(Object.keys(JOBS))
    for (const [id, expected] of Object.entries(JOBS)) {
      expect(stepNames(id), id).toEqual(expected.steps)
      expect(job(id), id).toMatch(new RegExp(`\\n {4}name: ${expected.name}\\n`))
    }
    expect(job('check')).toContain(
      'needs: [checks, types, lint, tests, dependencies, reuse, build]'
    )
    // Checks runs for any profile but typescript, so an unknown one fails its first step.
    expect(job('checks')).toContain("\n    if: ${{ inputs.profile != 'typescript' }}\n")
    for (const id of ['types', 'lint', 'tests']) {
      expect(job(id), id).toContain("\n    if: ${{ inputs.profile == 'typescript' }}\n")
    }
    // The jobs of the language run for typescript, and reuse is shared: no profile condition.
    expect(job('build')).toContain("inputs.profile == 'typescript' && inputs.build")
    expect(job('reuse')).toContain('if: ${{ inputs.reuse }}')
  })

  it('Check needs every other job of check.yml and fails when one of them failed', () => {
    const others = jobIds().filter((id) => id !== 'check')
    expect(needs()).toEqual(others)
    expect(needs()).toEqual(Object.keys(JOBS).filter((id) => id !== 'check'))
    // It runs whatever the jobs it needs did, and reads the result of each.
    expect(job('check')).toContain('\n    if: always()\n')
    expect(stepText('check', 'All jobs passed')).toContain(
      "RESULTS: ${{ join(needs.*.result, ' ') }}"
    )
    const script = stepScript('check', 'All jobs passed')
    const results = (pick: (index: number) => string): string =>
      needs()
        .map((_, i) => pick(i))
        .join(' ')
    for (const [index, id] of needs().entries()) {
      for (const bad of ['failure', 'cancelled']) {
        const failed = run(script, { RESULTS: results((i) => (i === index ? bad : 'success')) })
        expect(failed.status, `${id} ${bad}`).toBe(1)
        const amongSkipped = run(script, {
          RESULTS: results((i) => (i === index ? bad : 'skipped')),
        })
        expect(amongSkipped.status, `${id} ${bad} among skipped`).toBe(1)
      }
    }
    expect(run(script, { RESULTS: results(() => 'success') }).status).toBe(0)
    expect(run(script, { RESULTS: results(() => 'skipped') }).status).toBe(0)
    // A rust run: Checks passed, the typescript jobs were skipped on purpose.
    const rust = results((i) =>
      needs()[i] === 'checks' || needs()[i] === 'reuse' ? 'success' : 'skipped'
    )
    expect(run(script, { RESULTS: rust }).status).toBe(0)
  })

  it('each typescript job checks the inputs and installs from the npm cache as Build does', () => {
    for (const id of TYPESCRIPT_JOBS) {
      expect(stepText(id, 'Check the inputs'), id).toBe(stepText('checks', 'Check the inputs'))
      for (const name of ['Checkout', 'Enable pnpm', 'Setup Node.js', 'Install dependencies']) {
        expect(stepText(id, name), `${id}: ${name}`).toBe(stepText('build', name))
      }
      expect(job(id), id).toContain('working-directory: ${{ inputs.working-directory }}')
    }
    expect(stepText('build', 'Setup Node.js')).toContain('cache: ${{ inputs.package-manager }}')
    // No job carries node_modules to another.
    expect(CHECK).not.toMatch(/upload-artifact|download-artifact|actions\/cache@/)
  })

  it('check.yml runs lint:unused only when its input unused is true, which defaults to false', () => {
    expect(CHECK).toMatch(
      /\n {6}unused:\n {8}description: typescript only; run lint:unused \(unused exports\)\n {8}type: boolean\n {8}default: false\n/
    )
    const text = stepText('lint', 'Unused exports')
    expect(text).toContain('\n        if: ${{ inputs.unused }}\n')
    expect(text).toContain('run: $PM run lint:unused')
    // The step reads no input into the shell line: PM comes from the workflow env.
    expect(text.split('\n').filter((l) => l.includes('run:') && l.includes('${{'))).toEqual([])
    expect(stepNames('lint').slice(-2)).toEqual(['Format', 'Unused exports'])
  })

  it('each check of the typescript profile runs in its job on the inputs that decided it before', () => {
    const steps: [string, string, string | undefined, string][] = [
      ['types', 'Type check', undefined, '$PM run typecheck'],
      ['lint', 'Lint', undefined, '$PM run lint'],
      ['lint', 'Format', '${{ inputs.format }}', '$PM run format:check'],
      ['lint', 'Unused exports', '${{ inputs.unused }}', '$PM run lint:unused'],
      ['tests', 'Test', undefined, '$PM run "$TEST_SCRIPT"'],
      [
        'dependencies',
        'Audit dependencies',
        '${{ inputs.audit }}',
        '$PM audit --audit-level=critical',
      ],
      ['dependencies', 'Licences', '${{ inputs.licenses }}', '$PM run lint:licenses'],
      ['dependencies', 'Copy of the standard', '${{ inputs.standard }}', '$PM run lint:standard'],
    ]
    for (const [id, name, condition, command] of steps) {
      const text = stepText(id, name)
      expect(text, `${id}: ${name}`).toContain(command)
      if (condition === undefined) expect(text, `${id}: ${name}`).not.toMatch(/\n {8}if: /)
      else expect(text, `${id}: ${name}`).toContain(`\n        if: ${condition}\n`)
    }
    expect(stepText('tests', 'Test')).toContain('TEST_SCRIPT: ${{ inputs.test-script }}')
    // Dependencies is skipped only when none of its three checks would run.
    expect(job('dependencies')).toContain(
      "\n    if: ${{ inputs.profile == 'typescript' && (inputs.audit || inputs.licenses || inputs.standard) }}\n"
    )
    // The copy of the standard is the same three steps in Checks and in Dependencies.
    for (const name of [
      'Copy of the standard',
      'Checkout the lint-standard action',
      'Copy of the standard without npm',
    ]) {
      expect(stepText('dependencies', name), name).toBe(stepText('checks', name))
    }
  })

  it('rejects a profile it does not know', () => {
    const script = stepScript('checks', 'Check the inputs')
    const env = { PM: 'npm', STANDARD: 'false' }
    for (const profile of ['typescript', 'rust']) {
      expect(run(script, { ...env, PROFILE: profile }).status).toBe(0)
    }
    for (const profile of ['go', '', 'Rust', "rust'; echo hacked"]) {
      const { status, output } = run(script, { ...env, PROFILE: profile })
      expect(status, profile).toBe(1)
      expect(output).toContain('profile must be typescript or rust')
      expect(output).not.toMatch(/^hacked$/m)
    }
    // typescript keeps its package-manager check.
    expect(run(script, { ...env, PROFILE: 'typescript', PM: 'yarn' }).status).toBe(1)
  })

  it('every action in check.yml is pinned by a commit SHA', () => {
    expect(CHECK.split('\n').filter((line) => /^\s*(- )?uses:/.test(line)).length).toBeGreaterThan(
      0
    )
    expect(unpinned(CHECK)).toEqual([])
    // The local action counts only after a checkout at tools-ref, and it is the only one allowed.
    const toolsCheckout =
      /(repository: bogd3v\/micelio-engineering\n {10})ref: \$\{\{ inputs\.tools-ref \}\}/
    expect(CHECK).toMatch(toolsCheckout)
    for (const ref of ['main', '${{ github.sha }}', '${{ inputs.lint-standard-version }}']) {
      expect(unpinned(CHECK.replace(toolsCheckout, `$1ref: ${ref}`)), ref).toEqual([
        '        uses: ./.micelio-engineering/.github/actions/lint-standard',
      ])
    }
    const local = '        uses: ./.micelio-engineering/.github/actions/lint-standard'
    const other = '        uses: ./.github/actions/other'
    expect(unpinned(CHECK.replace(local, `${other}\n${local}`))).toEqual([other])
  })

  it('a step before the checkout does not run in working-directory', () => {
    // The directory does not exist before the checkout, so such a step runs at the root.
    for (const id of jobIds()) {
      if (!job(id).includes('working-directory: ${{ inputs.working-directory }}')) continue
      const steps = job(id)
        .split(/\n {6}- name: /)
        .slice(1)
      for (const step of steps) {
        if (step.startsWith('Checkout\n')) break
        if (!/\n {8}run: /.test(step)) continue
        expect(step, `${id}: ${step.split('\n')[0]}`).toMatch(/\n {8}working-directory: \.\n/)
      }
    }
  })

  it('the rust profile accepts standard: true', () => {
    // A project without package.json runs the lint-standard action instead.
    const script = stepScript('checks', 'Check the inputs')
    const env = { PM: 'npm', PROFILE: 'rust' }
    for (const standard of ['true', 'false']) {
      const { status, output } = run(script, { ...env, STANDARD: standard })
      expect(status, standard).toBe(0)
      expect(output).not.toContain('#163')
    }
  })

  it('check.yml uses the action only when the project has no package.json', () => {
    const script = stepScript('checks', 'Copy of the standard')
    const sha = 'a'.repeat(40)
    const env = { PM: 'echo', LINT_STANDARD_VERSION: '0.2.7', TOOLS_REF: sha }

    // With a package.json: its lint:standard, and no output, so the action's steps are skipped.
    const npm = tempDir('micelio-standard-')
    writeFileSync(join(npm, 'package.json'), '{}\n')
    writeFileSync(join(npm, 'out'), '')
    const withPackage = run(script, { ...env, GITHUB_OUTPUT: join(npm, 'out') }, npm)
    expect(withPackage.status).toBe(0)
    expect(withPackage.output.trim()).toBe('run lint:standard')
    expect(readFileSync(join(npm, 'out'), 'utf8')).toBe('')

    // Without one: the output that runs the action, and no npm.
    const bare = tempDir('micelio-standard-')
    const out = join(tempDir('micelio-standard-out-'), 'out')
    writeFileSync(out, '')
    const withoutPackage = run(script, { ...env, GITHUB_OUTPUT: out }, bare)
    expect(withoutPackage.status).toBe(0)
    expect(withoutPackage.output).not.toContain('run lint:standard')
    expect(readFileSync(out, 'utf8')).toBe('action=true\n')

    // The two steps of the action run on that output alone, and the action gets the version and
    // the directory of the project.
    for (const name of ['Checkout the lint-standard action', 'Copy of the standard without npm']) {
      const step =
        job('checks')
          .split(`- name: ${name}\n`)[1]
          ?.split(/\n {6}- name: /)[0] ?? ''
      expect(step, name).toMatch(
        /^ {8}if: \$\{\{ steps\.standard\.outputs\.action == 'true' \}\}\n/
      )
    }
    expect(job('checks')).toMatch(
      /uses: \.\/\.micelio-engineering\/\.github\/actions\/lint-standard\n {8}with:\n {10}version: \$\{\{ inputs\.lint-standard-version \}\}\n {10}directory: \$\{\{ inputs\.working-directory \}\}\n/
    )
  })

  it('check.yml refuses a tools-ref that is not a commit SHA or an empty lint-standard-version', () => {
    const script = stepScript('checks', 'Copy of the standard')
    const sha = 'a'.repeat(40)
    const env = { PM: 'echo', LINT_STANDARD_VERSION: '0.2.7', TOOLS_REF: sha }
    const bare = tempDir('micelio-standard-')
    const out = join(tempDir('micelio-standard-out-'), 'out')
    for (const [name, value, says] of [
      ['LINT_STANDARD_VERSION', '', 'set lint-standard-version'],
      ['TOOLS_REF', '', 'set tools-ref'],
      ['TOOLS_REF', 'main', 'set tools-ref'],
      ['TOOLS_REF', sha.slice(1), 'set tools-ref'],
      ['TOOLS_REF', 'A'.repeat(40), 'set tools-ref'],
      ['TOOLS_REF', `${sha}; echo hacked`, 'set tools-ref'],
    ] as const) {
      writeFileSync(out, '')
      const result = run(script, { ...env, [name]: value, GITHUB_OUTPUT: out }, bare)
      expect(result.status, `${name}=${value}`).toBe(1)
      expect(result.output).toContain(says)
      expect(result.output).not.toMatch(/^hacked$/m)
      // No output, so the checkout and the action never run.
      expect(readFileSync(out, 'utf8')).toBe('')
    }
    writeFileSync(out, '')
    expect(run(script, { ...env, GITHUB_OUTPUT: out }, bare).status).toBe(0)
    expect(readFileSync(out, 'utf8')).toBe('action=true\n')
  })

  it('the rust profile runs the check line of AGENTS.md, or the input when it is set', () => {
    const script = stepScript('checks', 'Test')
    const rust = { PROFILE: 'rust' }
    const dir = tempDir('micelio-check-')
    const agents = [
      '# AGENTS.md',
      '',
      '```bash',
      'check: echo from-agents   # a comment',
      '```',
      '',
      '## Commands',
      '',
      '```bash',
      'install: echo no',
      'check: echo from-commands && echo second',
      '```',
      '',
      '```bash',
      'check: echo from-later-block',
      '```',
      '',
    ].join('\n')
    writeFileSync(join(dir, 'AGENTS.md'), agents)
    const fromFile = run(script, { ...rust, CHECK_COMMAND: '' }, dir)
    expect(fromFile.status).toBe(0)
    expect(fromFile.output).toContain('second')
    expect(fromFile.output).not.toContain('from-agents')
    expect(fromFile.output).not.toContain('from-later-block')

    const override = run(script, { ...rust, CHECK_COMMAND: 'echo overridden' }, dir)
    expect(override.status).toBe(0)
    expect(override.output).toContain('overridden')

    const failing = run(script, { ...rust, CHECK_COMMAND: 'echo one && false && echo two' }, dir)
    expect(failing.status).not.toBe(0)
    expect(failing.output).not.toMatch(/^two$/m)

    writeFileSync(join(dir, 'AGENTS.md'), '# AGENTS.md\n')
    const missing = run(script, { ...rust, CHECK_COMMAND: '' }, dir)
    expect(missing.status).toBe(1)
    expect(missing.output).toContain('no check command')
  })

  it('the typescript profile still runs the test script', () => {
    const script = stepScript('tests', 'Test')
    const { status, output } = run(script, {
      PROFILE: 'typescript',
      PM: 'echo',
      TEST_SCRIPT: 'test:coverage',
      CHECK_COMMAND: 'echo wrong',
    })
    expect(status).toBe(0)
    expect(output.trim()).toBe('run test:coverage')
  })

  it('the rust fixture names the check command ci.yml runs', () => {
    const agents = readFileSync(join(ROOT, 'fixtures/rust-basic/AGENTS.md'), 'utf8')
    expect(agents).toMatch(/^check: cargo fmt --check && .*cargo test$/m)
    const ci = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8')
    expect(ci).toMatch(/profile: rust\n\s+working-directory: fixtures\/rust-basic/)
  })

  it('the rust profile installs cargo-deny 0.21.0 and reuse 6.2.0 before the check command runs', () => {
    const { dir, env, calls } = installStubs()
    writeFileSync(join(dir, 'rust-toolchain.toml'), '[toolchain]\nchannel = "1.99.1"\n')
    writeFileSync(
      join(dir, 'AGENTS.md'),
      readFileSync(join(ROOT, 'fixtures/rust-basic/AGENTS.md'), 'utf8')
    )
    const steps = stepNames('checks')
    expect(steps.indexOf('Install dependencies')).toBeLessThan(steps.indexOf('Test'))

    const rust = { ...env, PROFILE: 'rust', PM: 'npm' }
    const install = run(stepScript('checks', 'Install dependencies'), rust, dir)
    expect(install.status, install.output).toBe(0)
    expect(calls()).toEqual([
      'rustup toolchain install --profile minimal',
      'rustc --version',
      'cargo install cargo-deny --locked --version 0.21.0',
      'pipx install reuse==6.2.0',
    ])

    // The fixture's own check line finds both tools, which exist only once they are installed.
    const check = run(stepScript('checks', 'Test'), { ...rust, CHECK_COMMAND: '' }, dir)
    expect(check.status, check.output).toBe(0)
    expect(calls().slice(4)).toEqual([
      'cargo fmt --check',
      'cargo deny --version',
      'reuse --version',
      'cargo clippy --all-targets -- -D warnings',
      'cargo test',
    ])
  })

  it('the typescript profile installs neither cargo-deny nor reuse', () => {
    for (const [pm, expected] of [
      ['npm', 'npm ci'],
      ['pnpm', 'pnpm install --frozen-lockfile'],
    ] as const) {
      const { dir, env, calls } = installStubs()
      // The file of a rust project changes nothing: the profile alone picks the branch.
      writeFileSync(join(dir, 'rust-toolchain.toml'), '[toolchain]\nchannel = "1.99.1"\n')
      const script = stepScript('tests', 'Install dependencies')
      const result = run(script, { ...env, PROFILE: 'typescript', PM: pm }, dir)
      expect(result.status, result.output).toBe(0)
      expect(calls()).toEqual([expected])
    }
  })
})

/** The shell of one step of the lint-standard action, by its name, without the YAML indentation. */
function actionScript(name: string): string {
  const step = ACTION.split(`    - name: ${name}\n`)[1]?.split(/\n {4}- name: /)[0] ?? ''
  expect(step, `step ${name}`).not.toBe('')
  return (step.split('run: |\n')[1] ?? '').replace(/^ {8}/gm, '')
}

/**
 * Runs the tool's step of the action in a temporary directory, with an `npx` on the PATH that prints
 * its arguments and the line in `line`, then exits `exit`. Returns the run, what the step wrote to
 * `GITHUB_OUTPUT`, its `RUNNER_TEMP` and the repository directory it checks.
 */
function runAction(
  env: Record<string, string>,
  stub: { line: string; exit: number } = { line: 'Standard 1.8 matches.', exit: 0 }
): { status: number | null; output: string; outputs: string; temp: string; repo: string } {
  const dir = tempDir('micelio-action-')
  const bin = join(dir, 'bin')
  const temp = join(dir, 'temp')
  const repo = join(dir, 'repo')
  for (const path of [bin, temp, repo]) mkdirSync(path)
  writeFileSync(
    join(bin, 'npx'),
    `#!/bin/sh\necho "npx $* in $PWD"\necho ${JSON.stringify(stub.line)} >&2\nexit ${String(stub.exit)}\n`
  )
  chmodSync(join(bin, 'npx'), 0o755)
  writeFileSync(join(dir, 'out'), '')
  const result = run(
    actionScript('Run micelio-lint-standard'),
    {
      PATH: `${bin}:${process.env.PATH ?? ''}`,
      RUNNER_TEMP: temp,
      GITHUB_OUTPUT: join(dir, 'out'),
      DIRECTORY: repo,
      ...env,
    },
    dir
  )
  return { ...result, outputs: readFileSync(join(dir, 'out'), 'utf8'), temp, repo }
}

describe('lint-standard action', () => {
  it('the lint-standard action pins every action it uses by commit SHA', () => {
    const uses = ACTION.split('\n').filter((line) => /^\s*(- )?uses:/.test(line))
    expect(uses.length).toBeGreaterThan(0)
    for (const line of uses) {
      expect(line).toMatch(/uses: [\w.-]+\/[\w.-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/)
    }
    // No input reaches a shell: every run reads them from env.
    for (const script of ACTION.split('run: |\n').slice(1)) {
      expect(script.split(/\n {4}- name: /)[0]).not.toContain('${{')
    }
  })

  it('the lint-standard action has no default version of the package', () => {
    const inputs = ACTION.slice(ACTION.indexOf('\ninputs:\n'), ACTION.indexOf('\noutputs:\n'))
    const version = inputs.split('\n  version:\n')[1]?.split(/\n {2}\w/)[0] ?? ''
    expect(version).toContain('required: true')
    expect(version).not.toContain('default:')
    expect(inputs).toMatch(/\n {2}directory:\n(?: {4}.*\n)*? {4}default: \.\n/)

    // A missing version, a range or a tag fails before npx runs.
    for (const value of ['', 'latest', '^0.2.7', '0.2', '0.2.x', "0.2.7'; echo hacked"]) {
      const { status, output, outputs } = runAction({ VERSION: value })
      expect(status, value).toBe(1)
      expect(output).toContain('exact version of @micelio/eslint-config')
      expect(output).not.toContain('npx ')
      expect(output).not.toMatch(/^hacked$/m)
      expect(outputs).toBe('')
    }
  })

  it('the lint-standard action runs the tool from RUNNER_TEMP with the directory as its argument', () => {
    const { status, output, outputs, temp, repo } = runAction({ VERSION: '0.2.7' })
    expect(status).toBe(0)
    expect(output).toContain(
      `npx --yes --package @micelio/eslint-config@0.2.7 micelio-lint-standard ${repo} in ${temp}\n`
    )
    // A relative directory reaches the tool as an absolute path, since npx runs elsewhere.
    const relative = runAction({ VERSION: '0.2.7', DIRECTORY: 'repo' })
    expect(relative.status).toBe(0)
    expect(relative.output).toContain(
      `micelio-lint-standard ${relative.repo} in ${relative.temp}\n`
    )
    expect(output).toMatch(
      new RegExp(
        `^npx --yes --package @micelio/eslint-config@0\\.2\\.7 micelio-lint-standard .*/repo in ${temp}$`,
        'm'
      )
    )
    expect(output).toContain('Standard 1.8 matches.')
    expect(outputs).toMatch(
      /^message<<(EOF_[0-9a-f]{16})\nStandard 1\.8 matches\.\n\1\nstatus=0\n$/
    )
  })

  it('the lint-standard action fails when the tool does and prints its line', () => {
    const line = 'error: docs/engineering-standard.md does not match standard 1.8'
    const tool = runAction({ VERSION: '0.2.7' }, { line, exit: 1 })
    // The tool's step records the line and the status, so the output is set on a failure.
    expect(tool.status).toBe(0)
    expect(tool.output).toContain(line)
    expect(tool.outputs).toContain(`\n${line}\n`)
    expect(tool.outputs).toMatch(/\nstatus=1\n$/)

    // The next step runs on that status and fails with the line.
    expect(ACTION).toContain(
      "- name: Fail on the tool's error\n      if: ${{ steps.lint.outputs.status != '0' }}\n"
    )
    const fail = run(actionScript("Fail on the tool's error"), { MESSAGE: line, STATUS: '1' })
    expect(fail.status).toBe(1)
    expect(fail.output).toContain(line)

    const missing = runAction({ VERSION: '0.2.7', DIRECTORY: '/nonexistent/micelio' })
    expect(missing.status).toBe(1)
    expect(missing.output).toContain("directory '/nonexistent/micelio' not found")
  })

  it('the no-npm fixture pins 1.8, holds the standard and no package.json', () => {
    const fixture = join(ROOT, 'fixtures/no-npm')
    expect(readFileSync(join(fixture, 'AGENTS.md'), 'utf8')).toContain('`standard: 1.8`')
    expect(readFileSync(join(fixture, 'docs/engineering-standard.md'), 'utf8')).toMatch(
      /^Version 1\.8 /m
    )
    expect(existsSync(join(fixture, 'package.json'))).toBe(false)
    const ci = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8')
    expect(ci).toContain(
      'uses: ./.github/actions/lint-standard\n        with:\n          version: 0.2.7\n          directory: fixtures/no-npm\n'
    )
  })
})

const VERIFY = readFileSync(join(ROOT, '.github/workflows/verify-draft.yml'), 'utf8')

/** The steps of the one job of `verify-draft.yml`, each with its text, by name. */
function verifySteps(): Record<string, string> {
  const steps: Record<string, string> = {}
  for (const step of VERIFY.split(/\n(?= {6}- name: )/).slice(1)) {
    const name = /^ {6}- name: (.*)$/m.exec(step)?.[1]
    if (name !== undefined) steps[name] = step
  }
  return steps
}

/** The shell of a step of `verify-draft.yml`, without the YAML indentation. */
function verifyScript(name: string): string {
  const step = verifySteps()[name] ?? ''
  expect(step, `step ${name}`).not.toBe('')
  return (step.split('run: |\n')[1] ?? '').replace(/^ {10}/gm, '')
}

/** The release archive of cargo-deny that `Install cargo-deny` downloads, without `.tar.gz`. */
const CARGO_DENY_ARCHIVE =
  /\/releases\/download\/([^/\s]+)\/(cargo-deny-\1-x86_64-unknown-linux-musl)\.tar\.gz$/m

/**
 * Runs `script` (the shell of `Install cargo-deny` unless given) as Actions does, with a stub `curl`
 * that records its arguments in `calls` and writes the file `served` to its `-o` path, and returns
 * the exit status, the output, the calls, what the script added to `$GITHUB_PATH`, its `RUNNER_TEMP`
 * and whether it left a `cargo-deny` in its directory of binaries.
 */
function installCargoDeny(
  served: string,
  script = verifyScript('Install cargo-deny')
): {
  status: number | null
  output: string
  calls: string
  githubPath: string
  temp: string
  installed: boolean
} {
  const dir = tempDir('micelio-verify-')
  const bin = join(dir, 'bin')
  const temp = join(dir, 'temp')
  mkdirSync(bin)
  mkdirSync(temp)
  const calls = join(dir, 'calls')
  writeFileSync(
    join(bin, 'curl'),
    `#!/bin/sh\necho "curl $*" >> "${calls}"\nwhile [ $# -gt 0 ]; do\n  if [ "$1" = -o ]; then cp "${served}" "$2"; fi\n  shift\ndone\n`
  )
  chmodSync(join(bin, 'curl'), 0o755)
  const githubPath = join(dir, 'github-path')
  const result = run(
    script,
    { PATH: `${bin}:${process.env.PATH ?? ''}`, RUNNER_TEMP: temp, GITHUB_PATH: githubPath },
    dir
  )
  const read = (path: string): string => (existsSync(path) ? readFileSync(path, 'utf8') : '')
  return {
    ...result,
    calls: read(calls),
    githubPath: read(githubPath),
    temp,
    installed: existsSync(join(temp, 'cargo-deny-bin', 'cargo-deny')),
  }
}

/**
 * A `.tar.gz` laid out as cargo-deny's release archive `name`, whose `cargo-deny` prints
 * `cargo-deny <version>`, and its SHA-256.
 */
function fakeCargoDenyArchive(name: string, version: string): { path: string; sha256: string } {
  const dir = tempDir('micelio-verify-')
  mkdirSync(join(dir, name))
  writeFileSync(join(dir, name, 'cargo-deny'), `#!/bin/sh\necho "cargo-deny ${version}"\n`)
  chmodSync(join(dir, name, 'cargo-deny'), 0o755)
  const path = join(dir, `${name}.tar.gz`)
  const tar = spawnSync('tar', ['-czf', path, '-C', dir, name], { encoding: 'utf8' })
  expect(tar.status, tar.stderr).toBe(0)
  return { path, sha256: createHash('sha256').update(readFileSync(path)).digest('hex') }
}

describe('verify-draft.yml', () => {
  it('verify-draft.yml runs on pull_request only, with read-only permissions and no secrets', () => {
    expect(VERIFY).toMatch(/^on:\n {2}workflow_call:\n/m)
    expect(VERIFY).not.toMatch(/pull_request_target/)
    expect(VERIFY).toMatch(/^ {4}if: github\.event_name == 'pull_request'$/m)
    expect(VERIFY).toMatch(/^permissions: \{\}$/m)
    expect(VERIFY).toMatch(
      /^ {4}permissions:\n {6}contents: read\n {6}pull-requests: read\n {4}steps:/m
    )
    expect(VERIFY.match(/^ {2,6}[a-z-]+: (read|write|none)$/gm)).toEqual([
      '      contents: read',
      '      pull-requests: read',
    ])
    expect(VERIFY).not.toMatch(/\$\{\{\s*secrets\./)
    expect(VERIFY).not.toMatch(/^ {4}secrets:/m)
    expect(VERIFY).not.toMatch(/github\.token|GITHUB_TOKEN|GH_TOKEN/)
    expect(VERIFY).toMatch(/^ {6}tools-ref:\n(?: {8}.*\n)*? {8}required: false$/m)
    expect(VERIFY).toMatch(
      /^ {6}tools-repository:\n(?: {8}.*\n)*? {8}default: bogd3v\/micelio-engineering$/m
    )
    const ci = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8')
    expect(ci).toContain(
      "  verify-draft:\n    if: ${{ github.event_name == 'pull_request' }}\n    permissions:\n      contents: read\n      pull-requests: read\n    uses: ./.github/workflows/verify-draft.yml\n    with:\n      reuse: true\n"
    )
  })

  it("verify-draft.yml never puts the pull request's description in a run script", () => {
    // the description is read in one place: the env of the step that writes it to a file
    const reads = VERIFY.split('\n').filter((line) => /pull_request\.body/.test(line))
    expect(reads).toEqual(['          PR_BODY: ${{ github.event.pull_request.body }}'])
    // no `run:` script holds an expression, and none reads the description but through its variable
    for (const [name, step] of Object.entries(verifySteps())) {
      const script = step.includes('run: ') ? step.slice(step.indexOf('run: ')) : ''
      expect(script, `step ${name}`).not.toMatch(/\$\{\{/)
    }
    expect(verifyScript('Verify the draft')).toContain(
      'printf \'%s\' "$PR_BODY" > "$RUNNER_TEMP/draft.md"'
    )
    expect(verifyScript('Verify the draft')).toContain('--draft "$RUNNER_TEMP/draft.md"')
    // the file is what a shell sees: a body that is shell code is not run
    const dir = tempDir('micelio-verify-')
    const body = '$(touch pwned); `touch pwned2`\n```\nx'
    const bin = join(dir, 'bin')
    mkdirSync(bin)
    writeFileSync(join(bin, 'node'), '#!/bin/sh\nexit 0\n')
    chmodSync(join(bin, 'node'), 0o755)
    const result = run(
      verifyScript('Verify the draft'),
      { PATH: `${bin}:${process.env.PATH ?? ''}`, RUNNER_TEMP: dir, PR_BODY: body },
      dir
    )
    expect(result.status).toBe(0)
    expect(readFileSync(join(dir, 'draft.md'), 'utf8')).toBe(body)
    expect(existsSync(join(dir, 'pwned'))).toBe(false)
    expect(existsSync(join(dir, 'pwned2'))).toBe(false)
  })

  it('verify-draft.yml checks out the head of the pull request, not its merge with the base', () => {
    const step = verifySteps()['Checkout the pull request'] ?? ''
    expect(step).toMatch(/^ {10}ref: \$\{\{ github\.event\.pull_request\.head\.sha \}\}$/m)
    expect(step).toMatch(/^ {10}fetch-depth: 0$/m)
  })

  it('verify-draft.yml diffs the head against its merge base with the base branch', () => {
    const dir = tempDir('micelio-verify-mb-')
    const bin = join(dir, 'bin')
    mkdirSync(bin)
    writeFileSync(join(bin, 'node'), '#!/bin/sh\necho "node $*"\nexit 0\n')
    chmodSync(join(bin, 'node'), 0o755)
    const lane = (git: string): { status: number | null; output: string; outputs: string } => {
      writeFileSync(join(bin, 'git'), git)
      chmodSync(join(bin, 'git'), 0o755)
      writeFileSync(join(dir, 'out'), '')
      const result = run(
        verifyScript('Check the lane'),
        {
          PATH: `${bin}:${process.env.PATH ?? ''}`,
          GITHUB_OUTPUT: join(dir, 'out'),
          BASE_SHA: 'movedbase789',
          RUNNER_TEMP: dir,
        },
        dir
      )
      return { ...result, outputs: readFileSync(join(dir, 'out'), 'utf8') }
    }
    const ok = lane('#!/bin/sh\necho "git $*" >&2\necho mergebase456\n')
    expect(ok.status).toBe(0)
    expect(ok.output).toContain('git merge-base HEAD movedbase789')
    expect(ok.output).toContain('lint-lane --diff mergebase456 --lane normal')
    expect(ok.output).not.toContain('--diff movedbase789')
    expect(ok.outputs).toBe('normal=true\n')
    const broken = lane('#!/bin/sh\nexit 1\n')
    expect(broken.status).not.toBe(0)
    expect(broken.output).not.toContain('lint-lane')
    expect(broken.outputs).toBe('')
  })

  it('verify-draft.yml skips and passes when the diff does not fit the normal lane', () => {
    const dir = tempDir('micelio-verify-')
    const bin = join(dir, 'bin')
    mkdirSync(bin)
    // `git merge-base HEAD <base>` prints the merge base the lane is diffed against
    writeFileSync(join(bin, 'git'), '#!/bin/sh\necho "mergebase456"\n')
    chmodSync(join(bin, 'git'), 0o755)
    const lane = (exit: number): { status: number | null; output: string; outputs: string } => {
      writeFileSync(join(bin, 'node'), `#!/bin/sh\necho "node $*"\nexit ${String(exit)}\n`)
      chmodSync(join(bin, 'node'), 0o755)
      writeFileSync(join(dir, 'out'), '')
      const result = run(
        verifyScript('Check the lane'),
        {
          PATH: `${bin}:${process.env.PATH ?? ''}`,
          GITHUB_OUTPUT: join(dir, 'out'),
          BASE_SHA: 'abc123',
          RUNNER_TEMP: dir,
        },
        dir
      )
      return { ...result, outputs: readFileSync(join(dir, 'out'), 'utf8') }
    }
    const full = lane(1)
    expect(full.status).toBe(0)
    expect(full.output).toContain('lint-lane --diff mergebase456 --lane normal')
    expect(full.output).toContain('full lane: gate 4 is the verifier')
    expect(full.outputs).toBe('normal=false\n')
    const normal = lane(0)
    expect(normal.status).toBe(0)
    expect(normal.output).not.toContain('full lane')
    expect(normal.outputs).toBe('normal=true\n')
    const broken = lane(2)
    expect(broken.status).toBe(1)
    expect(broken.output).toContain('lint-lane failed (exit 2)')
    expect(broken.outputs).toBe('')
    // every step after the lane's runs only on `normal`
    const steps = Object.entries(verifySteps())
    const at = steps.findIndex(([name]) => name === 'Check the lane')
    expect(steps.slice(at + 1).map(([name]) => name)).toEqual([
      'Set up Node',
      'Install dependencies',
      'Install cargo-deny',
      'Verify the draft',
    ])
    for (const [name, step] of steps.slice(at + 1)) {
      expect(step, name).toMatch(
        /^ {8}if: \$\{\{ (inputs\.cargo-deny && )?steps\.lane\.outputs\.normal == 'true' \}\}$/m
      )
    }
    expect(verifyScript('Verify the draft')).toContain('verify-draft --draft')
    expect(verifyScript('Verify the draft')).not.toContain('--logs')
  })

  it('verify-draft.yml moves the built tools out of the workspace before the lane and the draft are checked', () => {
    const names = Object.keys(verifySteps())
    const move = names.indexOf('Move the tools out of the workspace')
    expect(move).toBeGreaterThan(names.indexOf('Build the tools'))
    expect(move).toBeLessThan(names.indexOf('Check the lane'))
    expect(VERIFY).not.toContain('.git/info/exclude')
    // the tools are run from RUNNER_TEMP, never from the workspace that the draft's commands read
    for (const name of ['Check the lane', 'Verify the draft']) {
      expect(verifyScript(name)).toContain(
        'node "$RUNNER_TEMP/tools/packages/factory-tools/dist/cli.js"'
      )
      expect(verifyScript(name)).not.toContain('.micelio-tools')
    }
    const dir = tempDir('micelio-verify-')
    const workspace = join(dir, 'ws')
    const temp = join(dir, 'temp')
    mkdirSync(join(workspace, '.micelio-tools'), { recursive: true })
    mkdirSync(temp)
    writeFileSync(join(workspace, '.micelio-tools', 'marker'), 'built')
    const result = run(
      verifyScript('Move the tools out of the workspace'),
      { RUNNER_TEMP: temp },
      workspace
    )
    expect(result.status).toBe(0)
    expect(existsSync(join(workspace, '.micelio-tools'))).toBe(false)
    expect(readFileSync(join(temp, 'tools', 'marker'), 'utf8')).toBe('built')
  })

  it('verify-draft.yml installs reuse 6.2.0 only when its input reuse is true and the lane is normal', () => {
    expect(VERIFY).toMatch(
      /^ {6}reuse:\n {8}description: Install reuse 6\.2\.0 for the draft's commands\n {8}type: boolean\n {8}default: false$/m
    )
    const step = verifySteps()['Install dependencies'] ?? ''
    expect(step).toContain("if: ${{ steps.lane.outputs.normal == 'true' }}")
    expect(step).toContain('INSTALL_REUSE: ${{ inputs.reuse }}')
    // the install runs after the repository's own install: line and before the draft is verified
    const names = Object.keys(verifySteps())
    expect(names.indexOf('Install dependencies')).toBeLessThan(names.indexOf('Verify the draft'))
    const script = verifyScript('Install dependencies')
    expect(script).not.toMatch(/\$\{\{/)
    expect(script.match(/pipx install .*/g)).toEqual(['pipx install reuse==6.2.0'])
    const install = (reuse: string | undefined): { status: number | null; log: string } => {
      const dir = tempDir('micelio-verify-')
      const bin = join(dir, 'bin')
      mkdirSync(bin)
      writeFileSync(join(bin, 'pipx'), `#!/bin/sh\necho "pipx $*" >> "${join(dir, 'calls')}"\n`)
      chmodSync(join(bin, 'pipx'), 0o755)
      writeFileSync(join(dir, 'AGENTS.md'), '## Commands\n\n```bash\ninstall: true\n```\n')
      const env: Record<string, string> = { PATH: `${bin}:${process.env.PATH ?? ''}` }
      if (reuse !== undefined) env['INSTALL_REUSE'] = reuse
      const result = run(script, env, dir)
      const calls = join(dir, 'calls')
      return { status: result.status, log: existsSync(calls) ? readFileSync(calls, 'utf8') : '' }
    }
    expect(install('true')).toEqual({ status: 0, log: 'pipx install reuse==6.2.0\n' })
    expect(install('false')).toEqual({ status: 0, log: '' })
    expect(install('')).toEqual({ status: 0, log: '' })
    expect(install(undefined)).toEqual({ status: 0, log: '' })
  })

  it('ci.yml calls verify-draft.yml with reuse: true', () => {
    const ci = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8')
    expect(ci).toContain(
      '    uses: ./.github/workflows/verify-draft.yml\n    with:\n      reuse: true\n'
    )
  })

  it('verify-draft.yml installs cargo-deny only when its input cargo-deny is true and the lane is normal', () => {
    expect(VERIFY).toMatch(
      /^ {6}cargo-deny:\n {8}description: Install cargo-deny 0\.21\.0 for the draft's commands\n {8}type: boolean\n {8}default: false$/m
    )
    const names = Object.keys(verifySteps())
    const at = names.indexOf('Install dependencies')
    expect(names.slice(at, at + 3)).toEqual([
      'Install dependencies',
      'Install cargo-deny',
      'Verify the draft',
    ])
    // the input reaches the step's condition and no other line, so never a `run:` script
    expect(VERIFY.match(/^.*inputs\.cargo-deny.*$/gm)).toEqual([
      "        if: ${{ inputs.cargo-deny && steps.lane.outputs.normal == 'true' }}",
    ])
    const script = verifyScript('Install cargo-deny')
    expect(script).not.toMatch(/\$\{\{/)
    // the step's one download, the release archive, served here as an empty file
    const served = join(tempDir('micelio-verify-'), 'served')
    writeFileSync(served, '')
    const result = installCargoDeny(served, script)
    const name = 'cargo-deny-0.21.0-x86_64-unknown-linux-musl.tar.gz'
    expect(result.calls).toBe(
      `curl -fsSL --retry 3 -o ${join(result.temp, name)} https://github.com/EmbarkStudios/cargo-deny/releases/download/0.21.0/${name}\n`
    )
  })

  it('verify-draft.yml installs the cargo-deny release binary only after its sha256 matches', () => {
    // the checksum is written in the step once, never fetched
    const script = verifyScript('Install cargo-deny')
    const sums = [...script.matchAll(/^SHA256=([0-9a-f]{64})$/gm)].map((m) => m[1] ?? '')
    expect(sums).toEqual(['a2170b854ff697e79e39c4c538981c9c1bdd803addbae6719a4cb66b4585a903'])
    const name = 'cargo-deny-0.21.0-x86_64-unknown-linux-musl'
    const archive = fakeCargoDenyArchive(name, '0.21.0')
    expect(archive.sha256).not.toBe(sums[0])
    // a download of another checksum fails the step before anything is installed
    const changed = installCargoDeny(archive.path, script)
    expect(changed.status).not.toBe(0)
    expect(changed.output).toContain('FAILED')
    expect(changed.installed).toBe(false)
    expect(changed.githubPath).toBe('')
    expect(changed.output).not.toContain('cargo-deny 0.21.0')
    // the same archive, with its own checksum written in the step, is installed on the PATH
    const matching = installCargoDeny(
      archive.path,
      script.replace(`SHA256=${String(sums[0])}`, `SHA256=${archive.sha256}`)
    )
    expect(matching.status, matching.output).toBe(0)
    expect(matching.installed).toBe(true)
    expect(matching.githubPath).toBe(`${join(matching.temp, 'cargo-deny-bin')}\n`)
    expect(matching.output).toContain('cargo-deny 0.21.0\n')
  })

  it('verify-draft.yml installs the cargo-deny version check.yml installs', () => {
    const versions = (text: string): string[] =>
      [...text.matchAll(/cargo install cargo-deny --locked --version (\S+)/g)].map(
        (m) => m[1] ?? ''
      )
    const [installed] = versions(CHECK)
    expect(installed).toMatch(/^\d+\.\d+\.\d+$/)
    // the version of the archive the step downloads, written in its script once
    const served = join(tempDir('micelio-verify-'), 'served')
    writeFileSync(served, '')
    const download = CARGO_DENY_ARCHIVE.exec(installCargoDeny(served).calls)
    expect(download?.[1]).toBe(installed)
    expect(verifyScript('Install cargo-deny').split(String(installed))).toHaveLength(2)
    expect(VERIFY).toContain(`description: Install cargo-deny ${String(installed)} for the draft's`)
  })

  it('ci.yml calls verify-draft.yml with cargo-deny: true', () => {
    const ci = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8')
    expect(ci).toContain(
      '    uses: ./.github/workflows/verify-draft.yml\n    with:\n      reuse: true\n      cargo-deny: true\n'
    )
  })

  it('docs/workflows.md names every tool verify-draft.yml can install', () => {
    const doc = readFileSync(join(ROOT, 'docs/workflows.md'), 'utf8')
    const start = doc.indexOf('## `verify-draft.yml`')
    expect(start).toBeGreaterThan(-1)
    const section = doc.slice(start, doc.indexOf('\n## ', start))
    const paragraph = (title: string): string =>
      section.split('\n').find((line) => line.startsWith(`**${title}.**`)) ?? ''
    const lacks = paragraph('What a runner lacks')
    // the inputs that install a tool and the commands that do, read from the workflow
    const tools = [...VERIFY.matchAll(/^ {6}([a-z-]+):\n {8}description: Install /gm)].map(
      (m) => m[1] ?? ''
    )
    expect(tools).toEqual(['reuse', 'cargo-deny'])
    // reuse with pipx, cargo-deny from the release archive the step downloads
    const commands = (VERIFY.match(/^ +pipx install .*$/gm) ?? []).map((l) => l.trim())
    expect(VERIFY).not.toMatch(/cargo install/)
    const served = join(tempDir('micelio-verify-'), 'served')
    writeFileSync(served, '')
    const archive = CARGO_DENY_ARCHIVE.exec(installCargoDeny(served).calls)?.[2] ?? ''
    expect(archive).not.toBe('')
    expect([...commands, archive]).toHaveLength(tools.length)
    expect(section, 'the archive').toContain(`\`${archive}.tar.gz\``)
    expect(section, 'its checksum').toContain(
      '`sha256sum -c` against the SHA-256 written in the workflow'
    )
    for (const tool of tools) {
      expect(section, `usage of ${tool}`).toContain(
        `      ${tool}: true # optional, default false\n`
      )
      expect(section, `what it does: ${tool}`).toContain(
        `only when the input \`${tool}\` is \`true\``
      )
      expect(lacks, `what a runner lacks: ${tool}`).toContain(`the input \`${tool}\` to \`true\``)
    }
    for (const command of commands) expect(section, command).toContain(`\`${command}\``)
    expect(lacks).toContain('`reuse` and `cargo-deny` are the two tools the workflow can add')
    expect(lacks).not.toContain('the one tool')
  })

  it('every action in verify-draft.yml is pinned by a commit SHA', () => {
    expect(VERIFY).toMatch(/uses: actions\/checkout@/)
    expect(VERIFY).toMatch(/uses: actions\/setup-node@/)
    expect(unpinned(VERIFY)).toEqual([])
  })
})

const SCORECARD = readFileSync(join(ROOT, '.github/workflows/scorecard.yml'), 'utf8')

describe('scorecard.yml', () => {
  it('scorecard.yml pins ossf/scorecard-action at v2.5.0, and every action it uses by a commit SHA', () => {
    // The v2.6.0 image cannot be pulled (ossf/scorecard-action#1752): v2.5.0 until a fixed release.
    const step = stepOf(SCORECARD, 'Run Scorecard')
    expect(step).toContain(
      '        uses: ossf/scorecard-action@fa7117db83c52d787ae5a89f350999701505d78e # v2.5.0\n'
    )
    expect(step).toMatch(
      /^ {8}# .*ossf\/scorecard-action#1752.*\n {8}uses: ossf\/scorecard-action@/
    )
    expect(SCORECARD).not.toContain('23f22cd43608bae7a1f1fa2603d7314dee9538a5')
    // Its inputs stay as they were.
    for (const input of [
      'results_file: results.sarif',
      'results_format: sarif',
      'publish_results: ${{ inputs.publish-results }}',
    ]) {
      expect(step, input).toContain(`          ${input}\n`)
    }
    // Every action, an action in a folder of its repository (upload-sarif) too, by a commit SHA.
    const uses = SCORECARD.split('\n').filter((line) => /^\s*(- )?uses:/.test(line))
    expect(uses.length).toBe(4)
    const pinned = /^ +uses: [\w.-]+\/[\w.-]+(?:\/[\w.-]+)*@[0-9a-f]{40} # v\d+\.\d+\.\d+$/
    for (const line of uses) expect(line).toMatch(pinned)
    for (const line of [
      '        uses: github/codeql-action/upload-sarif@v4 # v4.39.4',
      '        uses: github/codeql-action/upload-sarif@1bd86f2fdb4b86187fa4059f16f31a3202acc9ea',
      '        uses: ossf/scorecard-action@main # v2.5.0',
    ]) {
      expect(line).not.toMatch(pinned)
    }
  })
})

const ISSUE_READY = readFileSync(join(ROOT, '.github/workflows/issue-ready.yml'), 'utf8')
const TOOLS_WORKFLOWS = { 'issue-ready.yml': ISSUE_READY, 'verify-draft.yml': VERIFY }

/** The text of the step `name` of a workflow, up to the next step. */
function stepOf(workflow: string, name: string): string {
  const step = workflow.split(`- name: ${name}\n`)[1]?.split(/\n {6}- name: /)[0] ?? ''
  expect(step, `step ${name}`).not.toBe('')
  return step
}

describe('the tools of issue-ready.yml and verify-draft.yml come from the workflow own commit', () => {
  it('issue-ready.yml and verify-draft.yml check out the tools at job.workflow_sha of job.workflow_repository', () => {
    for (const [file, workflow] of Object.entries(TOOLS_WORKFLOWS)) {
      const step = stepOf(workflow, 'Checkout the tools')
      expect(step, file).toContain('uses: actions/checkout@')
      expect(step, file).toContain('repository: ${{ job.workflow_repository }}\n')
      expect(step, file).toContain('ref: ${{ job.workflow_sha }}\n')
      expect(step, file).not.toMatch(/inputs\./)
    }
  })

  it('tools-ref is optional in issue-ready.yml and verify-draft.yml', () => {
    for (const [file, workflow] of Object.entries(TOOLS_WORKFLOWS)) {
      expect(workflow, file).toMatch(
        /^ {6}tools-ref:\n(?: {8}.*\n)*? {8}required: false\n(?: {8}.*\n)*? {8}default: ''$/m
      )
      expect(workflow, file).not.toMatch(/^ {6}tools-ref:\n(?: {8}.*\n)*? {8}required: true$/m)
      expect(workflow, file).toMatch(/^ {6}tools-repository:\n/m)
    }
  })

  it("a tools-ref that differs from the workflow's commit prints a warning and the step passes", () => {
    const old = '0ce60010c72b13625ec223db96901e6b498c3409'
    const current = '1c8b550ff6389f3dd4f534ba3eda9291fc3b2b07'
    const repo = 'bogd3v/micelio-engineering'
    for (const [file, workflow] of Object.entries(TOOLS_WORKFLOWS)) {
      const step = stepOf(
        workflow,
        'Warn when tools-ref or tools-repository differs from the workflow'
      )
      // the inputs reach the script through env, never inside it
      expect(step, file).toContain('TOOLS_REF: ${{ inputs.tools-ref }}')
      expect(step, file).toContain('TOOLS_REPOSITORY: ${{ inputs.tools-repository }}')
      const script = (step.split('run: |\n')[1] ?? '').replace(/^ {8}/gm, '')
      expect(script, file).not.toMatch(/\$\{\{/)
      const names = Object.keys(
        Object.fromEntries(
          workflow.split(/\n(?= {6}- name: )/).map((s) => [/- name: (.*)/.exec(s)?.[1], 1])
        ) as Record<string, number>
      )
      expect(
        names.indexOf('Warn when tools-ref or tools-repository differs from the workflow'),
        file
      ).toBeLessThan(names.indexOf('Checkout the tools'))
      const env = { WORKFLOW_SHA: current, WORKFLOW_REPOSITORY: repo, TOOLS_REPOSITORY: repo }
      const differs = run(script, { ...env, TOOLS_REF: old })
      expect(differs.status, file).toBe(0)
      expect(differs.output, file).toContain('::warning::')
      expect(differs.output, file).toContain(old)
      expect(differs.output, file).toContain(current)
      for (const same of [{ TOOLS_REF: current }, { TOOLS_REF: '' }]) {
        const result = run(script, { ...env, ...same })
        expect(result.status, file).toBe(0)
        expect(result.output, file).not.toContain('::warning::')
      }
      const other = run(script, { ...env, TOOLS_REF: '', TOOLS_REPOSITORY: 'someone/fork' })
      expect(other.status, file).toBe(0)
      expect(other.output, file).toContain('::warning::')
      expect(other.output, file).toContain('someone/fork')
      expect(other.output, file).toContain(repo)
    }
  })

  it("the template's issue-ready.yml caller and ci.yml pass no tools-ref", () => {
    const template = readFileSync(join(ROOT, 'template/.github/workflows/issue-ready.yml'), 'utf8')
    expect(template).toContain('issue-ready.yml@{{engineering-ref}} # main')
    expect(template).not.toContain('tools-ref')
    const ci = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8')
    for (const name of ['issue-ready', 'verify-draft']) {
      const jobText =
        ci.split(new RegExp(`\\n {2}${name}:\\n`))[1]?.split(/\n {2}[a-z-]+:\n/)[0] ?? ''
      expect(jobText, name).toContain(`uses: ./.github/workflows/${name}.yml`)
      expect(jobText, name).not.toContain('tools-ref')
    }
  })
})

describe('ci.yml', () => {
  it('ci.yml calls check.yml with unused: true', () => {
    const ci = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8')
    const call = ci.match(/\n {2}check:\n(?: {4}.*\n| *#.*\n|\n)*/)?.[0] ?? ''
    expect(call).toContain('uses: ./.github/workflows/check.yml')
    expect(call).toMatch(/\n {6}unused: true\n/)
  })

  it('ci.yml cancels the superseded runs of a pull request and of nothing else', () => {
    const ci = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8')
    // one top-level block: a pull request shares its group with its own runs only, every other
    // event falls back to its run id, a group of its own (D4 of #477)
    expect(ci.match(/^concurrency:.*$/gm)).toEqual(['concurrency:'])
    expect(ci).toContain(
      '\nconcurrency:\n' +
        '  group: ${{ github.workflow }}-${{ github.event.pull_request.number || github.run_id }}\n' +
        '  cancel-in-progress: true\n'
    )
  })
})

describe('issue-ready.yml runs once per issue', () => {
  it('issue-ready.yml cancels the earlier run of the same issue and of no other', () => {
    // one top-level block, grouped by repository and issue number (#480)
    expect(ISSUE_READY.match(/^concurrency:.*$/gm)).toEqual(['concurrency:'])
    expect(ISSUE_READY).toContain(
      '\nconcurrency:\n' +
        '  group: issue-ready-${{ github.repository }}-${{ github.event.issue.number }}\n' +
        '  cancel-in-progress: true\n'
    )
  })
})
