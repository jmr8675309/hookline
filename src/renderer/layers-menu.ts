import type { Palette } from '../core/colors'
import { slotInfo } from '../core/palettes'
import { FLASH_MINUTES, type SatelliteBand } from '../core/satellite'
import { BANDS, FLASH_HELP, SATELLITE_PALETTES } from '../core/satellite-colors'
import type { ViewSettings } from '../shared/api'
import { make } from './dom'
import { drawScale, makeScale } from './legend'

const CHOICES = [null, 'IR', 'VAPOR', 'VISIBLE'] as const satisfies readonly (SatelliteBand | null)[]

export interface LayersDeps {
  satellite(band: SatelliteBand | null): void
  lightning(on: boolean): void
  tropical(on: boolean): void
  buoys(on: boolean): void
  /** The colors that a satellite picture has now. Left out: the ones Hookline starts with. */
  palette?: (band: SatelliteBand) => Palette
}

/** What lies beneath the radar on every map, and what goes on top. Call the result again when the satellite colors change. */
export function createLayersMenu({ satellite, lightning, tropical, buoys, palette = (band) => SATELLITE_PALETTES[band] }: LayersDeps): (view: ViewSettings) => void {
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
  // The same bar as on a map, so that both always show a palette the same way.
  const scale = makeScale('satellite')
  const help = make('p', '', 'satellite-help')
  const flashes = make('button', 'Lightning', 'lightning')
  const flashHelp = make('p', `${FLASH_HELP} Each mark stays for ${FLASH_MINUTES} minutes.`)
  const hurricanes = make('button', 'Hurricanes', 'tropical')
  /** What there is now. The hurricane panel writes it. */
  const now = make('div', '', 'tropical-now')
  const stations = make('button', 'Buoys', 'buoys')
  /** The buoy panel writes it. */
  const readings = make('p', '', 'buoys-now')
  menu.append(group('Satellite, beneath the radar', ...bands.map((b) => b.button)), scale, help, group('On top', flashes, flashHelp, hurricanes, now, stations, readings))

  // Each of these is on or off by itself, unlike the satellite pictures, of which there is one at a time.
  for (const button of [flashes, hurricanes, stations]) button.classList.add('switch')

  let isOn = false
  let withHurricanes = false
  let withBuoys = false
  flashes.addEventListener('click', () => lightning(!isOn))
  hurricanes.addEventListener('click', () => tropical(!withHurricanes))
  stations.addEventListener('click', () => buoys(!withBuoys))

  return (view) => {
    isOn = view.lightning
    withHurricanes = view.tropical
    hurricanes.setAttribute('aria-pressed', String(withHurricanes))
    withBuoys = view.buoys
    stations.setAttribute('aria-pressed', String(withBuoys))
    for (const { band, button } of bands) {
      button.textContent = band ? BANDS[band][view.simple ? 'plain' : 'name'] : 'Off'
      button.setAttribute('aria-pressed', String(band === view.satellite))
    }
    flashes.setAttribute('aria-pressed', String(isOn))
    flashHelp.hidden = !isOn
    scale.hidden = help.hidden = !view.satellite
    if (!view.satellite) return
    const shown = palette(view.satellite)
    // The usual help names the colors Hookline starts with. With other colors it must not.
    const usual = shown === SATELLITE_PALETTES[view.satellite]
    const { help: words, helpOtherColors } = BANDS[view.satellite]
    help.textContent = `${usual ? words : helpOtherColors} Picture: NOAA GOES. The colors are ${usual ? "Hookline's own" : 'your own choice'}.`
    drawScale(scale, slotInfo(`sat-${view.satellite}`), shown, view.simple)
  }
}
