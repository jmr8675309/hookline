/** Weather buoys and coastal stations, from NOAA's National Data Buoy Center. */
import { readReports, readStations } from '../../core/buoys'
import { request, type FeedOptions } from './bucket'

const HOST = 'https://www.ndbc.noaa.gov'
const TIMEOUT_MS = 20_000

const text = (path: string, options: FeedOptions) => request(new URL(path, HOST), TIMEOUT_MS, options, (reply) => reply.text())

/** The newest report of every station. */
export async function fetchNewest(options: FeedOptions = {}) {
  const reports = readReports(await text('/data/latest_obs/latest_obs.txt', options))
  if (reports.length === 0) throw new Error('The buoy file is empty')
  return reports
}

/** Every report that was made in one hour of the day, in UTC. Until this hour has any, the file still holds those of yesterday. */
export const fetchHour = async (hour: number, options: FeedOptions = {}) => readReports(await text(`/data/hourly2/hour_${String(hour).padStart(2, '0')}.txt`, options))

export const fetchStations = async (options: FeedOptions = {}) => readStations(await text('/activestations.xml', options))
