import { colorAt } from '../core/colors'
import { FLASH_MINUTES, type SatelliteBand } from '../core/satellite'
import { BANDS, FLASH_HELP, SATELLITE_PALETTES, satelliteEnds, valueRange } from '../core/satellite-colors'
import type { ViewSettings } from '../shared/api'
import { make } from './dom'

const CHOICES = [null, 'IR', 'VAPOR', 'VISIBLE'] as const satisfies readonly (SatelliteBand | null)[]

export interface LayersDeps {
  satellite(band: SatelliteBand | null): void
  lightning(on: boolean): void
}

/** What lies beneath the radar on every map, and what goes on top. */
export function createLayersMenu({ satellite, lightning }: LayersDeps): (view: ViewSettings) => void {
  const menu = document.querySelector<HTMLElement>('#layers')!
  const group = (title: string, ...buttons: HTMLElement[]) => {
    const box = make('div')
    box.setAttribute('role', 'group')
    box.setAttribute('aria-label', title)
    box.append(make('h2', title), ...buttons)
    return box
  }
  const bands = CHOICES.map((band) => {
    const button = make('button', '', `satellite-${band ?? 'OFF'}`)
    button.addEventListener('click', () => satellite(band))
    return { band, button }
  })
  const bar = make('canvas')
  Object.assign(bar, { width: 160, height: 5 })
  const [low, high] = [make('span'), make('span')]
  const scale = make('div')
  scale.className = 'scale'
  scale.append(low, bar, high)
  const help = make('p', '', 'satellite-help')
  const flashes = make('button', 'Lightning', 'lightning')
  const flashHelp = make('p', `${FLASH_HELP} Each mark stays for ${FLASH_MINUTES} minutes.`)
  menu.append(group('Satellite, beneath the radar', ...bands.map((b) => b.button)), scale, help, group('On top', flashes), flashHelp)

  let isOn = false
  flashes.addEventListener('click', () => lightning(!isOn))

  return (view) => {
    isOn = view.lightning
    for (const { band, button } of bands) {
      button.textContent = band ? BANDS[band][view.simple ? 'plain' : 'name'] : 'Off'
      button.setAttribute('aria-pressed', String(band === view.satellite))
    }
    flashes.setAttribute('aria-pressed', String(isOn))
    flashHelp.hidden = !isOn
    scale.hidden = help.hidden = !view.satellite
    if (!view.satellite) return
    help.textContent = `${BANDS[view.satellite].help} Picture: NOAA GOES. The colors are Hookline's own.`
    ;[low.textContent, high.textContent] = satelliteEnds(view.satellite)
    const [from, to] = valueRange(view.satellite)
    const ctx = bar.getContext('2d')!
    for (let x = 0; x < bar.width; x++) {
      ctx.fillStyle = `rgb(${colorAt(SATELLITE_PALETTES[view.satellite], from + ((to - from) * x) / (bar.width - 1)).join(' ')})`
      ctx.fillRect(x, 0, 1, bar.height)
    }
  }
}
