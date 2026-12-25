import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'

const power = vi.hoisted(() => ({ fails: false }))
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>()
  return {
    ...fs,
    writeFile: async (path: string, text: string) => {
      await fs.writeFile(path, power.fails ? text.slice(0, text.length / 2) : text)
      if (power.fails) throw new Error('The power went out')
    },
  }
})

it('keeps the old file whole when a write stops halfway', async () => {
  const { writeJson } = await import('../src/main/store')
  const dir = await mkdtemp(join(tmpdir(), 'hookline-store-test-'))
  const path = join(dir, 'settings.json')
  await writeJson(path, { lastSite: 'KTLX' })
  power.fails = true
  await expect(writeJson(path, { lastSite: 'KVNX' })).rejects.toThrow(/power/)
  expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ lastSite: 'KTLX' })
  await rm(dir, { recursive: true, force: true })
})
