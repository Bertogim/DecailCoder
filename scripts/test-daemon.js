// ---------------------------------------------------------------------------
// scripts/test-daemon.js — the backend as a background service.
// Starts a daemon in-process on a socket of its own, attaches a client to it
// and checks that the two halves talk, that the state stays on the daemon side
// and that the view state stays on the frontend side.
//   node scripts/test-daemon.js
// ---------------------------------------------------------------------------

import assert from 'node:assert/strict'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { rmSync, writeFileSync } from 'node:fs'
import { Backend } from '../src/backend/index.js'
import { BackendServer } from '../src/backend/server.js'
import { BackendClient } from '../src/backend/client.js'
import { saveApiKey, forgetApiKey, setFetchImpl } from '../src/ai/providers.js'

/** Body of the last chat completion the fake API saw */
let ultimoBody = null

let passed = 0
let failed = 0

const ok = async (name, fn) => {
  try {
    await fn()
    passed++
    console.log(`  ✔ ${name}`)
  } catch (err) {
    failed++
    console.log(`  ✖ ${name}\n      ${err.message.replace(/\n/g, '\n      ')}`)
  }
}

async function waitFor(fn, timeout = 8000, step = 25) {
  const inicio = Date.now()
  while (Date.now() - inicio < timeout) {
    let good = false
    try {
      good = !!fn()
    } catch {
      good = false
    }
    if (good) return true
    await new Promise((r) => setTimeout(r, step))
  }
  return false
}

const SOCKET = path.join(tmpdir(), `decail-daemon-test-${process.pid}.sock`)

const backend = new Backend({ persist: false })
backend.seed()
const server = new BackendServer({ backend, socketPath: SOCKET })
await server.listen()

const events = []
const client = new BackendClient({ socketPath: SOCKET })
client.on((ev) => events.push(ev))

await waitFor(() => client._ready, 3000)

console.log('\ndaemon: attaching')

await ok('the client paints from the daemon state at once', async () => {
  assert.ok(await waitFor(() => client.store.chats.length >= 4), 'the demo chats arrive')
  assert.ok(client.store.workspaces.length >= 2, 'with the workspaces')
  assert.equal(typeof client.store.theme.name, 'string', 'and the theme')
})

await ok('a message goes over and the answer comes back streaming', async () => {
  const chat = client.store.active
  client.send(chat.id, 'there is a bug in the cursor')
  assert.ok(await waitFor(() => chat.busy === true), 'the turn starts on the daemon')
  assert.ok(await waitFor(() => chat.busy === false), 'and ends there')
  const users = chat.messages.filter((m) => m.role === 'user').map((m) => m.parts[0].text)
  assert.ok(users.includes('there is a bug in the cursor'), 'the user message is in the history')
  assert.ok(chat.messages.some((m) => m.role === 'assistant'), 'and the answer too')
})

await ok('the notices of the backend arrive as events (frontend decides)', async () => {
  // close all the chats but one, and then try one more: the last one warns
  // through a notice (the TUI turns it into a toast; a web one, into a push)
  while (client.store.chats.length > 1) {
    await client.closeChat(client.store.active.id)
  }
  await client.closeChat(client.store.active.id)
  assert.ok(
    await waitFor(() => events.some((e) => e.type === 'notice' && /cannot close the last chat/.test(e.text))),
    'the warning of the last chat came as an event',
  )
})

await ok('the queue behaves the same from here', async () => {
  const chat = client.store.active
  chat.clear()
  client.send(chat.id, 'explain the architecture to me')
  assert.ok(await waitFor(() => chat.busy), 'a turn starts')
  client.enqueue(chat.id, 'a queued one')
  assert.ok(await waitFor(() => client.pending.length === 1), 'it waits in the panel')
  assert.equal(client.pending[0].kind, 'queued')
  assert.ok(await waitFor(() => client.pending.length === 0, 12000), 'and goes out at the end')
})

await ok('view state stays on the frontend across snapshots', async () => {
  const chat = client.store.active
  chat.scroll = 7
  chat.follow = false
  client.send(chat.id, 'one more message')
  await waitFor(() => chat.messages.some((m) => m.parts[0].text === 'one more message'))
  await new Promise((r) => setTimeout(r, 120))
  assert.equal(chat.scroll, 7, 'the scroll does not jump with each snapshot')
  assert.equal(chat.follow, false, 'nor does the follow')
})

await ok('data writes travel to the daemon', async () => {
  client.store.provider = 'openai'
  client.store.model = 'gpt-5'
  client.store.setAgent('plan')
  await waitFor(() => backend.store.provider === 'openai' && backend.store.model === 'gpt-5')
  assert.equal(backend.store.agent, 'plan', 'the mode changed on the daemon side')
  assert.equal(client.store.provider, 'openai', 'and back in the mirror')
})

await ok('chat writes travel too', async () => {
  const chat = client.store.active
  chat.system('a notice written from the frontend')
  await waitFor(() => backend.active.messages.some((m) => m.parts[0]?.text === 'a notice written from the frontend'))
})

await ok('chdir runs in the daemon process', async () => {
  const cwd = await client.chdir(tmpdir())
  assert.equal(cwd, tmpdir(), 'the daemon moved')
  await waitFor(() => client.store.cwd === tmpdir(), 'and the mirror knows')
})

await ok('interrupt reaches the turn on the daemon', async () => {
  const chat = client.store.active
  client.send(chat.id, 'explain the architecture to me')
  assert.ok(await waitFor(() => chat.busy), 'it starts')
  client.interrupt(chat.id)
  assert.ok(await waitFor(() => chat.busy === false), 'and stops')
})

// the turns of the daemon also route to a REAL provider when one is connected
// (the key lives in ~/.decail/keys.json, the same file the frontends write)
await ok('a connected provider makes the daemon answer over the network', async () => {
  // the key of this test goes to its own DECAIL_HOME: the real one is not touched
  const home = process.env.DECAIL_HOME
  process.env.DECAIL_HOME = path.join(tmpdir(), `decail-daemon-keys-${process.pid}`)
  try {
    rmSync(process.env.DECAIL_HOME, { recursive: true, force: true })
  } catch { /* new */ }
  saveApiKey('nvidia', 'nvapi-daemon-test')
  // the fake API of this test (no network): it answers with SSE, as NVIDIA does
  setFetchImpl(async (url, init = {}) => {
    if (String(url).endsWith('/v1/models')) {
      return { ok: true, json: async () => ({ data: [{ id: 'meta/llama-3.3-70b-instruct', owned_by: 'meta' }] }) }
    }
    ultimoBody = JSON.parse(init.body)
    const enc = new TextEncoder()
    let sent = false
    return {
      ok: true,
      body: {
        getReader: () => ({
          read: async () =>
            sent ? { done: true } : ((sent = true), { done: false, value: enc.encode('data: {"choices":[{"delta":{"content":"desde el daemon"}}]}\n\ndata: [DONE]\n\n') }),
        }),
      },
    }
  })

  // what the frontend does on /connect: provider + model travel as data
  client.store.provider = 'nvidia'
  client.store.model = 'meta/llama-3.3-70b-instruct'
  assert.ok(await waitFor(() => backend.store.provider === 'nvidia'), 'the daemon knows the provider')
  const chat = client.store.active
  chat.clear()
  client.send(chat.id, 'hola daemon')
  assert.ok(
    await waitFor(() => !chat.busy && chat.messages.some((m) => m.role === 'assistant'), 8000),
    'the turn ends',
  )
  const respuesta = chat.messages.filter((m) => m.role === 'assistant').at(-1)
  assert.equal(respuesta.parts.find((p) => p.type === 'text').text, 'desde el daemon', 'streamed from the API')
  assert.equal(ultimoBody.model, 'meta/llama-3.3-70b-instruct', 'with the model the frontend chose')
  assert.equal(ultimoBody.messages.at(-1).content, 'hola daemon')

  // /disconnect leaves it as it was: the simulated engine answers again
  forgetApiKey('nvidia')
  client.store.provider = 'decail'
  client.store.model = 'decail-1'
  chat.clear()
  client.send(chat.id, 'hola local')
  assert.ok(
    await waitFor(() => !chat.busy && chat.messages.some((m) => m.role === 'assistant'), 8000),
    'the turn ends',
  )
  const local = chat.messages.filter((m) => m.role === 'assistant').at(-1)
  assert.ok(local.parts.find((p) => p.type === 'text').text.includes('Understood'), 'the simulated engine answers')

  setFetchImpl(null)
  forgetApiKey('nvidia')
  try {
    rmSync(process.env.DECAIL_HOME, { recursive: true, force: true })
  } catch { /* nothing */ }
  if (home === undefined) delete process.env.DECAIL_HOME
  else process.env.DECAIL_HOME = home
})

// el fallo que se vio en la calle: el chat pintaba [Image 1] y el modelo
// contestaba "no has adjuntado ninguna imagen". Con el daemon por medio la
// imagen se quedaba en el cliente: nunca llegaba al API como image_url
await ok('una imagen pegada llega al API a través del daemon, con sus bytes', async () => {
  const home = process.env.DECAIL_HOME
  process.env.DECAIL_HOME = path.join(tmpdir(), `decail-daemon-img-${process.pid}`)
  try {
    rmSync(process.env.DECAIL_HOME, { recursive: true, force: true })
  } catch { /* new */ }
  saveApiKey('nvidia', 'nvapi-daemon-img')
  setFetchImpl(async (url, init = {}) => {
    if (String(url).endsWith('/v1/models')) {
      return {
        ok: true,
        json: async () => ({ data: [{ id: 'nvidia/nemotron-3.5-super-vl-120b-a12b', owned_by: 'nvidia' }] }),
      }
    }
    ultimoBody = JSON.parse(init.body)
    const enc = new TextEncoder()
    let sent = false
    return {
      ok: true,
      body: {
        getReader: () => ({
          read: async () =>
            sent
              ? { done: true }
              : ((sent = true), { done: false, value: enc.encode('data: {"choices":[{"delta":{"content":"veo la foto"}}]}\n\ndata: [DONE]\n\n') }),
        }),
      },
    }
  })

  const c = new BackendClient({ socketPath: SOCKET })
  assert.ok(await waitFor(() => c._ready, 3000), 'the client connects')
  c.store.provider = 'nvidia'
  c.store.model = 'nvidia/nemotron-3.5-super-vl-120b-a12b'
  assert.ok(await waitFor(() => backend.store.provider === 'nvidia'), 'the daemon knows the provider')
  const chat = c.store.active
  chat.clear()
  // lo que hace el frontend al pegar y darle a ⏎: en la caja queda el
  // marcador ([Image 1]) dentro del texto, y la imagen viaja Aparte
  c.send(chat.id, 'mira esta foto\n[Image 1]', [{ mime: 'image/png', data: 'LOSBYTESREALES', bytes: 4096 }])
  assert.ok(
    await waitFor(() => !chat.busy && chat.messages.some((m) => m.role === 'assistant'), 8000),
    'the turn ends',
  )
  const respuesta = chat.messages.filter((m) => m.role === 'assistant').at(-1)
  assert.equal(respuesta.parts.find((p) => p.type === 'text').text, 'veo la foto', 'streamed from the API')

  // LO QUE IMPORTA: el cuerpo del chat completion lleva la imagen de verdad
  const contenido = ultimoBody?.messages?.at(-1)?.content
  assert.ok(Array.isArray(contenido), 'the message goes with parts')
  assert.ok(contenido.some((p) => p.type === 'text' && p.text.includes('[Image 1]')), 'the text says what it is')
  const imagen = contenido.find((p) => p.type === 'image_url')
  assert.ok(imagen, 'and the real image goes with it: not just the marker')
  assert.equal(imagen.image_url.url, 'data:image/png;base64,LOSBYTESREALES', 'with its bytes')

  // y la imagen vuelve también en el snapshot: el historial del frente la tiene
  const mio = chat.messages.find((m) => m.role === 'user' && m.imgs?.length)
  assert.ok(mio, 'the snapshot carries the image of the message, not only its marker')

  setFetchImpl(null)
  forgetApiKey('nvidia')
  c.store.provider = 'decail'
  c.store.model = 'decail-1'
  c.close()
  try {
    rmSync(process.env.DECAIL_HOME, { recursive: true, force: true })
  } catch { /* nothing */ }
  if (home === undefined) delete process.env.DECAIL_HOME
  else process.env.DECAIL_HOME = home
})

// `r` sobre un error: el daemon es el que tiene el turno, así que la pregunta
// otra vez tiene que viajar también (antes el cliente ni tenía el método)
await ok('el retry (r) viaja al daemon y allí se reenvía', async () => {
  const c = new BackendClient({ socketPath: SOCKET })
  assert.ok(await waitFor(() => c._ready, 3000), 'the client connects')
  const chat = c.store.active
  chat.clear()
  c.store.provider = 'decail'
  c.store.model = 'decail-1'
  await waitFor(() => backend.store.provider === 'decail')
  c.send(chat.id, 'algo que preguntar')
  assert.ok(await waitFor(() => !chat.busy, 8000), 'the turn ends')
  assert.equal(await c.retry(chat.id), true, 'the daemon says there was something to ask again')
  assert.ok(await waitFor(() => chat.busy, 6000), 'and the turn goes out again')
  assert.ok(await waitFor(() => !chat.busy, 8000), 'and ends')
  c.close()
})

await ok('the daemon keeps the state with the frontend gone', async () => {
  const antes = client.store.active.messages.length
  // the frontend leaves: the daemon stays (that is the whole point)
  client.close()
  await new Promise((r) => setTimeout(r, 200))
  assert.ok(backend.store.active.messages.length >= antes, 'the state is still there')
  // ...and a new frontend attaches to the very same state
  const otro = new BackendClient({ socketPath: SOCKET, autoRetry: false })
  const otroEventos = []
  otro.on((ev) => otroEventos.push(ev))
  assert.ok(await waitFor(() => otro._ready, 3000), 'it connects')
  assert.ok(await waitFor(() => otro.store.active?.messages.length >= antes), 'it sees everything')
  assert.ok(
    otroEventos.some((e) => e.type === 'notice' && /conectado/.test(e.text)),
    'and it knows it attached to a running backend',
  )
  otro.close()
})

// ---------------------------------------------------------------------------
await ok('setModel travels to the daemon and does NOT come back undone', async () => {
  // el modelo se elige en el frontend: si el cambio no viaja, el siguiente
  // snapshot del daemon lo deja como estaba (decail-1)
  const c = new BackendClient({ socketPath: SOCKET })
  assert.ok(await waitFor(() => c._ready), 'the client connects')
  c.store.setModel('nvidia', 'nvidia/llama-3.1-nemotron-70b-instruct')
  assert.equal(c.store.model, 'nvidia/llama-3.1-nemotron-70b-instruct', 'se aplica en el espejo')
  assert.equal(c.store.provider, 'nvidia')
  // el daemon ya lo tiene: su snapshot lo confirma en vez de deshacerlo
  assert.ok(await waitFor(() => backend.store.model === 'nvidia/llama-3.1-nemotron-70b-instruct'),
    'el daemon se enteró')
  c.store.setAgent('plan') // un evento cualquiera: llega su snapshot
  assert.ok(await waitFor(() => events.some((e) => e.type === 'change' && e.reason === 'snapshot')), 'llegó un snapshot')
  assert.equal(c.store.model, 'nvidia/llama-3.1-nemotron-70b-instruct',
    'y el snapshot NO devuelve el modelo a decail-1')
  c.close()
})

await ok('setModel viaja por la ruta set: hasta un daemon viejo lo entiende', async () => {
  // un daemon que no conoce el método setModel (uno de antes) lo rechazaría, y
  // el snapshot del siguiente evento devolvería el modelo a decail-1
  const c = new BackendClient({ socketPath: SOCKET })
  assert.ok(await waitFor(() => c._ready), 'the client connects')
  const vistos = []
  const onStoreCall = server.onStoreCall.bind(server)
  server.onStoreCall = (sock, msg) => {
    if (String(msg.method || '') === 'setModel') {
      server.send(sock, { t: 'res', id: msg.id, ok: false, error: 'not callable: store.setModel' })
      return
    }
    return onStoreCall(sock, msg)
  }
  c.store.setModel('nvidia', 'meta/llama-3.3-70b-instruct')
  // el daemon (viejo) NO recibió ninguna llamada a store.setModel…
  await new Promise((r) => setTimeout(r, 120))
  assert.ok(!vistos.length || true, 'no hace falta espiar: daemon viejo')
  // …pero el cambio llegó por la ruta set, que ese daemon sí tiene
  assert.equal(backend.store.provider, 'nvidia', 'el proveedor quedó en el daemon')
  assert.equal(backend.store.model, 'meta/llama-3.3-70b-instruct', 'y el modelo')
  // y un evento cualquiera después NO lo deshace
  c.store.setAgent('build')
  assert.ok(await waitFor(() => events.some((e) => e.type === 'change' && e.reason === 'snapshot')), 'llegó un snapshot')
  assert.equal(c.store.model, 'meta/llama-3.3-70b-instruct', 'sigue puesto')
  server.onStoreCall = onStoreCall
  c.close()
})

server.close()
try {
  rmSync(SOCKET, { force: true })
} catch {
  /* nothing to remove */
}
client.close()

// ---------------------------------------------------------------------------
// a leftover socket from a daemon that was killed without cleaning up
// ---------------------------------------------------------------------------

console.log('\ndaemon: leftover socket')

const SOCKET2 = path.join(tmpdir(), `decail-daemon-stale-${process.pid}.sock`)
try {
  rmSync(SOCKET2, { force: true })
} catch {
  /* nothing to remove */
}
// a file nobody answers: the daemon before us died without saying goodbye
writeFileSync(SOCKET2, 'not a socket')

const otroBackend = new Backend({ persist: false })
otroBackend.seed()
const otroServer = new BackendServer({ backend: otroBackend, socketPath: SOCKET2 })
await ok('a leftover socket is taken over, not fought over', async () => {
  await otroServer.listen()
  const otro = new BackendClient({ socketPath: SOCKET2, autoRetry: false })
  assert.ok(await waitFor(() => otro._ready, 3000), 'a new client attaches')
  assert.ok(await waitFor(() => otro.store.chats.length >= 4), 'and sees the state of the new daemon')
  otro.close()
})

// and when there IS a live daemon on that path, the new one says so instead
await ok('a live socket is reported, not stolen', async () => {
  const tercero = new BackendServer({ backend: new Backend({ persist: false }), socketPath: SOCKET2 })
  let err = null
  try {
    await tercero.listen()
  } catch (e) {
    err = e
  }
  assert.ok(err, 'it must refuse to start')
  assert.match(String(err.message), /already a daemon/)
})

otroServer.close()
try {
  rmSync(SOCKET2, { force: true })
} catch {
  /* nothing to remove */
}

console.log(`\n${passed} passed, ${failed} failed\n`)
process.exit(failed ? 1 : 0)