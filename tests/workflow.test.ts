import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

// The workflow that makes the downloads only runs on GitHub's computers. These are the rules a
// change to it must keep, checked here because nothing else can check them before a release.

const root = join(import.meta.dirname, '..')
const read = (...path: string[]) => readFileSync(join(root, ...path), 'utf8').replaceAll('\r\n', '\n')
/** The steps of the workflow, each with the comments above it left out. */
const steps = read('.github', 'workflows', 'downloads.yml').split(/\n(?= {6}- )/).slice(1).map((step) => step.replace(/\n +#.*/g, ''))
const having = (words: string) => steps.filter((step) => step.includes(words))
const onlyOnMac = (step: string) => /\n +if: .*runner\.os == 'macOS'/.test(step)
const cannotStopARelease = (step: string) => step.includes('\n        continue-on-error: true\n')

it('reads the steps of the workflow', () => {
  expect(steps.length).toBeGreaterThan(10)
  expect(having('npm run installer')).toHaveLength(1)
})

it('a test window is shown only on GitHub\'s Macs, in a step that cannot stop a release', () => {
  const shown = having('HOOKLINE_SHOWN')
  expect(shown).toHaveLength(1)
  for (const step of shown) {
    expect(step).toContain("HOOKLINE_SHOWN: '1'")
    expect(onlyOnMac(step)).toBe(true)
    expect(cannotStopARelease(step)).toBe(true)
    // What was built is checked against what the job says it builds.
    expect(step).toContain('HOOKLINE_EXPECT_ARCH: ${{ matrix.arch }}')
  }
  // Without the variable the test keeps its window hidden, as on the PC and in the Windows job.
  expect(read('e2e', 'packed.spec.ts')).toContain("HOOKLINE_HIDDEN: shown ? '' : '1'")
  expect(read('e2e', 'packed.spec.ts')).toContain("const shown = process.env['HOOKLINE_SHOWN'] === '1'")
})

it('the processor drawing the map fails only where a graphics card is expected, and no speed is asked for', () => {
  const strict = having('HOOKLINE_EXPECT_GRAPHICS')
  expect(strict).toHaveLength(1)
  expect(strict[0]).toContain('if [ "${{ matrix.name }}" = Mac-Intel ]; then export HOOKLINE_NO_GRAPHICS=1; else export HOOKLINE_EXPECT_GRAPHICS=1; fi')
  expect(cannotStopARelease(strict[0]!)).toBe(true)
  // Build computers differ too much for a lowest speed: the test prints the speed and never compares it.
  expect(read('e2e', 'packed.spec.ts').split('\n').filter((line) => line.includes('expect(') && /frames|speed/i.test(line))).toEqual([])
})

it('what a test wrote down is uploaded only from a build started by hand, so that it never lands in a release', () => {
  // The release takes every file that a tag's build uploads.
  const uploads = having('actions/upload-artifact')
  const notes = uploads.filter((step) => !step.includes('dist/downloads/'))
  expect(uploads.length - notes.length).toBe(1)
  expect(notes.map((step) => /path: '([^']+)'/.exec(step)?.[1])).toEqual(['test-results/finished-app.*', 'test-results/finished-app-shown.*'])
  for (const step of notes) expect(step).toMatch(/\n +if: .*github\.event_name == 'workflow_dispatch'/)
})
