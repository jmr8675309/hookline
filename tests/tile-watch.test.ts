import { describe, expect, it } from 'vitest'
import { TileWatch } from '../src/renderer/tile-watch'

/** Looks every 2 seconds, as the map does, and notes when the answer changes. */
function run(watch: TileWatch, fromS: number, toS: number, state: (s: number) => { due?: boolean; moving?: boolean; arrives?: boolean }) {
  const seen: string[] = []
  for (let s = fromS; s <= toS; s += 2) {
    const { due = true, moving = false, arrives = false } = state(s)
    if (arrives) watch.arrived(s * 1000)
    const now = watch.look(s * 1000, due, moving)
    if (now !== seen.at(-1)?.split('@')[0] || now === 'reload') seen.push(`${now}@${s}`)
  }
  return seen
}

describe('TileWatch', () => {
  it('says nothing while tiles keep arriving, however slowly', () => {
    expect(run(new TileWatch(0), 0, 300, (s) => ({ arrives: s % 18 === 0 }))).toEqual(['fine@0'])
  })

  it('first says the map is slow, and only much later asks for it again', () => {
    expect(run(new TileWatch(0), 0, 70, () => ({}))).toEqual(['fine@0', 'slow@22', 'reload@62', 'slow@64'])
  })

  it('keeps saying so after asking again, until a tile arrives', () => {
    const watch = new TileWatch(0)
    run(watch, 0, 62, () => ({}))
    expect(run(watch, 64, 100, (s) => ({ arrives: s === 90 }))).toEqual(['slow@64', 'fine@90'])
  })

  it('asks less and less often for a tile that never comes, even when others do', () => {
    const reloads = run(new TileWatch(0), 0, 1200, (s) => ({ arrives: s % 400 === 0 })).filter((x) => x.startsWith('reload'))
    expect(reloads.length).toBeLessThanOrEqual(5)
    const at = reloads.map((x) => Number(x.split('@')[1]))
    expect(at[1]! - at[0]!).toBeGreaterThan(110)
  })

  it('starts afresh once everything has loaded', () => {
    const watch = new TileWatch(0)
    run(watch, 0, 62, () => ({}))
    run(watch, 64, 66, () => ({ due: false }))
    expect(run(watch, 68, 130, () => ({}))).toContain('reload@128')
  })

  it('does not count time while the map is moving', () => {
    expect(run(new TileWatch(0), 0, 300, () => ({ moving: true }))).toEqual(['fine@0'])
  })
})
