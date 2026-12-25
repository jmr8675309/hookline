import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readJson, updateJson, writeJson } from '../src/main/store'

let dir: string
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'hookline-store-test-')) })
afterEach(() => rm(dir, { recursive: true, force: true }))

describe('store', () => {
  it('reads back what it wrote, creating the folder', async () => {
    const path = join(dir, 'new', 'settings.json')
    await writeJson(path, { lastSite: 'KTLX' })
    expect(await readJson(path)).toEqual({ lastSite: 'KTLX' })
  })

  it('gives null for a missing or damaged file', async () => {
    const path = join(dir, 'settings.json')
    expect(await readJson(path)).toBeNull()
    await writeFile(path, '{"lastSite": "KT')
    expect(await readJson(path)).toBeNull()
  })

  it('keeps the last of several overlapping writes and leaves nothing behind', async () => {
    const path = join(dir, 'settings.json')
    for (let round = 0; round < 40; round++) {
      await Promise.all([1, 2, 3].map((n) => writeJson(path, { round, n })))
      expect(await readJson(path)).toEqual({ round, n: 3 })
    }
    expect(await readdir(dir)).toEqual(['settings.json'])
  })

  it('changes one entry and keeps the others, also when changes overlap or the file is damaged', async () => {
    const path = join(dir, 'settings.json')
    await Promise.all([updateJson(path, { disclaimerAccepted: true }), updateJson(path, { lastSite: 'KTLX' }), updateJson(path, { lastSite: 'KBOX' })])
    expect(await readJson(path)).toEqual({ disclaimerAccepted: true, lastSite: 'KBOX' })
    await writeFile(path, '{"lastSite": "KT')
    await updateJson(path, { lastSite: 'KTLX' })
    expect(await readJson(path)).toEqual({ lastSite: 'KTLX' })
  })

  it('still writes after an earlier write failed', async () => {
    const path = join(dir, 'settings.json')
    const loop: { self?: unknown } = {}
    loop.self = loop
    await expect(writeJson(path, loop)).rejects.toThrow()
    await writeJson(path, { ok: true })
    expect(await readJson(path)).toEqual({ ok: true })
  })
})
