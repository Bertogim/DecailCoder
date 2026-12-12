// ---------------------------------------------------------------------------
// scripts/test-db.js — the database of the machine: vault, snapshot, log and
// what comes back when a session is reopened.
//   node scripts/test-db.js
// ---------------------------------------------------------------------------

import assert from 'node:assert/strict'
import path from 'node:path'
import { tmpdir } from 'node:os'
import {
  appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs'
import { Db, Vault, SCHEMA, applyEvent } from '../src/backend/db.js'
import { Backend } from '../src/backend/index.js'
import { dataDir, dataPaths, APP_DIR } from '../src/state/paths.js'
import { ensureConfig, configPath, backendSettings, setBackendSetting } from '../src/state/config.js'
import { saveApiKey, apiKeyOf, forgetApiKey } from '../src/ai/providers.js'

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

let n = 0
/** A data folder of its own for each test (the real one is never touched) */
function carpeta() {
  const dir = path.join(tmpdir(), `decail-db-test-${process.pid}-${++n}`)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  return dir
}

const homeAntes = process.env.DECAIL_HOME
const enHome = (dir) => {
  process.env.DECAIL_HOME = dir
}

console.log('\ndb: the folder of the machine')

await ok('the data folder is the one of the operating system', () => {
  delete process.env.DECAIL_HOME
  const dir = dataDir()
  const esperado =
    process.platform === 'darwin'
      ? path.join(process.env.HOME, 'Library', 'Application Support', APP_DIR)
      : path.join(process.env.XDG_DATA_HOME || path.join(process.env.HOME, '.local', 'share'), APP_DIR)
  assert.equal(dir, esperado, `${dir}`)
})

await ok('DECAIL_HOME overrides it (and everything lives there)', () => {
  const dir = carpeta()
  enHome(dir)
  const p = dataPaths()
  assert.equal(p.dir, dir)
  assert.equal(p.state, path.join(dir, 'state.json'))
  assert.equal(p.vault, path.join(dir, 'keys.vault'))
  assert.equal(p.socket, path.join(dir, 'decail.sock'), 'the socket sits next to the database')
})

await ok('what was in the old folder moves ONCE to the new one', () => {
  // a "home" of its own with the old folder inside, with data of a previous life
  const home = path.join(tmpdir(), `decail-mudanza-${process.pid}-${++n}`)
  rmSync(home, { recursive: true, force: true })
  mkdirSync(path.join(home, '.local', 'share', 'decail'), { recursive: true })
  writeFileSync(path.join(home, '.local', 'share', 'decail', 'state.json'), '{"v":1,"chats":[]}')
  const viejoHome = process.env.HOME
  process.env.HOME = home
  delete process.env.XDG_DATA_HOME
  delete process.env.DECAIL_HOME
  try {
    const dir = dataDir()
    assert.equal(dir, path.join(home, '.local', 'share', APP_DIR), 'the new name')
    assert.equal(
      JSON.parse(readFileSync(path.join(dir, 'state.json'), 'utf8')).v, 1,
      'and what was in the old one came with it',
    )
    assert.equal(existsSync(path.join(home, '.local', 'share', 'decail')), false, 'the old one is gone')
  } finally {
    if (viejoHome === undefined) delete process.env.HOME
    else process.env.HOME = viejoHome
    rmSync(home, { recursive: true, force: true })
  }
})

console.log('\ndb: the vault of the API keys')

await ok('a key is saved, comes back and is NOT in the clear', () => {
  const dir = carpeta()
  enHome(dir)
  assert.equal(saveApiKey('nvidia', 'nvapi-secreta-123'), 'nvapi-secreta-123')
  assert.equal(apiKeyOf('nvidia'), 'nvapi-secreta-123')
  const crudo = readFileSync(path.join(dir, 'keys.vault'), 'utf8')
  assert.ok(!crudo.includes('nvapi-secreta-123'), 'the file does not say it')
  assert.match(crudo, /"iv"/, 'it travels with its iv and its tag')
  // the key of the vault is a file of its own: 32 bytes
  assert.equal(readFileSync(path.join(dir, 'vault.key')).length, 32)
})

await ok('forgetting a key leaves it out (and does not invent one)', () => {
  const dir = carpeta()
  enHome(dir)
  saveApiKey('nvidia', 'nvapi-x')
  assert.equal(apiKeyOf('nvidia'), 'nvapi-x')
  assert.equal(forgetApiKey('nvidia'), true)
  assert.equal(apiKeyOf('nvidia'), null, 'it is gone')
  assert.equal(forgetApiKey('nvidia'), false, 'and there is nothing left to forget')
})

await ok('a key of another machine does not decrypt here', () => {
  const dir = carpeta()
  enHome(dir)
  new Vault(dir).set('nvidia', 'nvapi-de-otra-maquina')
  // the key of the vault changes (another machine): nothing readable, nothing broken
  writeFileSync(path.join(dir, 'vault.key'), Buffer.alloc(32, 7))
  assert.equal(apiKeyOf('nvidia'), null, 'it does not decrypt, it does not explode')
})

await ok('the old plain file (keys.json) moves to the vault and disappears', () => {
  const dir = carpeta()
  enHome(dir)
  writeFileSync(path.join(dir, 'keys.json'), JSON.stringify({ nvidia: 'nvapi-vieja' }))
  assert.equal(apiKeyOf('nvidia'), 'nvapi-vieja', 'it is read from the old file')
  // reading it already migrated it: the plain file is gone
  assert.equal(existsSync(path.join(dir, 'keys.json')), false)
  assert.ok(!readFileSync(path.join(dir, 'keys.vault'), 'utf8').includes('nvapi-vieja'))
})

console.log('\ndb: snapshot, log and what comes back')

await ok('the log replays without a snapshot (a crash before compacting)', () => {
  const dir = carpeta()
  const db = new Db(dir)
  db.compact({ v: SCHEMA, agent: 'build', chats: [], workspaces: [] })
  db.log({ t: 'chat-new', chat: { id: 'c1', title: 'uno', agent: 'build', workspaceId: null, model: null, messages: [] } })
  db.log({ t: 'msg', chatId: 'c1', msg: { id: 'm1', role: 'user', time: '2026-01-01T00:00:00.000Z', parts: [{ type: 'text', text: 'hola' }] } })
  db.log({ t: 'chunk', chatId: 'c1', msgId: 'm1', text: ' mundo' })

  // reopening: the snapshot + the events, in order
  const vuelta = new Db(dir).load()
  assert.equal(vuelta.state.agent, 'build')
  assert.equal(vuelta.events.length, 3)
  let st = { ...vuelta.state, chats: [] }
  for (const ev of vuelta.events) applyEvent(st, ev)
  assert.equal(st.chats.length, 1)
  assert.equal(st.chats[0].messages.length, 1)
  assert.equal(st.chats[0].messages[0].parts[0].text, 'hola mundo', 'the chunks add up')
})

await ok('an event of the future is ignored, the rest still replays', () => {
  const dir = carpeta()
  const db = new Db(dir)
  db.compact({ v: SCHEMA, agent: 'build', chats: [], workspaces: [] })
  db.log({ t: 'chat-new', chat: { id: 'c1', title: 'uno', agent: 'build', workspaceId: null, model: null, messages: [] } })
  // a line of a decail of the future: not ours to read, and not fatal
  appendFileSync(path.join(dir, 'events.jsonl'), JSON.stringify({ v: 99, t: 'magic' }) + '\n')
  db.log({ t: 'chat-patch', id: 'c1', fields: { title: 'renombrado' } })
  const vuelta = new Db(dir).load()
  assert.equal(vuelta.events.length, 2, 'the unknown one is dropped')
  assert.equal(vuelta.events[0].t, 'chat-new')
  assert.equal(vuelta.events[1].t, 'chat-patch')
})

await ok('a snapshot of another schema version is not ours', () => {
  const dir = carpeta()
  writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ v: 99, agent: 'plan' }))
  assert.equal(new Db(dir).readSnapshot(), null, 'it does not pretend to understand it')
})

await ok('the half-written state of a crash does not break the log', () => {
  const dir = carpeta()
  writeFileSync(path.join(dir, 'events.jsonl'), '{"t":"chat-new"\n{"t":"chat-patch"}\n')
  const vuelta = new Db(dir).load()
  assert.equal(vuelta.events.length, 1, 'the half line is dropped, the whole one stays')
})

console.log('\ndb: a session that comes back')

await ok('closing and reopening keeps the chats and the half-written answer', async () => {
  const dir = carpeta()
  enHome(dir)
  const b1 = new Backend()
  b1.seed()
  const chat = b1.store.active
  b1.send(chat.id, 'hola db')
  await new Promise((r) => setTimeout(r, 1500)) // half of a streamed answer
  const antes = chat.messages.at(-1).parts[0].text.length
  assert.ok(antes > 0, 'the answer was streaming')
  b1.close() // a clean exit: everything is saved

  const b2 = new Backend()
  assert.equal(b2.restore(), true, 'something was recovered')
  const c2 = b2.store.chats.find((c) => c.id === chat.id)
  assert.ok(c2, 'the same chat is there')
  assert.ok(c2.messages.some((m) => m.role === 'user' && m.parts[0].text === 'hola db'))
  assert.equal(c2.messages.at(-1).parts[0].text.length, antes, 'with the text it had')
  assert.equal(c2.busy, false, 'a turn does not pretend to still be running')
  assert.equal(b2.store.workspaces.length, 2, 'and the workspaces')
  assert.equal(b2.store.agent, 'build', 'and the settings')
})

await ok('a message accepted and never answered comes back to be sent', async () => {
  const dir = carpeta()
  enHome(dir)
  const b1 = new Backend()
  b1.seed()
  const chat = b1.store.active
  chat.busy = true
  b1.deliver(chat, 'esta se quedó sin respuesta')
  b1.close()

  const b2 = new Backend()
  b2.restore()
  const c2 = b2.store.chats.find((c) => c.id === chat.id)
  assert.ok(
    c2.messages.some((m) => m.role === 'user' && m.parts[0].text === 'esta se quedó sin respuesta'),
    'in the history',
  )
  assert.equal(b2.pending.length, 1, 'and in the pending panel, to send it again')
  assert.equal(b2.pending[0].kind, 'hint')
  assert.equal(b2.pending[0].text, 'esta se quedó sin respuesta')
})

await ok('una foto pegada sigue en el historial al reabrir la sesión', async () => {
  // sin ella, al reabrir quedaría el [Image N] marcado en el texto y la foto
  // perdida: el `r` no podría volver a enviarla
  const dir = carpeta()
  enHome(dir)
  const b1 = new Backend()
  b1.seed()
  const chat = b1.store.active
  b1.send(chat.id, 'mira esta foto', [{ mime: 'image/png', data: 'LAFOTOENBASE64', bytes: 4096 }])
  await new Promise((r) => setTimeout(r, 1500))
  b1.close() // a clean exit: everything is saved

  const b2 = new Backend()
  assert.equal(b2.restore(), true, 'something was recovered')
  const c2 = b2.store.chats.find((c) => c.id === chat.id)
  const mio = c2.messages.filter((m) => m.role === 'user').at(-1)
  assert.ok(Array.isArray(mio.imgs) && mio.imgs.length === 1, 'the photo comes back with the message')
  assert.equal(mio.imgs[0].mime, 'image/png', 'with its type')
  assert.equal(mio.imgs[0].data, 'LAFOTOENBASE64', 'with its bytes')
  assert.equal(b2.retry(c2.id), true, 'and there is something to ask again: the message with its photo')
})

await ok('with nothing saved the demo state is seeded as always', async () => {
  const dir = carpeta()
  enHome(dir)
  const b = new Backend()
  b.seed()
  assert.equal(b.store.chats.length, 4, 'the four demo chats')
  assert.equal(b.store.workspaces.length, 2)
  b.close()
  // now there IS something saved: the demo of the previous one comes back
  const b2 = new Backend()
  b2.seed()
  assert.ok(b2.store.chats.length >= 4, 'what was saved comes back instead of re-seeding')
})

await ok('persist:false leaves the session in RAM only', async () => {
  const dir = carpeta()
  enHome(dir)
  const b = new Backend({ persist: false })
  b.seed()
  b.send(b.store.active.id, 'hola ram')
  await new Promise((r) => setTimeout(r, 120))
  b.close()
  assert.equal(existsSync(path.join(dir, 'state.json')), false)
  assert.equal(existsSync(path.join(dir, 'events.jsonl')), false)
})

console.log('\ndb: the placeholder of models and agents')

await ok('backend settings logs: se guarda en config.json y se lee', () => {
  const dir = carpeta()
  enHome(dir)
  // el placeholder ya trae la sección, apagada
  assert.deepEqual(backendSettings(dir), { logs: false }, 'apagada de fábrica')
  // node bin/deca.js backend settings logs true
  assert.equal(setBackendSetting(dir, 'logs', true), true, 'se guarda')
  assert.equal(backendSettings(dir).logs, true, 'y se lee otra vez')
  assert.deepEqual(backendSettings(dir), { logs: true }, 'tal cual')
  // lo que el usuario puso a mano sigue ahí: el setting se añade, no reemplaza
  writeFileSync(configPath(dir), JSON.stringify({ mio: true, models: ['decail/decail-1'] }))
  setBackendSetting(dir, 'logs', false)
  const cfg = JSON.parse(readFileSync(configPath(dir), 'utf8'))
  assert.equal(cfg.mio, true, 'lo de mano no se toca')
  assert.deepEqual(cfg.models, ['decail/decail-1'], 'tampoco los modelos')
  assert.equal(cfg.backend.logs, false, 'y el setting queda puesto')
  // algo que no es booleano se guarda tal cual: el lector es el que decide
  setBackendSetting(dir, 'logs', 'quiza')
  assert.equal(backendSettings(dir).logs, false, 'lo no-true se lee como apagado')
})

await ok('config.json is written once and is never overwritten', () => {
  const dir = carpeta()
  enHome(dir)
  const file = ensureConfig(dir)
  assert.equal(file, configPath(dir))
  const data = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(data.v, 1)
  assert.deepEqual(data.agents.map((a) => a.id), ['build', 'plan'], 'the agents of today')
  assert.deepEqual(data.models, [], 'no models yet')
  assert.match(data._, /PLACEHOLDER/, 'and it says it is not read yet')
  // it does not overwrite what the user put there
  writeFileSync(file, '{"mine":true}')
  ensureConfig(dir)
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { mine: true })
})

// --- cleanup ---------------------------------------------------------------
for (let i = 1; i <= n; i++) {
  rmSync(path.join(tmpdir(), `decail-db-test-${process.pid}-${i}`), { recursive: true, force: true })
}
if (homeAntes === undefined) delete process.env.DECAIL_HOME
else process.env.DECAIL_HOME = homeAntes

console.log(`\n${passed} passed, ${failed} failed\n`)
process.exit(failed ? 1 : 0)