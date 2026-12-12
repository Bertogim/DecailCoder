#!/usr/bin/env node
// ---------------------------------------------------------------------------
// deca.js — entry point. Usage:
//
//   node bin/deca.js                     the terminal frontend (starts the
//                                        backend in the background if needed)
//   node bin/deca.js --theme=nord        with another initial theme
//   node bin/deca.js backend start       starts the background backend
//   node bin/deca.js backend stop        stops it (the state dies with it)
//   node bin/deca.js backend status      is it up? who answers?
//   node bin/deca.js backend settings    shows the settings of the backend
//   node bin/deca.js backend settings logs true|false
//                                        raw audit of every message on disk
//
// `backend __serve__` is the hidden one: that is what the daemon runs.
// ---------------------------------------------------------------------------

import { App } from '../src/app.js'
import { Backend } from '../src/backend/index.js'
import { BackendServer } from '../src/backend/server.js'
import { BackendClient } from '../src/backend/client.js'
import { rawLogDir } from '../src/backend/rawlog.js'
import { daemonPaths, ensureDaemon, stopDaemon, statusDaemon } from '../src/backend/daemon.js'
import { backendSettings, setBackendSetting } from '../src/state/config.js'

/** The settings that can be changed today from the command line */
const SETTINGS_READ = ['logs']

/** What the raw audit says when it is turned on (and it goes already to work) */
const rawAviso = () => `raw audit on — every request to the model will leave its files in ${rawLogDir()}`

const args = process.argv.slice(2)

if (args[0] === 'backend') {
  runBackend(args.slice(1))
} else if (args.includes('--help') || args.includes('-h')) {
  console.log(`
decail — terminal UI for coding agents

usage:
  node bin/deca.js [options]          start the terminal frontend
  node bin/deca.js backend start      start the background backend
  node bin/deca.js backend stop       stop the background backend
  node bin/deca.js backend status     is the backend up?
  node bin/deca.js backend settings   settings of the backend (logs: raw audit)

options:
  --theme=<name>     initial theme (decail, nord, dracula, gruvbox, light)
  --256              force the 256-color palette
  -h, --help         this help
  `)
  process.exit(0)
} else {
  startFrontend(args)
}

// ---------------------------------------------------------------------------
// the backend as a background service
// ---------------------------------------------------------------------------

function runBackend(rest) {
  const what = rest[0]

  if (what === 'start') {
    ensureDaemon().then((r) => {
      if (!r.ok) {
        console.error(`could not start the backend: ${r.reason}`)
        process.exit(1)
      }
      console.log(
        r.started
          ? `backend started in the background (pid ${r.pid})`
          : `the backend was already running (pid ${r.pid})`,
      )
    })
    return
  }

  if (what === 'stop') {
    stopDaemon().then((r) => {
      console.log(r.ok ? 'backend stopped' : r.reason)
    })
    return
  }

  if (what === 'status') {
    statusDaemon().then((s) => {
      if (s.ok) console.log(`backend running (pid ${s.pid}) — socket ${s.socket}`)
      else console.log(`backend not running — socket ${s.socket}`)
    })
    return
  }

  if (what === 'settings') {
    // the settings of the backend live in config.json: with nothing, they are
    // read; with <setting> <value>, that one is saved and read again
    const key = rest[1]
    const value = rest[2]
    if (!key) {
      const set = backendSettings()
      for (const [k, v] of Object.entries(set)) console.log(`${k} = ${v}`)
      return
    }
    if (!SETTINGS_READ.includes(key)) {
      console.error(`unknown setting: ${key} (today: ${SETTINGS_READ.join(', ')})`)
      process.exit(1)
    }
    if (value === undefined) {
      console.log(`${key} = ${backendSettings()[key]}`)
      return
    }
    const on = /^(true|on|1|yes)$/i.test(value)
    const off = /^(false|off|0|no)$/i.test(value)
    if (!on && !off) {
      console.error(`the value of ${key} is true or false`)
      process.exit(1)
    }
    setBackendSetting(null, key, on)
    console.log(`${key} = ${backendSettings()[key]}`)
    console.log(on ? rawAviso() : 'raw audit off')
    return
  }

  if (what === '__serve__') {
    // the daemon itself, in the foreground: the frontend spawns it detached
    const backend = new Backend()
    backend.seed()
    const paths = daemonPaths()
    const server = new BackendServer({ backend, socketPath: paths.socket, exitOnClose: true })
    process.on('SIGTERM', () => server.close())
    process.on('SIGINT', () => server.close())
    server.listen().then(() => {
      console.log(`decail backend listening on ${paths.socket} (pid ${process.pid})`)
    })
    return
  }

  console.log(`usage: node bin/deca.js backend start|stop|status|settings`)
  process.exit(1)
}

// ---------------------------------------------------------------------------
// the terminal frontend
// ---------------------------------------------------------------------------

async function startFrontend(args) {
  // the backend goes to the background if there is none: it survives this
  // frontend and every other one can attach to the same state
  const daemon = await ensureDaemon()
  if (!daemon.ok) {
    console.error(`the backend did not come up: ${daemon.reason}`)
    process.exit(1)
  }

  const app = new App({
    out: process.stdout,
    stdin: process.stdin,
    args,
    backend: new BackendClient({ socketPath: daemonPaths().socket }),
  })

  app.start().catch((err) => {
    app.destroy()
    console.error('could not start decail:', err)
    process.exit(1)
  })

  // ^c closes the frontend: the backend KEEPS RUNNING (backend stop stops it)
  process.on('SIGINT', () => app.quit())
  process.on('SIGTERM', () => app.quit())

  process.stdout.on('error', (err) => {
    if (err.code === 'EPIPE') process.exit(0)
  })
}