import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { builtinModules } from 'node:module'

const root = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(root, '..')

const shared = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  sourcemap: false,
  logLevel: 'info',
  alias: {
    '@shared': path.join(projectRoot, 'shared')
  },
  external: ['electron', 'electron-updater', ...builtinModules, ...builtinModules.map((m) => `node:${m}`)]
}

await build({
  ...shared,
  entryPoints: [path.join(projectRoot, 'electron/main.ts')],
  outfile: path.join(projectRoot, 'dist-electron/main.js')
})

await build({
  ...shared,
  entryPoints: [path.join(projectRoot, 'electron/preload.ts')],
  outfile: path.join(projectRoot, 'dist-electron/preload.js')
})

console.log('[build-main] main.js / preload.js 构建完成')
