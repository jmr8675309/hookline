import { clockTime } from '../core/format'
import { LOOP_HOLDS_S, LOOP_PER_SECOND, LOOP_SPEEDS } from '../shared/kept'
import { LENGTHS, type Player, type PlayerChoice } from './player'

function span(ms: number): string {
  const minutes = Math.round(ms / 60_000)
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

/** The named speed that is nearest to a speed, for the simple view. Nearest by ratio: twice as fast is as far off as half as fast. */
export function nearestSpeed(perSecond: number): number {
  const off = (named: number) => Math.abs(Math.log(named / perSecond))
  return LOOP_SPEEDS.map(([, named]) => named).reduce((best, named) => (off(named) < off(best) ? named : best))
}

/** Play controls and a time line. Each mark is one scan, placed by its time, so gaps in the data show. `chose` hears what the user picks, so that it can be kept. `utc`: whether times are written in UTC now. */
export function createLoopBar(bar: HTMLElement, player: () => Player, chose: (choice: Partial<PlayerChoice>) => void = () => {}, utc: () => boolean = () => false): () => void {
  const part = <T extends HTMLElement>(name: string) => bar.querySelector<T>(`[data-testid="loop-${name}"]`)!
  const [play, track, note, live] = [part<HTMLButtonElement>('play'), part('track'), part('note'), part<HTMLButtonElement>('live')]
  const [length, speed, hold, pace] = [part<HTMLSelectElement>('length'), part<HTMLSelectElement>('speed'), part<HTMLSelectElement>('hold'), part<HTMLSelectElement>('pace')]
  length.append(...LENGTHS.map((n) => new Option(`${n} scans`, String(n))))
  // The full view sets the speed as a number, and how long the newest scan stays. The simple view has three speeds by name. Only one of the two speed menus is in sight.
  for (let n = LOOP_PER_SECOND.least; n <= LOOP_PER_SECOND.most; n++) speed.append(new Option(`${n} fps`, String(n)))
  hold.append(...LOOP_HOLDS_S.map((seconds) => new Option(`hold ${seconds} s`, String(seconds))))
  const names = LOOP_SPEEDS.map(([name, n]) => new Option(name, String(n)))
  pace.append(...names)
  // Stands for a speed that has no name. It is not in the list, and reads as the nearer name while it is the choice.
  // The name itself is then not the chosen option, so picking it tells of a change: "Fast" sets the speed of Fast, also when a faster loop reads "Fast".
  const unnamed = new Option()
  unnamed.hidden = true
  /** The speed that the stand-in is in the menu for. Null while a name is chosen: it is taken out then, because a letter key picks by the word, also an option that is not in sight. */
  let standsFor: number | null = null
  const standFor = (perSecond: number | null) => {
    if (perSecond === standsFor) return
    standsFor = perSecond
    unnamed.remove()
    if (perSecond === null) return
    unnamed.text = LOOP_SPEEDS.find(([, named]) => named === nearestSpeed(perSecond))![0]
    unnamed.value = String(perSecond)
    // Where its speed belongs among the names, which go from slow to fast. So the arrow keys on the closed menu, where they change it, go to the next slower and the next faster name.
    pace.insertBefore(unnamed, names[LOOP_SPEEDS.findIndex(([, named]) => named > perSecond)] ?? null)
  }
  /** A speed between two names shows as the nearer name. */
  const showChoice = () => {
    const p = player()
    speed.value = String(p.perSecond)
    hold.value = String(p.holdS)
    standFor(nearestSpeed(p.perSecond) === p.perSecond ? null : p.perSecond)
    pace.value = String(p.perSecond)
  }
  showChoice()
  length.value = String(player().count)

  play.addEventListener('click', () => player().toggle())
  live.addEventListener('click', () => player().goLive())
  length.addEventListener('change', () => {
    player().setCount(Number(length.value))
    chose({ loopScans: Number(length.value) })
  })
  const setSpeed = (perSecond: number) => {
    player().perSecond = perSecond
    chose({ loopPerSecond: perSecond })
    showChoice()
  }
  speed.addEventListener('change', () => setSpeed(Number(speed.value)))
  pace.addEventListener('change', () => setSpeed(Number(pace.value)))
  hold.addEventListener('change', () => {
    player().holdS = Number(hold.value)
    chose({ loopHoldS: player().holdS })
  })

  /** Where each scan sits on the line, from 0 to 1. */
  const places = () => {
    const { frames } = player()
    const first = frames[0]?.startMs ?? 0
    const whole = (frames.at(-1)?.startMs ?? 0) - first
    return frames.map((f) => ({ f, x: whole > 0 ? (f.startMs - first) / whole : 1 }))
  }
  const pickAt = (e: PointerEvent) => {
    const box = track.getBoundingClientRect()
    const x = (e.clientX - box.left) / box.width
    const nearest = places().filter(({ f }) => f.state !== 'broken').sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x))[0]
    if (nearest && nearest.f.id !== player().at) player().goTo(nearest.f.id)
  }
  track.addEventListener('pointerdown', (e) => {
    track.setPointerCapture(e.pointerId)
    pickAt(e)
  })
  track.addEventListener('pointermove', (e) => track.hasPointerCapture(e.pointerId) && pickAt(e))
  track.addEventListener('keydown', (e) => {
    const by = e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : 0
    if (!by) return
    e.preventDefault()
    player().step(by)
  })
  addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]') || e.ctrlKey || e.altKey || e.metaKey) return
    // Whoever moves through the page with the keyboard uses Space to press buttons. This goes by what has the focus now, which a menu that the mouse was used on has just let go of.
    if (e.key === ' ' && !document.activeElement?.matches(':is(button, input):focus-visible, select')) {
      e.preventDefault()
      if (!e.repeat) player().toggle()
    } else if (e.key === ',') player().step(-1)
    else if (e.key === '.') player().step(1)
  })

  return () => {
    const p = player()
    const marks = places()
    while (track.children.length > marks.length) track.lastChild!.remove()
    while (track.children.length < marks.length) track.append(document.createElement('i'))
    marks.forEach(({ f, x }, i) => {
      const mark = track.children[i] as HTMLElement
      mark.style.left = `${(x * 100).toFixed(2)}%`
      mark.dataset['state'] = p.stateOf(f)
      mark.classList.toggle('here', f.id === p.at)
    })
    const here = p.frames.find((f) => f.id === p.at)
    track.setAttribute('aria-valuemin', '1')
    track.setAttribute('aria-valuemax', String(Math.max(1, marks.length)))
    track.setAttribute('aria-valuenow', String(here ? p.frames.indexOf(here) + 1 : 1))
    track.setAttribute('aria-valuetext', here ? clockTime(here.startMs, Date.now(), { utc: utc() }) : 'Newest scan')
    play.textContent = p.playing ? 'Pause' : 'Play'
    showChoice()
    // With several maps a long loop would not fit in memory.
    for (const option of length.options) option.disabled = Number(option.value) > p.most
    length.value = String(p.count)
    const most = LENGTHS.findLast((n) => n <= p.most)
    length.title = most === LENGTHS.at(-1) ? '' : `With this many maps a loop holds up to ${most} scans`
    play.disabled = p.at === null
    live.disabled = p.following
    const waiting = p.frames.filter((f) => p.stateOf(f) === 'waiting').length
    const broken = p.frames.filter((f) => f.state === 'broken').length
    const total = p.frames.length
    note.textContent = total === 0 ? (p.finding ? 'Finding past scans' : '')
      : waiting > 0 ? `Loaded ${total - waiting} of ${total}`
      : `${span(p.frames.at(-1)!.startMs - p.frames[0]!.startMs)}${broken ? `, ${broken} missing` : ''}`
  }
}
