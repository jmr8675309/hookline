import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLoopBar, nearestSpeed } from '../src/renderer/loop-bar'
import type { Player, PlayerChoice } from '../src/renderer/player'
import { LOOP_SPEEDS } from '../src/shared/kept'

describe('nearestSpeed', () => {
  const nameOf = (perSecond: number) => LOOP_SPEEDS.find(([, n]) => n === nearestSpeed(perSecond))![0]

  it('is the speed itself for the three that have a name', () => {
    expect(LOOP_SPEEDS).toEqual([['Slow', 3], ['Normal', 6], ['Fast', 12]])
    for (const [, n] of LOOP_SPEEDS) expect(nearestSpeed(n)).toBe(n)
  })

  it('gives every speed of the full view the name that the simple view shows for it', () => {
    const names = Array.from({ length: 30 }, (_, i) => nameOf(i + 1))
    expect(names.slice(0, 4)).toEqual(Array(4).fill('Slow'))
    expect(names.slice(4, 8)).toEqual(Array(4).fill('Normal'))
    expect(names.slice(8)).toEqual(Array(22).fill('Fast'))
  })
})

/** As much of a menu as the bar uses. Like a real one, it tells of a change only when another option is picked. */
class Choice {
  hidden = false
  constructor(public text = '', public value = '') {}
}
class Part {
  options: Choice[] = []
  private chosen = 0
  private listeners: { type: string; listener: () => void }[] = []
  append(...options: Choice[]) { this.options.push(...options) }
  get value(): string { return this.options[this.chosen]?.value ?? '' }
  set value(value: string) { this.chosen = this.options.findIndex((o) => o.value === value) }
  get shown(): Choice | undefined { return this.options[this.chosen] }
  addEventListener(type: string, listener: () => void) { this.listeners.push({ type, listener }) }
  /** What a click on an option of the open list does. */
  pick(text: string): void {
    const at = this.options.findIndex((o) => o.text === text && !o.hidden)
    if (at < 0) throw new Error(`No "${text}" in the list`)
    if (at === this.chosen) return
    this.chosen = at
    for (const l of this.listeners) if (l.type === 'change') l.listener()
  }
}

describe('the speed menu of the simple view', () => {
  beforeEach(() => {
    vi.stubGlobal('Option', Choice)
    vi.stubGlobal('addEventListener', () => {})
  })
  afterEach(() => void vi.unstubAllGlobals())

  /** The bar of a loop that plays at this speed. */
  function open(perSecond: number) {
    const parts = new Map<string, Part>()
    const bar = { querySelector: (selector: string) => parts.get(selector) ?? parts.set(selector, new Part()).get(selector) }
    const player = { perSecond, holdS: 0.5, count: 10 } as Player
    const kept: Partial<PlayerChoice>[] = []
    createLoopBar(bar as unknown as HTMLElement, () => player, (choice) => void kept.push(choice))
    const part = (name: string) => parts.get(`[data-testid="loop-${name}"]`)!
    return { player, kept, pace: part('pace'), speed: part('speed') }
  }
  const listed = (menu: Part) => menu.options.filter((o) => !o.hidden).map((o) => o.text)

  it('offers the three names and nothing else, whatever the speed', () => {
    for (const perSecond of [1, 3, 6, 12, 17, 30]) expect(listed(open(perSecond).pace)).toEqual(['Slow', 'Normal', 'Fast'])
  })

  it('reads as the nearest name for a speed that the full view set', () => {
    expect(open(30).pace.shown!.text).toBe('Fast')
    expect(open(1).pace.shown!.text).toBe('Slow')
    expect(open(7).pace.shown!.text).toBe('Normal')
    expect(open(12).pace.shown).toMatchObject({ text: 'Fast', hidden: false })
  })

  it.each([[30, 'Fast', 12], [13, 'Fast', 12], [1, 'Slow', 3], [4, 'Slow', 3], [7, 'Normal', 6]])('sets the speed of the name when the name that a loop of %d a second reads as is picked', (perSecond, name, named) => {
    const t = open(perSecond)
    expect(t.pace.shown!.text).toBe(name)
    t.pace.pick(name)
    expect(t.player.perSecond).toBe(named)
    expect(t.kept).toEqual([{ loopPerSecond: named }])
    expect(t.pace.shown).toMatchObject({ text: name, hidden: false })
    expect(t.speed.value).toBe(String(named))
  })

  it('goes from one unnamed speed to another without a name being chosen', () => {
    const t = open(30)
    t.speed.pick('20 fps')
    expect(t.player.perSecond).toBe(20)
    expect(t.pace.shown).toMatchObject({ text: 'Fast', hidden: true })
    t.speed.pick('2 fps')
    expect(t.pace.shown).toMatchObject({ text: 'Slow', hidden: true })
    expect(listed(t.pace)).toEqual(['Slow', 'Normal', 'Fast'])
    t.speed.pick('6 fps')
    expect(t.pace.shown).toMatchObject({ text: 'Normal', hidden: false })
  })
})
