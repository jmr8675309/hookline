import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

/** How many of the next reads fail as if another program held the file. */
const busy = vi.hoisted(() => ({ left: 0 }))
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>()
  return {
    ...fs,
    readFile: async (...args: Parameters<typeof fs.readFile>) => {
      if (busy.left > 0) {
        busy.left--
        throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' })
      }
      return fs.readFile(...args)
    },
  }
})

const all = { disclaimerAccepted: true, lastSite: 'KTLX', view: { simple: false, panes: 4 }, colors: { opacity: 0.5 } }
let dir: string
let path: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'hookline-store-test-'))
  path = join(dir, 'settings.json')
  await writeFile(path, JSON.stringify(all))
})
afterEach(async () => {
  busy.left = 0
  await rm(dir, { recursive: true, force: true })
})

it('keeps every other setting when the file cannot be read for a moment', async () => {
  const { updateJson } = await import('../src/main/store')
  busy.left = 2
  await updateJson(path, { lastSite: 'KFWS' })
  expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ ...all, lastSite: 'KFWS' })
})

it('writes nothing, and says so, when the file stays unreadable', async () => {
  const { updateJson } = await import('../src/main/store')
  busy.left = 100
  await expect(updateJson(path, { lastSite: 'KFWS' })).rejects.toThrow(/EBUSY/)
  busy.left = 0
  expect(JSON.parse(await readFile(path, 'utf8'))).toEqual(all)
  // The next change goes through as usual.
  await updateJson(path, { lastSite: 'KBOX' })
  expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ ...all, lastSite: 'KBOX' })
})

it('keeps a damaged file beside the new one', async () => {
  const { updateJson } = await import('../src/main/store')
  await writeFile(path, '{"lastSite": "KT')
  await updateJson(path, { lastSite: 'KTLX' })
  expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ lastSite: 'KTLX' })
  expect(await readFile(`${path}.bad`, 'utf8')).toBe('{"lastSite": "KT')
  expect((await readdir(dir)).sort()).toEqual(['settings.json', 'settings.json.bad'])
})

it('treats a file that holds a list or a word as damaged, and a missing one as empty', async () => {
  const { updateJson } = await import('../src/main/store')
  await writeFile(path, '[1, 2]')
  await updateJson(path, { lastSite: 'KTLX' })
  expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ lastSite: 'KTLX' })
  const fresh = join(dir, 'new', 'settings.json')
  await updateJson(fresh, { lastSite: 'KBOX' })
  expect(JSON.parse(await readFile(fresh, 'utf8'))).toEqual({ lastSite: 'KBOX' })
})

it('says that the file cannot be read, where taking it for empty would lose what is in it', async () => {
  const { readJson, readJsonSurely } = await import('../src/main/store')
  busy.left = 100
  expect(await readJson(path)).toBeNull()
  await expect(readJsonSurely(path)).rejects.toThrow(/EBUSY/)
  busy.left = 2
  expect(await readJsonSurely(path)).toEqual(all)
  await writeFile(path, '{"colors":')
  expect(await readJsonSurely(path)).toBeNull()
  expect(await readJsonSurely(join(dir, 'none.json'))).toBeNull()
})

it('tells when every write has reached the disk', async () => {
  const { settled, updateJson, writeJson } = await import('../src/main/store')
  const other = join(dir, 'other.json')
  void updateJson(path, { lastSite: 'KBOX' })
  void writeJson(other, { a: 1 })
  void updateJson(path, { lastSite: 'KOKX' })
  await settled()
  expect(JSON.parse(await readFile(path, 'utf8')).lastSite).toBe('KOKX')
  expect(JSON.parse(await readFile(other, 'utf8'))).toEqual({ a: 1 })
  await settled() // Nothing is waiting: it returns at once.
})
