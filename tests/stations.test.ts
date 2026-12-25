import { describe, expect, it } from 'vitest'
import { loadSites } from '../src/main/feeds/stations'

const list = { features: [{ geometry: { coordinates: [-97.27775, 35.33305] }, properties: { id: 'KTLX', name: 'Norman', stationType: 'WSR-88D', elevation: { value: 369.72 } } }] }

function setup(reply: () => Response, saved: unknown = null) {
  const files = { saved }
  const inits: RequestInit[] = []
  const fetch = (async (_url: string, init: RequestInit) => { inits.push(init); return reply() }) as unknown as typeof globalThis.fetch
  const load = () => loadSites({ fetch, read: async () => files.saved, save: async (json) => void (files.saved = json) })
  return { load, files, inits }
}

describe('loadSites', () => {
  it('refuses redirects, identifies itself generically and has a time limit', async () => {
    const t = setup(() => Response.json(list))
    expect((await t.load()).map((s) => s.id)).toEqual(['KTLX'])
    expect(t.inits[0]).toMatchObject({ redirect: 'error', headers: { 'user-agent': 'hookline' } })
    expect(t.inits[0]!.signal).toBeInstanceOf(AbortSignal)
  })

  it('saves the list, and uses the saved one when the request fails', async () => {
    const t = setup(() => Response.json(list))
    await t.load()
    expect(t.files.saved).toEqual(list)
    const offline = setup(() => new Response(null, { status: 503 }), t.files.saved)
    expect((await offline.load()).map((s) => s.id)).toEqual(['KTLX'])
  })

  it('finds the airport radars in a list that an older version saved', async () => {
    const [first] = list.features
    const airport = { ...first, properties: { ...first!.properties, id: 'TOKC', stationType: 'TDWR' } }
    const offline = setup(() => new Response(null, { status: 503 }), { features: [first, airport] })
    expect((await offline.load()).map((s) => s.id)).toEqual(['KTLX', 'TOKC'])
  })

  it('fails when there is no list at all, and never saves an empty one', async () => {
    await expect(setup(() => new Response(null, { status: 503 })).load()).rejects.toThrow('503')
    const empty = setup(() => Response.json({ features: [] }), list)
    expect(await empty.load()).toHaveLength(1)
    expect(empty.files.saved).toBe(list)
  })
})

it('a list that cannot be saved is still used', async () => {
  const fetch = (async () => Response.json(list)) as unknown as typeof globalThis.fetch
  const sites = await loadSites({ fetch, read: async () => null, save: async () => { throw new Error('disk full') } })
  expect(sites).toHaveLength(1)
})
