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
  menu: Part | null = null
  constructor(public text = '', public value = '') {}
  remove() { this.menu?.take(this) }
}
class Part {
  options: Choice[] = []
  private chosen: Choice | undefined
  private listeners: { type: string; listener: () => void }[] = []
  append(...options: Choice[]) {
    for (const option of options) {
      option.remove()
      option.menu = this
      this.options.push(option)
    }
    this.chosen ??= this.options[0]
  }
  insertBefore(option: Choice, before: Choice | null) {
    option.remove()
    option.menu = this
    this.options.splice(before ? this.options.indexOf(before) : this.options.length, 0, option)
    this.chosen ??= this.options[0]
  }
  take(option: Choice) {
    this.options = this.options.filter((o) => o !== option)
    option.menu = null
    if (this.chosen === option) this.chosen = this.options[0]
  }
  get value(): string { return this.chosen?.value ?? '' }
  set value(value: string) { this.chosen = this.options.find((o) => o.value === value) }
  get shown(): Choice | undefined { return this.chosen }
  addEventListener(type: string, listener: () => void) { this.listeners.push({ type, listener }) }
  private choose(option: Choice | undefined): void {
    if (!option || option === this.chosen) return
    this.chosen = option
    for (const l of this.listeners) if (l.type === 'change') l.listener()
  }
  /** What a click on an option of the open list does. */
  pick(text: string): void {
    const option = this.options.find((o) => o.text === text && !o.hidden)
    if (!option) throw new Error(`No "${text}" in the list`)
    this.choose(option)
  }
  /** What a letter key does on the closed menu that has the focus: the next option whose word begins with it, also one that is not in sight. Seen in Electron 45 (Chrome 156) on Windows. */
  press(letter: string): void {
    const from = this.chosen ? this.options.indexOf(this.chosen) : -1
    this.choose([...this.options.slice(from + 1), ...this.options.slice(0, from + 1)].find((o) => o.text.toLowerCase().startsWith(letter)))
  }
  /** What an arrow key does on the closed menu that has the focus, on Windows: the option above or below that is in sight, when there is one. */
  arrow(key: 'up' | 'down'): void {
    const from = this.chosen ? this.options.indexOf(this.chosen) : -1
    this.choose(key === 'up' ? this.options.slice(0, from).findLast((o) => !o.hidden) : this.options.slice(from + 1).find((o) => !o.hidden))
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

  it.each([[17, 'f', 12], [30, 'f', 12], [1, 's', 3], [4, 's', 3], [5, 'n', 6], [7, 'n', 6]])('stays at the speed of the name when a loop of %d a second gets the letter %s again and again', (perSecond, letter, named) => {
    const t = open(perSecond)
    for (let times = 0; times < 3; times++) {
      t.pace.press(letter)
      expect(t.player.perSecond).toBe(named)
    }
    expect(t.kept).toEqual([{ loopPerSecond: named }])
  })

  it('has no option out of sight while a name is chosen, so that no key can pick one', () => {
    for (const [, named] of LOOP_SPEEDS) expect(open(named).pace.options.map((o) => o.hidden)).toEqual([false, false, false])
    const t = open(17)
    expect(t.pace.options.map((o) => o.text)).toEqual(['Slow', 'Normal', 'Fast', 'Fast'])
    t.pace.pick('Slow')
    expect(t.pace.options.map((o) => o.text)).toEqual(['Slow', 'Normal', 'Fast'])
    t.speed.pick('17 fps')
    expect(t.pace.shown).toMatchObject({ text: 'Fast', value: '17', hidden: true })
  })

  it.each([[1, 1, 3], [2, 2, 3], [4, 3, 6], [5, 3, 6], [7, 6, 12], [11, 6, 12], [17, 12, 17], [30, 12, 30]])('goes from %d a second up to the next slower name (%d) and down to the next faster one (%d), where there is one', (perSecond, slower, faster) => {
    for (const [key, named] of [['up', slower], ['down', faster]] as const) {
      const t = open(perSecond)
      t.pace.arrow(key)
      expect(t.player.perSecond, key).toBe(named)
      expect(t.kept, key).toEqual(named === perSecond ? [] : [{ loopPerSecond: named }])
      expect(listed(t.pace), key).toEqual(['Slow', 'Normal', 'Fast'])
    }
  })

  it('keeps the arrows of a named speed as they were', () => {
    const t = open(6)
    t.pace.arrow('down')
    expect(t.player.perSecond).toBe(12)
    t.pace.arrow('down')
    t.pace.arrow('up')
    t.pace.arrow('up')
    expect(t.player.perSecond).toBe(3)
    expect(t.kept.map((k) => k.loopPerSecond)).toEqual([12, 6, 3])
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
