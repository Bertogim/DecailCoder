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
//
// `backend __serve__` is the hidden one: that is what the daemon runs.
// ---------------------------------------------------------------------------

import { App } from '../src/app.js'
import { Backend } from '../src/backend/index.js'
import { BackendServer } from '../src/backend/server.js'
import { BackendClient } from '../src/backend/client.js'
import { daemonPaths, ensureDaemon, stopDaemon, statusDaemon } from '../src/backend/daemon.js'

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

  console.log(`usage: node bin/deca.js backend start|stop|status`)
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