// `npm run dev`: the web app and the case service (services/api) together, stopped together with Ctrl+C.
// Skips the case service if something already answers on its port, or if `uv` isn't installed.
import { spawn, spawnSync } from 'node:child_process'
import net from 'node:net'
import { fileURLToPath } from 'node:url'

const web = fileURLToPath(new URL('..', import.meta.url))
const api = fileURLToPath(new URL('../../../services/api', import.meta.url))
const API_PORT = 8000
const children = []

const portInUse = (port) =>
  new Promise((resolve) => {
    const s = net.connect(port, '127.0.0.1')
    s.once('connect', () => (s.destroy(), resolve(true)))
    s.once('error', () => resolve(false))
  })

function run(name, cmd, args, cwd) {
  const child = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
  const tag = `[${name}] `
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (d) => process.stdout.write(d.toString().replace(/^(?=.)/gm, tag)))
  }
  child.on('exit', (code) => {
    if (code && !stopping) console.log(`${tag}stopped (exit ${code})`)
    if (name === 'web') stop() // the web app is the main process; the API alone is no use
  })
  children.push(child)
}

let stopping = false
function stop() {
  if (stopping) return
  stopping = true
  for (const c of children) c.kill('SIGTERM')
  process.exit(0)
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)

if (await portInUse(API_PORT)) {
  console.log(`[api] already running on port ${API_PORT}, using it`)
} else if (spawnSync('uv', ['--version']).error) {
  console.log('[api] not started: install uv (https://docs.astral.sh/uv/) to create and save cases. The demo case still works.')
} else {
  run('api', 'uv', ['run', 'uvicorn', 'trustory_api.app:app', '--port', String(API_PORT)], api)
}
run('web', fileURLToPath(new URL('../node_modules/.bin/vite', import.meta.url)), process.argv.slice(2), web)
