import { defineConfig } from '@playwright/test'

export default defineConfig({ testDir: 'e2e', globalSetup: './e2e/profiles.ts', timeout: 40_000, workers: 2, fullyParallel: true, reporter: 'line' })
