import { spawnSync } from 'node:child_process'

const run = (modulePath, args) => {
  const result = spawnSync(process.execPath, [modulePath, ...args], { stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}

run('node_modules/typescript/bin/tsc', ['-b'])
run('node_modules/vite/bin/vite.js', ['build'])
