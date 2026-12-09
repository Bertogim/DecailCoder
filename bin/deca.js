#!/usr/bin/env node
// ---------------------------------------------------------------------------
// deca.js — punto de entrada.  Uso:  node bin/deca.js [--theme=nord] [--256]
// ---------------------------------------------------------------------------

import { App } from '../src/app.js'

const args = process.argv.slice(2)

if (args.includes('--help') || args.includes('-h')) {
  console.log(`
decail — terminal UI for coding agents

usage:
  node bin/deca.js [options]

options:
  --theme=<name>     initial theme (decail, nord, dracula, gruvbox, light)
  --256              force the 256-color palette
  -h, --help         this help
`)
  process.exit(0)
}

const app = new App({
  out: process.stdout,
  stdin: process.stdin,
  args,
  use256: args.includes('--256'),
})

app
  .start()
  .catch((err) => {
    app.destroy()
    console.error('could not start decail:', err)
    process.exit(1)
  })

// cierra limpio con ctrl+c
process.on('SIGINT', () => app.quit())
process.on('SIGTERM', () => app.quit())

// si la salida se cierra (pipe cerrado) salimos
process.stdout.on('error', (err) => {
  if (err.code === 'EPIPE') process.exit(0)
})