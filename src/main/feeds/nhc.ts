/** Active hurricanes and tropical storms, from the National Hurricane Center. */
import { inflateRawSync } from 'node:zlib'
import { FORECAST_FILE, parseStormList, readForecast, type Forecast, type ForecastFile } from '../../core/tropical'
import { readZip } from '../../core/zip'
import { request, type FeedOptions } from './bucket'

const LIST = new URL('https://www.nhc.noaa.gov/CurrentStorms.json')
const TIMEOUT_MS = 20_000
/** A forecast is about 40 kB. */
const MAX_ZIP_BYTES = 5_000_000
const MAX_FILES_BYTES = 20_000_000

export const fetchStormList = (options: FeedOptions = {}) => request(LIST, TIMEOUT_MS, options, async (reply) => parseStormList(await reply.json()))

export async function fetchForecast(file: ForecastFile, options: FeedOptions = {}): Promise<Forecast> {
  const zip = await request(new URL(file.url), TIMEOUT_MS, options, async (reply) => {
    if (Number(reply.headers.get('content-length') ?? 0) > MAX_ZIP_BYTES) throw new Error('The forecast is too large')
    return new Uint8Array(await reply.arrayBuffer())
  })
  if (zip.length > MAX_ZIP_BYTES) throw new Error('The forecast is too large')
  return unpackForecast(zip, file)
}

export function unpackForecast(zip: Uint8Array, about: { advisory: string; issuedMs: number }): Forecast {
  const inflate = (packed: Uint8Array, size: number) => new Uint8Array(inflateRawSync(packed, { maxOutputLength: Math.max(1, size) }))
  return readForecast(readZip(zip, inflate, (name) => FORECAST_FILE.test(name), MAX_FILES_BYTES), about)
}
