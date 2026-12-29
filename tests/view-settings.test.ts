import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { readJson, updateJson } from '../src/main/store'
import { parseView } from '../src/main/view-settings'

const good = { simple: false, panes: 4, products: ['REF', 'SRV', 'MESH', 'KDP'], satellite: 'IR', lightning: true, tropical: false, buoys: true, utc: true, units: { speed: 'kt', distance: 'nmi' } }

describe('parseView', () => {
  it('accepts what the page saves, and drops anything besides', () => {
    expect(parseView(good)).toEqual(good)
    expect(parseView({ ...good, extra: 1 })).toEqual(good)
    for (const panes of [1, 2, 4, 8]) expect(parseView({ ...good, panes })).toMatchObject({ panes })
    expect(parseView({ ...good, products: Array(8).fill('REF') })!.products).toHaveLength(8)
    expect(parseView({ ...good, products: [] })).toMatchObject({ products: [] })
  })

  it('accepts a view that was saved before there was satellite', () => {
    const { satellite, lightning, ...old } = good
    expect(parseView(old)).toEqual({ ...old, satellite: null, lightning: false })
  })

  it('accepts a view that was saved before there was a UTC switch, with times as they were', () => {
    const { utc, ...old } = good
    expect(parseView(old)).toEqual({ ...old, utc: false })
    expect(parseView({ ...good, utc: false })).toMatchObject({ utc: false })
  })

  it('accepts a view that was saved before there was a choice of units, with miles and miles per hour', () => {
    const { units, ...old } = good
    expect(parseView(old)).toEqual({ ...old, units: { speed: 'mph', distance: 'mi' } })
    for (const speed of ['mph', 'kt', 'm/s']) for (const distance of ['mi', 'km', 'nmi']) expect(parseView({ ...good, units: { speed, distance } })!.units).toEqual({ speed, distance })
    // Anything besides the two units is dropped.
    expect(parseView({ ...good, units: { speed: 'kt', distance: 'km', height: 'm' } })!.units).toEqual({ speed: 'kt', distance: 'km' })
  })

  it('accepts a view that was saved before there were hurricanes, and shows them', () => {
    const { tropical, ...old } = good
    expect(parseView(old)).toEqual({ ...old, tropical: true })
  })

  it('accepts a view that was saved before there were buoys, and leaves them off', () => {
    const { buoys, ...old } = good
    expect(parseView(old)).toEqual({ ...old, buoys: false })
  })

  it('gives null for anything else', () => {
    const gap = ['REF', 'VEL']
    delete gap[0]
    const bad: unknown[] = [
      null, undefined, 7, 'view', [], {}, { ...good, simple: 1 }, { ...good, simple: undefined }, { ...good, panes: 3 }, { ...good, panes: '4' }, { ...good, panes: 0 },
      { ...good, products: 'REF' }, { ...good, satellite: 'XRAY' }, { ...good, lightning: 'yes' }, { ...good, tropical: 'yes' }, { ...good, tropical: null }, { ...good, buoys: 1 }, { ...good, utc: 'yes' }, { ...good, utc: 1 }, { ...good, utc: null },
      { ...good, units: null }, { ...good, units: 'kt' }, { ...good, units: {} }, { ...good, units: { speed: 'kt' } }, { ...good, units: { speed: 'km/h', distance: 'km' } }, { ...good, units: { speed: 'kt', distance: 'ft' } }, { ...good, units: { speed: 'constructor', distance: 'mi' } }, { ...good, products: { 0: 'REF' } }, { ...good, products: ['NOPE'] }, { ...good, products: ['ref'] }, { ...good, products: [null] },
      { ...good, products: Array(9).fill('REF') }, { ...good, products: gap }, { ...good, products: ['constructor'] },
    ]
    for (const view of bad) expect(parseView(view), JSON.stringify(view)).toBeNull()
  })

  it('comes back from the settings file beside the other settings', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'hookline-view-test-'))
    onTestFinished(() => rm(folder, { recursive: true, force: true }))
    const path = join(folder, 'settings.json')
    await updateJson(path, { lastSite: 'KTLX' })
    await updateJson(path, { view: parseView(good) })
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ lastSite: 'KTLX', view: good })
    expect(parseView(((await readJson(path)) as { view: unknown }).view)).toEqual(good)
    await writeFile(path, '{"view":')
    expect(await readJson(path)).toBeNull()
  })
})
