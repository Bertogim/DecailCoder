// ---------------------------------------------------------------------------
// daemon.js — the lifecycle of the background backend: start, stop, status.
//
// The daemon is a plain detached node process that speaks the protocol of
// protocol.js over a UNIX socket. The frontend (or a hand) can start it, and
// it stays there when the frontend goes away: it only goes away when asked.
//
//   ~/.decail/decail.sock   the socket (DECAIL_SOCKET overrides it)
//   ~/.decail/decail.log    what the daemon prints (DECAIL_LOG overrides it)
// ---------------------------------------------------------------------------

import { spawn } from 'node:child_process'
import { connect } from 'node:net'
import { mkdirSync, openSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { LineCodec } from './protocol.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
/** bin/deca.js, three levels up from src/backend/ */
const ENTRY = path.resolve(HERE, '..', '..', 'bin', 'deca.js')

/** Where the socket and the log live (with a fallback when HOME is not writable) */
export function daemonPaths() {
  let dir = process.env.DECAIL_HOME || path.join(homedir() || tmpdir(), '.decail')
  try {
    mkdirSync(dir, { recursive: true })
  } catch {
    dir = path.join(tmpdir(), 'decail')
    mkdirSync(dir, { recursive: true })
  }
  return {
    dir,
    socket: process.env.DECAIL_SOCKET || path.join(dir, 'decail.sock'),
    log: process.env.DECAIL_LOG || path.join(dir, 'decail.log'),
  }
}

/** Asks the daemon who it is. Resolves {ok:false} when there is nobody.
   * It never touches the socket file: only the daemon itself may remove a
   * leftover one, when it is sure nobody answers it (see BackendServer). */
export function pingDaemon(timeoutMs = 1500) {
  return new Promise((resolve) => {
    const paths = daemonPaths()
    let settled = false
    const sock = connect(paths.socket)
    const done = (info) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        sock.destroy()
      } catch {
        /* already gone */
      }
      resolve(info)
    }
    const timer = setTimeout(() => done({ ok: false, reason: 'timeout' }), timeoutMs)
    // the daemon answers a hello on connect with a hello of its own
    const codec = new LineCodec((msg) => {
      if (msg && msg.t === 'hello') done({ ok: true, pid: msg.pid, socket: paths.socket })
    })
    sock.on('data', (chunk) => codec.push(chunk))
    sock.on('connect', () => sock.write(LineCodec.frame({ t: 'hello' })))
    sock.on('error', () => done({ ok: false, reason: 'no daemon' }))
  })
}

/**
 * Starts the daemon detached if there is none. The child keeps the event loop
 * alive on its own (the socket), so it survives this process going away.
 * @returns {Promise<{ok:boolean, pid?:number, started:boolean, reason?:string}>}
 */
export async function ensureDaemon(waitMs = 4000) {
  const alive = await pingDaemon()
  if (alive.ok) return { ok: true, pid: alive.pid, started: false }

  const paths = daemonPaths()
  let logFd
  try {
    logFd = openSync(paths.log, 'a')
  } catch {
    logFd = 'ignore'
  }
  const child = spawn(process.execPath, [ENTRY, 'backend', '__serve__'], {
    detached: true,
    stdio: ['ignore', logFd, logFd],
    cwd: process.cwd(),
    env: process.env,
  })
  child.unref()

  // wait for the socket to answer (the daemon prints into the log if it fails)
  const limit = Date.now() + waitMs
  while (Date.now() < limit) {
    const info = await pingDaemon(400)
    if (info.ok) return { ok: true, pid: info.pid, started: true }
    await new Promise((r) => setTimeout(r, 60))
  }
  return { ok: false, started: false, reason: `the daemon did not come up (see ${paths.log})` }
}

/** Asks the daemon to go away. It also goes away with SIGTERM. */
export async function stopDaemon() {
  const paths = daemonPaths()
  const info = await pingDaemon()
  if (!info.ok) return { ok: false, reason: 'there is no daemon running' }
  await new Promise((resolve) => {
    const sock = connect(paths.socket)
    const timer = setTimeout(() => {
      try {
        sock.destroy()
      } catch {
        /* already gone */
      }
      resolve()
    }, 1500)
    sock.on('connect', () => {
      sock.write(LineCodec.frame({ t: 'shutdown' }))
      sock.end()
    })
    sock.on('close', () => {
      clearTimeout(timer)
      resolve()
    })
    sock.on('error', () => {
      clearTimeout(timer)
      resolve()
    })
  })
  return { ok: true }
}

/** Is it up? Who answers? (for `backend status`) */
export async function statusDaemon() {
  const paths = daemonPaths()
  const info = await pingDaemon()
  return { ...info, ok: !!info.ok, socket: info.socket || paths.socket, log: paths.log }
}

export default { daemonPaths, pingDaemon, ensureDaemon, stopDaemon, statusDaemon }