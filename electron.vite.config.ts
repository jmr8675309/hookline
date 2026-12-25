import { defineConfig } from 'electron-vite'

export default defineConfig({
  // Without this, the built file names the folders of the computer it was built on.
  main: { build: { rollupOptions: { experimental: { attachDebugInfo: 'none' } } } },
  // A sandboxed preload script has to be CommonJS.
  preload: { build: { rollupOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs' } } } },
  // DISCLAIMER.md is outside the page's own folder.
  renderer: { worker: { format: 'es' }, server: { fs: { allow: [import.meta.dirname] } } },
})
