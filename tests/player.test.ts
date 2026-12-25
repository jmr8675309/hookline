import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Asked, MomentSweep } from '../src/core/types'
import { mostScans, Player, type PlayerChoice, type PlayerDeps } from '../src/renderer/player'
import type { FrameAnswer, FrameInfo, Picture } from '../src/shared/api'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())
const settle = () => vi.advanceTimersByTimeAsync(0)
const frames = (...ids: number[]): FrameInfo[] => ids.map((n) => ({ id: `s${n}`, startMs: n * 300_000 }))
const pictureOf = (id: string, moment: string): Picture => ({ sweep: { moment, name: id } as unknown as MomentSweep })
const frameOf = (id: string, moment = 'REF'): FrameAnswer => ({ picture: pictureOf(id, moment), final: true })
const NONE: FrameAnswer = { picture: null, final: true }
const tilt = (...products: Asked[]) => ({ products, elevationDeg: 0.5, far: false })

function setup(over: Partial<PlayerDeps> = {}) {
  const shown: string[] = []
  const asked: string[] = []
  let list = frames(1, 2, 3, 4)
  const player = new Player({
    list: async (count) => list.slice(-count),
    load: async (id, moment) => { asked.push(id); return frameOf(id, moment) },
    show: (frame) => void shown.push(frame.id),
    live: () => void shown.push('live'),
    changed: () => {},
    ...over,
  })
  player.setView(tilt('REF'))
  return { player, shown, asked, setList: (...ids: number[]) => { list = frames(...ids) } }
}

describe('Player', () => {
  it('asks for nothing until a loop is wanted', async () => {
    const t = setup()
    t.player.newScan('s4')
    await settle()
    expect(t.asked).toEqual([])
    expect(t.player.following).toBe(true)
  })

  it('loads the newest first and plays from the oldest to the newest, then again', async () => {
    const t = setup()
    t.player.newScan('s4')
    t.player.toggle()
    await settle()
    expect(t.asked).toEqual(['s4', 's3', 's2', 's1'])
    await vi.advanceTimersByTimeAsync(4000)
    expect(t.shown.slice(0, 7)).toEqual(['s4', 's1', 's2', 's3', 's4', 's1', 's2']) // First the one already on screen.
    expect(t.player.following).toBe(false)
  })

  it('keeps the scan being made in one place only, though the list names it too', async () => {
    let list: FrameInfo[] = [...frames(1, 2, 3), { id: 'live/4', startMs: 1_200_000 }]
    const t = setup({ list: async () => list })
    t.player.newScan('live/4', 1_200_000)
    t.player.toggle()
    await settle()
    t.player.goLive()
    t.player.newScan('live/5', 1_200_000)
    expect(t.player.frames.map((f) => f.id)).toEqual(['s1', 's2', 's3', 'live/5'])
    t.player.step(-1)
    expect(t.player.at).toBe('s3')
    list = frames(1, 2, 3, 4)
    t.player.newScan('s4')
    await settle()
    expect(t.player.at).toBe('s3')
  })

  it('looks for past scans again when the first list held only the scan being made', async () => {
    let list: FrameInfo[] = [{ id: 'live/1', startMs: 1_200_000 }]
    const t = setup({ list: async () => list })
    t.player.newScan('live/1', 1_200_000)
    t.player.toggle()
    await settle()
    expect(t.player.frames.map((f) => f.id)).toEqual(['live/1'])
    list = [...frames(2, 3), { id: 'live/2', startMs: 1_200_000 }]
    t.player.newScan('live/2', 1_200_000)
    await settle()
    expect(t.player.frames.map((f) => [f.id, f.state])).toEqual([['s2', 'ready'], ['s3', 'ready'], ['live/2', 'ready']])
  })

  it('leaves out a scan that waits for something else, and says when loading one failed', async () => {
    const waits = new Set(['s2'])
    const t = setup({ waits: (id) => waits.has(id), load: async (id) => { if (id === 's1') throw new Error('offline'); return frameOf(id) } })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    t.player.newScan('s4')
    t.player.toggle()
    await vi.advanceTimersByTimeAsync(3000)
    expect(new Set(t.shown)).toEqual(new Set(['s3', 's4']))
    expect(t.player.failed('s1', 'REF')).toBe(true)
    expect(t.player.failed('s3', 'REF')).toBe(false)
    waits.clear()
    await vi.advanceTimersByTimeAsync(3000)
    expect(t.shown).toContain('s2')
  })

  it('rests on the newest scan before starting over', async () => {
    const t = setup()
    t.player.newScan('s4')
    t.player.toggle()
    await settle()
    const times: number[] = []
    for (let ms = 0; ms < 5000; ms += 10) { const n = t.shown.length; await vi.advanceTimersByTimeAsync(10); if (t.shown.length > n) times.push(ms) }
    const at = t.shown.lastIndexOf('s4') // The first was drawn before the clock started.
    const early = t.shown.length - times.length
    const [step, rest] = [times[at - early]! - times[at - early - 1]!, times[at - early + 1]! - times[at - early]!]
    expect(rest).toBeGreaterThan(step * 2.5)
  })

  it('plays what has arrived, skipping scans that are still loading or broken', async () => {
    const t = setup({ load: (id) => (id === 's2' ? new Promise(() => {}) : Promise.resolve(id === 's3' ? NONE : frameOf(id))) })
    t.player.newScan('s4')
    t.player.toggle()
    await vi.advanceTimersByTimeAsync(3000)
    expect(new Set(t.shown)).toEqual(new Set(['s1', 's4']))
    expect(t.player.frames.map((f) => f.state)).toEqual(['ready', 'waiting', 'broken', 'ready'])
  })

  it('steps back and forth, and follows again at the newest', async () => {
    const t = setup()
    t.player.newScan('s4')
    t.player.step(-1)
    await settle()
    expect(t.shown.at(-1)).toBe('s3')
    expect(t.player.following).toBe(false)
    t.player.step(-1)
    t.player.step(1)
    t.player.step(1)
    expect(t.shown.at(-1)).toBe('s4')
    expect(t.player.following).toBe(true)
    t.player.step(1)
    expect(t.shown.at(-1)).toBe('s4')
  })

  it('stays on a past scan when a new one arrives, and moves on with it at the newest', async () => {
    const t = setup()
    t.player.newScan('s4')
    t.player.step(-1)
    await settle()
    t.setList(2, 3, 4, 5)
    t.player.newScan('s5')
    await settle()
    expect(t.player.at).toBe('s3')
    expect(t.player.frames.map((f) => f.id)).toEqual(['s2', 's3', 's4', 's5'])
    expect(t.asked.filter((id) => id === 's3')).toHaveLength(1) // Kept, not loaded again.
    t.player.goLive()
    expect(t.player.following).toBe(true)
    t.setList(3, 4, 5, 6)
    t.player.newScan('s6')
    await settle()
    expect(t.player.at).toBe('s6')
  })

  it('returns to the newest scan also when the list of scans cannot be loaded', async () => {
    let fail = false
    const t = setup({ list: async () => { if (fail) throw new Error('offline'); return frames(1, 2, 3, 4) } })
    t.player.newScan('s4')
    t.player.step(-1)
    await settle()
    fail = true
    t.player.newScan('s5')
    await settle()
    t.player.goLive()
    expect(t.player.following).toBe(true)
    expect(t.player.at).toBe('s5')
    expect(t.shown.at(-1)).toBe('live')
  })

  it('goes one back from a new scan that is not in the list yet', async () => {
    const t = setup()
    t.player.newScan('s4')
    t.player.step(-1)
    await settle()
    t.player.goLive()
    t.player.newScan('s5') // The list still ends at s4.
    await settle()
    t.player.step(1)
    expect(t.player.at).toBe('s5')
    t.player.step(-1)
    expect(t.player.at).toBe('s4')
  })

  it('has the app draw the newest scan whenever the loop cannot', async () => {
    const t = setup({ load: () => new Promise(() => {}) })
    t.player.newScan('s4')
    t.player.toggle()
    await settle()
    expect(t.player.cycling).toBe(false) // Nothing to show yet, so the newest scan stays.
    t.player.setView(tilt('VEL'))
    t.player.toggle()
    expect(t.shown).toEqual(['live'])
    t.player.step(-1)
    t.player.step(1)
    expect(t.player.following).toBe(true)
    expect(t.shown).toEqual(['live', 's3', 'live'])
  })

  it('says that it has stopped when a step has nowhere to go', async () => {
    const t = setup()
    t.player.newScan('s4')
    t.player.step(-1)
    await settle()
    for (const [end, by] of [['s4', 1], ['s1', -1]] as const) {
      t.player.goTo(end)
      t.player.toggle()
      while (t.player.at !== end) await vi.advanceTimersByTimeAsync(50)
      let told: boolean | null = null
      const deps = (t.player as unknown as { deps: PlayerDeps }).deps
      deps.changed = () => { told = t.player.playing }
      t.player.step(by)
      expect([t.player.at, told]).toEqual([end, false])
      if (end === 's4') expect(t.shown.at(-1)).toBe('live')
    }
  })

  it('no longer follows when a new scan comes during play, and says so at once', async () => {
    let told = 0
    const t = setup({ changed: () => void told++, list: () => new Promise(() => {}) })
    t.player.newScan('s4')
    t.player.toggle()
    const before = told
    t.player.newScan('s5')
    expect(told).toBeGreaterThan(before)
    t.player.toggle()
    expect(t.player.following).toBe(false)
  })

  it('goes to the oldest scan when the one on screen has dropped out', async () => {
    const t = setup()
    t.player.newScan('s4')
    t.player.step(-1)
    await settle()
    t.player.goTo('s1')
    t.setList(3, 4, 5, 6)
    t.player.newScan('s6')
    await settle()
    expect(t.player.at).toBe('s3')
    expect(t.shown.at(-1)).toBe('s3')
  })

  it('loads the scan on screen first after a change of product, and ignores late answers', async () => {
    const waiting: [string, string, (f: FrameAnswer) => void][] = []
    const t = setup({ load: (id, moment) => new Promise((done) => void waiting.push([id, moment, done])) })
    t.player.newScan('s4')
    t.player.step(-1)
    await settle()
    waiting.splice(0).forEach(([id, m, done]) => done(frameOf(id, m)))
    await settle()
    t.player.setView(tilt('VEL'))
    const old = waiting.splice(0)
    expect(old.map(([id, m]) => `${id} ${m}`)[0]).toBe('s3 VEL')
    t.player.setView(tilt('SW'))
    old.forEach(([id, m, done]) => done(frameOf(id, m)))
    await settle()
    expect(t.player.frames.every((f) => f.state === 'waiting')).toBe(true)
    waiting.splice(0).forEach(([id, m, done]) => done(frameOf(id, m)))
    await settle()
    expect(t.player.frames.every((f) => (f.pictures.get('SW') as { sweep: MomentSweep }).sweep.moment === 'SW')).toBe(true)
  })

  it('tries again after trouble, a few seconds later', async () => {
    let fail = true
    const t = setup({ load: async (id) => { if (fail) throw new Error('offline'); return frameOf(id) } })
    t.player.newScan('s4')
    t.player.toggle()
    await settle()
    expect(t.player.frames.every((f) => f.state === 'waiting')).toBe(true)
    fail = false
    await vi.advanceTimersByTimeAsync(6000)
    expect(t.player.frames.every((f) => f.state === 'ready')).toBe(true)
  })

  describe('when loading keeps failing', () => {
    /** One past scan, and the times at which its picture was asked for. */
    const failing = (load: (n: number) => FrameAnswer | null) => {
      const times: number[] = []
      const t = setup({
        list: async () => frames(1, 2),
        load: async (id) => {
          if (id !== 's1') return frameOf(id)
          const answer = load(times.push(Date.now()))
          if (!answer) throw new Error('offline')
          return answer
        },
      })
      t.player.newScan('s2')
      t.player.toggle()
      return { ...t, times, gaps: () => times.slice(1).map((ms, i) => ms - times[i]!) }
    }

    it('waits twice as long each time, a minute at most', async () => {
      const t = failing(() => null)
      await vi.advanceTimersByTimeAsync(400_000)
      expect(t.gaps().slice(0, 7)).toEqual([5000, 10_000, 20_000, 40_000, 60_000, 60_000, 60_000])
      expect(t.times.length).toBeLessThan(11) // It was 80 times in as long.
      expect(t.player.failed('s1', 'REF')).toBe(true)
    })

    it('starts short again after it has worked once', async () => {
      // Not final, so it is asked for again in any case: 25 seconds after it came.
      const t = failing((n) => (n === 1 || n === 4 ? { ...frameOf('s1'), final: false } : null))
      await vi.advanceTimersByTimeAsync(80_000)
      expect(t.gaps().slice(0, 5)).toEqual([25_000, 5000, 10_000, 25_000, 5000])
    })

    it('asks again at once when the connection is back, and waits short again', async () => {
      const t = failing(() => null)
      await vi.advanceTimersByTimeAsync(40_000) // Asked at 0, 5, 15 and 35 seconds. The next would be at 75.
      expect(t.times).toHaveLength(4)
      t.player.online()
      await settle()
      expect(t.times).toHaveLength(5)
      await vi.advanceTimersByTimeAsync(5000)
      expect(t.gaps().slice(3)).toEqual([5000, 5000])
    })

    it('starts short again for another tilt', async () => {
      const t = failing(() => null)
      await vi.advanceTimersByTimeAsync(40_000)
      t.player.setView({ products: ['REF'], elevationDeg: 1.5, far: false })
      await vi.advanceTimersByTimeAsync(5000)
      expect(t.gaps().slice(3)).toEqual([5000, 5000])
    })
  })

  it('asks for the list at once when the connection is back', async () => {
    let fail = true
    let asks = 0
    const t = setup({ list: async () => { asks++; if (fail) throw new Error('offline'); return frames(1, 2) } })
    t.player.newScan('s2')
    t.player.toggle()
    await settle()
    fail = false
    t.player.online()
    await settle()
    expect(t.player.frames).toHaveLength(2)
    t.player.online() // Nothing is missing now.
    await vi.advanceTimersByTimeAsync(60_000)
    expect(asks).toBe(2)
  })

  it('asks for the list again when that failed', async () => {
    let fail = true
    const t = setup({ list: async () => { if (fail) throw new Error('offline'); return frames(1, 2) } })
    t.player.newScan('s2')
    t.player.toggle()
    await settle()
    fail = false
    await vi.advanceTimersByTimeAsync(6000)
    expect(t.player.frames).toHaveLength(2)
  })

  it('never loads more than six at once, and changes length without loading twice', async () => {
    let now = 0, most = 0
    const t = setup({
      list: async (count) => frames(...Array.from({ length: 40 }, (_, i) => i + 1)).slice(-count),
      load: async (id) => { t.asked.push(id); most = Math.max(most, ++now); await new Promise((d) => setTimeout(d, 50)); now--; return frameOf(id) },
    })
    t.player.newScan('s40')
    t.player.toggle()
    await vi.advanceTimersByTimeAsync(3000)
    t.player.setCount(20)
    await vi.advanceTimersByTimeAsync(3000)
    expect(most).toBe(6)
    expect(t.player.frames).toHaveLength(20)
    expect(new Set(t.asked).size).toBe(t.asked.length)
  })

  it('stops and forgets everything for another site', async () => {
    const t = setup()
    t.player.newScan('s4')
    t.player.toggle()
    await vi.advanceTimersByTimeAsync(1000)
    t.player.reset()
    const n = t.shown.length
    await vi.advanceTimersByTimeAsync(5000)
    expect(t.shown).toHaveLength(n)
    expect(t.player).toMatchObject({ frames: [], playing: false, following: true, at: null })
  })

  describe('while a better picture can still come', () => {
    const early = (id: string, moment = 'REF'): FrameAnswer => ({ ...frameOf(id, moment), final: false })
    it('shows the one there is, and asks again until it is final', async () => {
      let final = false
      const t = setup({ load: async (id) => { t.asked.push(id); return id === 's4' && !final ? early('old') : frameOf(id) } })
      t.player.newScan('s4')
      t.player.toggle()
      await settle()
      expect(t.player.frames.map((f) => f.state)).toEqual(['ready', 'ready', 'ready', 'ready'])
      const ofNewest = () => t.asked.filter((id) => id === 's4').length
      await vi.advanceTimersByTimeAsync(19_000)
      expect(ofNewest()).toBe(1)
      await vi.advanceTimersByTimeAsync(11_000)
      expect(ofNewest()).toBe(2)
      final = true
      await vi.advanceTimersByTimeAsync(30_000)
      expect(ofNewest()).toBe(3)
      expect(t.player.frames.at(-1)!.pictures.get('REF')).toEqual(pictureOf('s4', 'REF'))
      await vi.advanceTimersByTimeAsync(300_000)
      expect(t.asked).toHaveLength(6) // Three times the newest one, once each other.
    })
    it('does not give up on a scan that has no picture yet', async () => {
      let answer: FrameAnswer = { picture: null, final: false }
      const t = setup({ load: async (id) => (id === 's3' ? answer : frameOf(id)) })
      t.player.newScan('s4')
      t.player.step(-1)
      await settle()
      const frame = t.player.frames[2]!
      expect([t.player.at, frame.state, frame.early.has('REF')]).toEqual(['s3', 'waiting', true])
      expect(t.shown.at(-1)).toBe('s3') // So that a sentence can say it.
      answer = frameOf('s3')
      const shown = t.shown.length
      await vi.advanceTimersByTimeAsync(30_000)
      expect([frame.state, frame.early.has('REF')]).toEqual(['ready', false])
      expect(t.shown.length).toBe(shown + 1)
      answer = NONE
      t.player.setView(tilt('VEL'))
      await settle()
      expect(frame.state).toBe('broken') // That is final.
    })
    it('neither holds up other pictures nor asks more often when the maps change', async () => {
      const asked: string[] = []
      const t = setup({
        list: async () => frames(...Array.from({ length: 10 }, (_, i) => i + 1)),
        load: async (id, product) => { asked.push(`${id} ${product}`); return product === 'TOPS' ? early(id, product) : frameOf(id, product) },
      })
      t.player.setView(tilt('TOPS'))
      t.player.newScan('s10')
      t.player.toggle()
      await settle()
      expect(asked).toHaveLength(10)
      for (const other of ['REF', 'ZDR', 'CLEAN'] as const) {
        t.player.setView(tilt('TOPS', other))
        await settle()
      }
      expect(asked.filter((a) => a.endsWith('TOPS'))).toHaveLength(10)
      expect(asked).toHaveLength(40)
      // Chosen again after it was gone: loaded at once.
      t.player.setView(tilt('REF'))
      t.player.setView(tilt('REF', 'TOPS'))
      await settle()
      expect(asked.filter((a) => a.endsWith('TOPS'))).toHaveLength(20)
      expect(t.player.frames.every((f) => f.state === 'ready')).toBe(true)
    })
    it('keeps the picture it has when asking again fails', async () => {
      let down = false
      const t = setup({ load: async (id) => { if (down) throw new Error('offline'); return early(id) } })
      t.player.newScan('s4')
      t.player.toggle()
      await settle()
      down = true
      await vi.advanceTimersByTimeAsync(60_000)
      expect(t.player.frames.every((f) => f.state === 'ready' && f.pictures.get('REF'))).toBe(true)
    })
  })

  describe('with several maps', () => {
    const many = (load?: PlayerDeps['load']) => {
      const asked: string[] = []
      const t = setup({ load: async (id, product, deg, far) => { asked.push(`${id} ${product} ${deg}${far ? ' far' : ''}`); return load ? load(id, product, deg, far) : frameOf(id, product) } })
      return { ...t, asked }
    }
    it('loads each product once, and plays a scan when all of them are there', async () => {
      const held: (() => void)[] = []
      const t = many((id, product) => (id === 's3' && product === 'CLEAN' ? new Promise((done) => void held.push(() => done(frameOf(id, product)))) : Promise.resolve(frameOf(id, product))))
      t.player.setView(tilt('REF', 'CLEAN'))
      t.player.newScan('s4')
      t.player.toggle()
      await settle()
      expect(t.asked.slice(0, 4)).toEqual(['s4 REF 0.5', 's4 CLEAN 0.5', 's3 REF 0.5', 's3 CLEAN 0.5'])
      expect(t.player.frames.map((f) => f.state)).toEqual(['ready', 'ready', 'waiting', 'ready'])
      held[0]!()
      await settle()
      expect(t.player.frames.every((f) => f.state === 'ready')).toBe(true)
      expect(t.asked).toHaveLength(8)
    })
    it('loads only what is new when one map changes', async () => {
      const t = many()
      t.player.setView(tilt('REF', 'TOPS'))
      t.player.newScan('s4')
      t.player.toggle()
      await settle()
      t.asked.length = 0
      t.player.setView(tilt('REF', 'TOPS', 'ZDR'))
      await settle()
      expect(t.asked.every((a) => a.includes('ZDR'))).toBe(true)
      t.asked.length = 0
      t.player.setView({ ...tilt('REF', 'TOPS', 'ZDR'), elevationDeg: 1.5 })
      await settle()
      expect(new Set(t.asked.map((a) => a.split(' ')[1]))).toEqual(new Set(['REF', 'ZDR'])) // Echo tops have no tilt.
    })
    it('keeps far and near sweeps of one angle apart', async () => {
      const t = many()
      t.player.newScan('s4')
      t.player.toggle()
      await settle()
      t.player.setView({ ...tilt('REF'), far: true })
      await settle()
      expect(t.asked.filter((a) => a.startsWith('s4'))).toEqual(['s4 REF 0.5', 's4 REF 0.5 far'])
    })
    it('is not held up by one product that cannot be loaded', async () => {
      const t = many((id, product) => (product === 'MESH' ? Promise.reject(new Error('offline')) : Promise.resolve(frameOf(id, product))))
      t.player.setView(tilt('REF', 'MESH'))
      t.player.newScan('s4')
      t.player.toggle()
      await vi.advanceTimersByTimeAsync(1000)
      expect(t.player.cycling).toBe(true)
      await vi.advanceTimersByTimeAsync(9000)
      expect(t.player.frames.every((f) => f.state === 'ready')).toBe(true)
      expect(t.asked.filter((a) => a === 's4 MESH 0.5').length).toBeGreaterThan(1)
    })
    it('holds fewer scans, so that memory stays within bounds, and goes back to the chosen length', () => {
      const t = many()
      t.player.setCount(80)
      expect(t.player.count).toBe(80)
      t.player.setView(tilt('REF', 'CLEAN', 'RHO', 'ZDR', 'ROTATION', 'MESHMAX', 'CLASS', 'TOPS'))
      expect(t.player.count).toBe(20)
      t.player.setView(tilt('REF'))
      expect(t.player.count).toBe(80)
      expect([1, 2, 4, 8].map((n) => mostScans(n) >= 80 / n)).toEqual([true, true, true, true])
    })
  })

  describe('with the length and the speed that were kept', () => {
    const make = (first?: PlayerChoice) => {
      const asked: number[] = []
      const shown: string[] = []
      const player = new Player({
        list: async (count) => { asked.push(count); return frames(...Array.from({ length: 80 }, (_, i) => i + 1)).slice(-count) },
        load: async (id, moment) => frameOf(id, moment),
        show: (frame) => void shown.push(frame.id),
        live() {},
        changed() {},
      }, first)
      player.setView(tilt('REF'))
      return { player, asked, shown }
    }

    it('starts as on a first start when nothing was kept', async () => {
      const t = make()
      expect([t.player.count, t.player.perSecond, t.player.holdS]).toEqual([10, 6, 0.5])
    })

    it('asks for a loop of the kept length and plays it at the kept speed', async () => {
      const t = make({ loopScans: 40, loopPerSecond: 12, loopHoldS: 2 })
      expect([t.player.count, t.player.perSecond, t.player.holdS]).toEqual([40, 12, 2])
      t.player.newScan('s80')
      t.player.toggle()
      await settle()
      expect(t.asked).toEqual([40])
      expect(t.player.frames).toHaveLength(40)
      t.shown.length = 0
      // Twelve a second: six more in half a second.
      await vi.advanceTimersByTimeAsync(500)
      expect(t.shown).toHaveLength(6)
    })

    it('holds fewer scans than were kept when that many do not fit with several maps', async () => {
      const t = make({ loopScans: 80, loopPerSecond: 6, loopHoldS: 0.5 })
      t.player.setView(tilt('REF', 'VEL', 'ZDR', 'RHO'))
      expect(t.player.count).toBe(40)
      t.player.setView(tilt('REF'))
      expect(t.player.count).toBe(80)
    })
  })

  describe('the hold on the newest scan', () => {
    /** Plays four scans, and gives how long an older one and the newest one stayed on screen, in milliseconds. */
    async function stays(perSecond: number, holdS: number, change?: (player: Player) => void) {
      const times: [id: string, ms: number][] = []
      const player = new Player({
        list: async () => frames(1, 2, 3, 4),
        load: async (id, moment) => frameOf(id, moment),
        show: (frame) => void times.push([frame.id, Date.now()]),
        live() {},
        changed() {},
      }, { loopScans: 10, loopPerSecond: perSecond, loopHoldS: holdS })
      player.setView(tilt('REF'))
      player.newScan('s4')
      player.toggle()
      await settle()
      change?.(player)
      await vi.advanceTimersByTimeAsync(20_000)
      // The last full round, so that a change has taken effect.
      const newest = times.findLastIndex(([id], i) => id === 's4' && i < times.length - 1)
      expect(times.slice(newest - 1, newest + 2).map(([id]) => id)).toEqual(['s3', 's4', 's1'])
      return { older: times[newest]![1] - times[newest - 1]![1], newest: times[newest + 1]![1] - times[newest]![1] }
    }
    const near = (ms: number, want: number) => expect(Math.abs(ms - want), `${ms} ms, wanted ${want}`).toBeLessThanOrEqual(1)

    it.each([[1, 0], [1, 3], [3, 0.5], [6, 0.5], [6, 0], [12, 0.5], [12, 2.5], [30, 0], [30, 3]])('at %d a second with a hold of %d s is that many seconds longer than the time of every other scan', async (perSecond, holdS) => {
      const t = await stays(perSecond, holdS)
      near(t.older, 1000 / perSecond)
      near(t.newest, 1000 / perSecond + holdS * 1000)
    })

    it('is as long as it was at the usual speed, and no longer shrinks to a third of a second when the loop is fast', async () => {
      near((await stays(6, 0.5)).newest, 667)
      near((await stays(12, 0.5)).newest, 583)
    })

    it('follows a speed and a hold that are changed while the loop plays', async () => {
      const t = await stays(6, 0.5, (player) => {
        player.perSecond = 20
        player.holdS = 1.5
      })
      near(t.older, 50)
      near(t.newest, 1550)
    })
  })

  describe('the speed on a computer that takes time to draw a scan', () => {
    /** Plays four scans. Drawing one takes `work.ms`, which the clock of the page counts. Gives when each scan came on screen. */
    async function play(perSecond: number, holdS: number, workMs: number) {
      const work = { ms: workMs }
      let worked = 0
      vi.spyOn(performance, 'now').mockImplementation(() => Date.now() + worked)
      const times: [id: string, ms: number][] = []
      const player = new Player({
        list: async () => frames(1, 2, 3, 4),
        load: async (id, moment) => frameOf(id, moment),
        show: (frame) => {
          times.push([frame.id, performance.now()])
          worked += work.ms
        },
        live() {},
        changed() {},
      }, { loopScans: 10, loopPerSecond: perSecond, loopHoldS: holdS })
      player.setView(tilt('REF'))
      player.newScan('s4')
      player.toggle()
      await vi.advanceTimersByTimeAsync(10_000)
      /** How long each of the last scans stayed, newest last. */
      const gaps = (count: number) => times.slice(-count - 1).map(([, ms], i, all) => (all[i + 1]?.[1] ?? NaN) - ms).slice(0, -1)
      return { times, gaps, work }
    }
    afterEach(() => void vi.restoreAllMocks())
    const sum = (all: number[]) => all.reduce((a, b) => a + b, 0)

    it.each([[30, 10], [30, 30], [12, 25], [6, 100]])('shows %d scans in a second when drawing one takes %d ms', async (perSecond, workMs) => {
      const t = await play(perSecond, 0, workMs)
      expect(Math.abs(sum(t.gaps(perSecond)) - 1000)).toBeLessThanOrEqual(2)
    })

    it('still adds the hold once in every round', async () => {
      const t = await play(30, 1, 10)
      const newest = t.times.filter(([id]) => id === 's4').map(([, ms]) => ms)
      expect(Math.abs(newest.at(-1)! - newest.at(-2)! - (4000 / 30 + 1000))).toBeLessThanOrEqual(2)
    })

    it('shows them as fast as it can when it cannot keep up, and does not rush through some when it can again', async () => {
      const t = await play(30, 0, 50)
      for (const gap of t.gaps(20)) expect(gap).toBeGreaterThanOrEqual(50)
      for (const gap of t.gaps(20)) expect(gap).toBeLessThanOrEqual(52)
      t.work.ms = 0
      const before = t.times.length
      await vi.advanceTimersByTimeAsync(1000)
      for (const gap of t.gaps(t.times.length - before - 1)) expect(gap).toBeGreaterThanOrEqual(32)
    })
  })

  describe('while the newest scan is still being made', () => {
    it('gives it the newest place in the loop, which the app draws itself', async () => {
      const t = setup()
      t.player.newScan('live-1', 5 * 300_000)
      t.player.step(-1)
      await settle()
      expect(t.player.at).toBe('s4')
      expect(t.player.frames.map((f) => f.id)).toEqual(['s1', 's2', 's3', 's4', 'live-1'])
      expect(t.asked).not.toContain('live-1')
      t.player.step(1)
      expect(t.player.following).toBe(true)
      expect(t.shown.at(-1)).toBe('live')
    })
    it('follows it as it grows, without asking for the list each time', async () => {
      let lists = 0
      const t = setup({ list: async () => { lists++; return frames(1, 2, 3, 4) } })
      t.player.newScan('live-1', 5 * 300_000)
      t.player.step(-1)
      await settle()
      t.player.newScan('live-2', 5 * 300_000)
      await settle()
      expect(t.player.at).toBe('s4')
      expect(t.player.frames.map((f) => f.id)).toEqual(['s1', 's2', 's3', 's4', 'live-2'])
      expect(lists).toBe(1)
      t.player.goLive()
      t.player.newScan('live-3', 5 * 300_000)
      expect([t.player.at, t.player.following]).toEqual(['live-3', true])
    })
    it('plays it in its turn, also when it grows meanwhile', async () => {
      const t = setup()
      t.player.newScan('live-1', 5 * 300_000)
      t.player.toggle()
      await vi.advanceTimersByTimeAsync(1200)
      expect(new Set(t.shown)).toEqual(new Set(['s1', 's2', 's3', 's4', 'live']))
      while (t.player.at !== 'live-1') await vi.advanceTimersByTimeAsync(20)
      t.player.newScan('live-2', 5 * 300_000)
      expect(t.player.at).toBe('live-2')
      t.shown.length = 0
      await vi.advanceTimersByTimeAsync(900)
      expect(t.shown[0]).toBe('s1')
    })
    it('makes way for the finished scan', async () => {
      const t = setup()
      t.player.newScan('live-1', 5 * 300_000)
      t.player.step(-1)
      await settle()
      t.setList(2, 3, 4, 5)
      t.player.newScan('s5')
      await settle()
      expect(t.player.frames.map((f) => f.id)).toEqual(['s2', 's3', 's4', 's5'])
      expect(t.player.at).toBe('s4')
    })
  })
})
