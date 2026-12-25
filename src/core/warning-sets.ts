import { ALERT_KINDS, type AlertKind } from './alerts'

/** Outline colors for all kinds of warnings at once. */
export interface WarningSet {
  id: string
  name: string
  note: string
  colors: Record<AlertKind, string>
}

const usual = Object.fromEntries(ALERT_KINDS.map((k) => [k.kind, k.color])) as Record<AlertKind, string>

export const WARNING_SETS: readonly WarningSet[] = [
  { id: 'hookline', name: 'Hookline', note: 'The colors Hookline starts with.', colors: usual },
  {
    id: 'traditional', name: 'Traditional', note: 'Red, yellow and green for tornado, severe thunderstorm and flash flood, as many radar programs and television maps draw them. Several of these are close to the colors of rain and wind underneath.',
    colors: { tornado: '#ff3347', wind: '#ff7ad9', severe: '#ffd429', flash: '#35e05a', snow: '#8fd3ff', dust: '#d9a066', marine: '#ff9b3d', statement: '#c9d4da', flood: '#4f9e7f' },
  },
]
