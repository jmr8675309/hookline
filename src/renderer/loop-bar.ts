import { LOOP_SPEEDS } from '../shared/kept'
import { LENGTHS, type Player, type PlayerChoice } from './player'

const clockTime = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

function span(ms: number): string {
  const minutes = Math.round(ms / 60_000)
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

/** Play controls and a time line. Each mark is one scan, placed by its time, so gaps in the data show. `chose` hears what the user picks, so that it can be kept. */
export function createLoopBar(bar: HTMLElement, player: () => Player, chose: (choice: Partial<PlayerChoice>) => void = () => {}): () => void {
  const part = <T extends HTMLElement>(name: string) => bar.querySelector<T>(`[data-testid="loop-${name}"]`)!
  const [play, track, note, live] = [part<HTMLButtonElement>('play'), part('track'), part('note'), part<HTMLButtonElement>('live')]
  const [length, speed] = [part<HTMLSelectElement>('length'), part<HTMLSelectElement>('speed')]
  length.append(...LENGTHS.map((n) => new Option(`${n} scans`, String(n))))
  speed.append(...LOOP_SPEEDS.map(([name, n]) => new Option(name, String(n))))
  length.value = String(player().count)
  speed.value = String(player().perSecond)

  play.addEventListener('click', () => player().toggle())
  live.addEventListener('click', () => player().goLive())
  length.addEventListener('change', () => {
    player().setCount(Number(length.value))
    chose({ loopScans: Number(length.value) })
  })
  speed.addEventListener('change', () => {
    player().perSecond = Number(speed.value)
    chose({ loopPerSecond: player().perSecond })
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
    // Whoever moves through the page with the keyboard uses Space to press buttons.
    if (e.key === ' ' && !(e.target as Element).matches?.(':is(button, input):focus-visible, select')) {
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
    track.setAttribute('aria-valuetext', here ? clockTime(here.startMs) : 'Newest scan')
    play.textContent = p.playing ? 'Pause' : 'Play'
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
