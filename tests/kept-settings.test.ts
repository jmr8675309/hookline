import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { keptSettings, parseKept } from '../src/main/kept-settings'
import { readJsonSurely, updateJson } from '../src/main/store'
import { FIRST_KEPT, type KeptSettings } from '../src/shared/kept'

const good: KeptSettings = {
  loopScans: 40, loopPerSecond: 12, hiddenKinds: ['severe', 'statement'], stormParts: ['tracks', 'weak'], tilt: { elevationDeg: 1.5, far: true },
}
/** Every value on its own, with things that are not as they should be. */
const BAD: { [K in keyof KeptSettings]: unknown[] } = {
  loopScans: [0, 15, -10, 81, '40', null, 10.5, [40], NaN, Infinity],
  loopPerSecond: [0, 5, -6, '12', null, {}, NaN, Infinity],
  hiddenKinds: ['flood', null, 7, {}, ['hurricane'], ['flood', 'flood'], [null], [['flood']], ['constructor'], Array(10).fill('flood'), { 0: 'flood', length: 1 }],
  stormParts: ['tracks', null, {}, ['tornado'], ['weak', 'weak'], [undefined], ['toString'], Array(6).fill('weak')],
  tilt: [null, 0.5, '0.5', [], {}, { elevationDeg: 0.5 }, { far: false }, { elevationDeg: '0.5', far: false }, { elevationDeg: 0.5, far: 0 }, { elevationDeg: 91, far: false }, { elevationDeg: -91, far: false }, { elevationDeg: NaN, far: false }, { elevationDeg: Infinity, far: true }],
}

describe('parseKept', () => {
  it('gives the values of a first start when nothing was saved', () => {
    for (const nothing of [undefined, null, 7, 'kept', [], [good], {}]) expect(parseKept(nothing), JSON.stringify(nothing)).toEqual(FIRST_KEPT)
    expect(FIRST_KEPT).toMatchObject({ loopScans: 10, loopPerSecond: 6, hiddenKinds: ['flood'], stormParts: ['tracks', 'hail', 'rotation'], tilt: { elevationDeg: 0.5, far: false } })
  })

  it('accepts what the page saves, and drops anything besides', () => {
    expect(parseKept(good)).toEqual(good)
    expect(parseKept({ ...good, extra: 1, view: { simple: false } })).toEqual(good)
    expect(parseKept({ ...good, hiddenKinds: [], stormParts: [] })).toEqual({ ...good, hiddenKinds: [], stormParts: [] })
    expect(parseKept({ ...good, tilt: { elevationDeg: -0.2, far: false, extra: 1 } }).tilt).toEqual({ elevationDeg: -0.2, far: false })
  })

  it('puts lists in one order, so that the same choice is the same value', () => {
    expect(parseKept({ hiddenKinds: ['flood', 'tornado'], stormParts: ['weakRotation', 'tracks'] })).toMatchObject({ hiddenKinds: ['tornado', 'flood'], stormParts: ['tracks', 'weakRotation'] })
  })

  it('resets one damaged value and leaves every other as it was saved', () => {
    for (const key of Object.keys(BAD) as (keyof KeptSettings)[]) {
      for (const bad of BAD[key]) expect(parseKept({ ...good, [key]: bad }), `${key}: ${JSON.stringify(bad)}`).toEqual({ ...good, [key]: FIRST_KEPT[key] })
      const { [key]: _left, ...rest } = good
      expect(parseKept(rest), `without ${key}`).toEqual({ ...good, [key]: FIRST_KEPT[key] })
    }
  })

  it('takes nothing from the things every object has', () => {
    const made = Object.create({ loopScans: 80 }) as object
    expect(parseKept(made)).toEqual(FIRST_KEPT)
  })

  it('puts a change on top of what is held, and keeps what is held where the change is damaged', () => {
    expect(parseKept({ loopScans: 20 }, good)).toEqual({ ...good, loopScans: 20 })
    expect(parseKept({ loopScans: 15, tilt: { elevationDeg: 2.4, far: false } }, good)).toEqual({ ...good, tilt: { elevationDeg: 2.4, far: false } })
    for (const nothing of [undefined, null, 'x', []]) expect(parseKept(nothing, good)).toEqual(good)
  })
})

describe('keptSettings', () => {
  /** A file that can be slow or unreadable. */
  function disk(first: unknown = undefined) {
    const d = { held: first, written: [] as KeptSettings[], reads: 0, busy: false, release: () => {} }
    const kept = keptSettings(
      async () => {
        d.reads++
        if (d.busy) throw new Error('EBUSY')
        return d.held
      },
      async (all) => {
        d.written.push(all)
        d.held = all
      },
    )
    return { d, kept }
  }

  it('reads the file once and holds it from then on', async () => {
    const { d, kept } = disk(good)
    expect(await kept.load()).toEqual(good)
    expect(await kept.load()).toEqual(good)
    expect(d.reads).toBe(1)
  })

  it('writes everything with each change, so that two changes in a row both stay', async () => {
    const { d, kept } = disk({ loopScans: 40 })
    // Both are asked for before the file has been read.
    await Promise.all([kept.save({ loopPerSecond: 12 }), kept.save({ hiddenKinds: [] })])
    expect(d.written.at(-1)).toEqual({ ...FIRST_KEPT, loopScans: 40, loopPerSecond: 12, hiddenKinds: [] })
    expect(d.reads).toBe(1)
    expect(await kept.load()).toEqual(d.written.at(-1))
  })

  it('writes nothing while the file cannot be read, and reads it again for the next change', async () => {
    const { d, kept } = disk(good)
    d.busy = true
    await expect(kept.load()).rejects.toThrow('EBUSY')
    await expect(kept.save({ loopScans: 20 })).rejects.toThrow('EBUSY')
    expect(d.written).toEqual([])
    d.busy = false
    await kept.save({ loopScans: 20 })
    expect(d.written).toEqual([{ ...good, loopScans: 20 }])
  })

  it('does not take over what a page sends that is not as it should be', async () => {
    const { d, kept } = disk(good)
    await kept.save({ loopScans: 1e9, tilt: 'up', stormParts: ['tracks'], evil: true })
    expect(d.written).toEqual([{ ...good, stormParts: ['tracks'] }])
  })

  it('sits in the settings file beside the other settings', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'hookline-kept-test-'))
    onTestFinished(() => rm(folder, { recursive: true, force: true }))
    const path = join(folder, 'settings.json')
    await updateJson(path, { lastSite: 'KTLX', colors: { opacity: 0.5 } })
    const open = () => keptSettings(async () => ((await readJsonSurely(path)) as { kept?: unknown } | null)?.kept, (all) => updateJson(path, { kept: all }))
    await open().save({ loopScans: 80 })
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ lastSite: 'KTLX', colors: { opacity: 0.5 }, kept: { ...FIRST_KEPT, loopScans: 80 } })
    // As after a restart.
    expect(await open().load()).toEqual({ ...FIRST_KEPT, loopScans: 80 })
  })
})
