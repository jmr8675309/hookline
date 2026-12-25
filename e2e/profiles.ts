import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Keeps the profiles of one test run in one folder, and removes it at the end. Each profile takes about 16 MB. */
export default async function profiles(): Promise<() => Promise<void>> {
  const root = await mkdtemp(join(tmpdir(), 'hookline-e2e-'))
  process.env['HOOKLINE_E2E_PROFILES'] = root
  return () => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}
