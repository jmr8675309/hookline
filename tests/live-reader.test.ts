import { describe, expect, it } from 'vitest'
import type { LiveTilts } from '../src/core/live-scan'
import type { LiveScan } from '../src/main/feeds/live'
import { LiveReader, type LiveReaderDeps } from '../src/main/live-reader'

const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
const scan = (name: string, pieces: number, site = 'KTLX'): LiveScan => ({ site, name, startMs: 0, pieces: Array(pieces).fill(new Uint8Array(1)), finished: false })
const tilts = (circles: number): LiveTilts => ({ startMs: 0, tilts: [], velocities: [], circles, finished: false })

/** Reads one piece as one circle, once `go` is called. */
function setup(read?: LiveReaderDeps['read']) {
  const [asked, reported]: [string[], string[]] = [[], []]
  const open: (() => void)[] = []
  const reader = new LiveReader({
    read: read ?? ((pieces, known) => {
      asked.push(`${known.circles} to ${pieces.length}`)
      return new Promise((done) => void open.push(() => done(pieces.length === known.circles ? null : tilts(pieces.length))))
    }),
    report: (site, s) => reported.push(`${site} ${s.circles}`),
  })
  return { reader, asked, reported, go: async () => { open.shift()!(); await settle() } }
}

describe('LiveReader', () => {
  it('reads one state at a time, and skips states that are out of date', async () => {
    const t = setup()
    for (const n of [1, 2, 3]) t.reader.receive(scan('a', n))
    expect(t.asked).toEqual(['0 to 1'])
    await t.go()
    await t.go()
    expect(t.asked).toEqual(['0 to 1', '1 to 3'])
    expect(t.reported).toEqual(['KTLX 1', 'KTLX 3'])
    t.reader.receive(scan('a', 3))
    await t.go()
    expect(t.reported).toHaveLength(2) // Nothing new.
  })

  it('still reads the end of a scan when the next one has begun', async () => {
    const t = setup()
    t.reader.receive(scan('a', 1))
    t.reader.receive(scan('a', 5))
    t.reader.receive(scan('b', 1))
    for (let i = 0; i < 3; i++) await t.go()
    expect(t.asked).toEqual(['0 to 1', '1 to 5', '0 to 1'])
  })

  it('goes on after a scan that cannot be read', async () => {
    let bad = true
    const t = setup(async () => { if (bad) throw new Error('Not a Level 2 file'); return tilts(1) })
    t.reader.receive(scan('a', 1))
    await settle()
    bad = false
    t.reader.receive(scan('a', 2))
    await settle()
    expect(t.reported).toEqual(['KTLX 1'])
  })

  it('stays silent about a site that is no longer chosen', async () => {
    const t = setup()
    t.reader.receive(scan('a', 1))
    t.reader.receive(scan('b', 1))
    t.reader.stop()
    t.reader.receive(scan('a', 2, 'KVNX'))
    expect(t.asked).toEqual(['0 to 1', '0 to 2'])
    await t.go()
    expect(t.reported).toEqual([])
    await t.go()
    expect(t.reported).toEqual(['KVNX 2'])
    expect(t.asked).toHaveLength(2)
  })
})
