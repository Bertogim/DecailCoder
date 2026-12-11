// ---------------------------------------------------------------------------
// providers.js — real AI providers: catalog, API keys and the clients.
//
// The catalog is what the /connect menu shows. Only NVIDIA NIM is wired up
// today (the rest are announced so the menu has a shape); the API is the
// OpenAI-compatible one of build.nvidia.com, so adding another provider is a
// matter of adding its URLs here.
//
// The keys live in ~/.decail/keys.json (DECAIL_HOME moves that folder), one
// file per machine, plain text: there is no keychain in a terminal. The daemon
// reads the same file when it answers, so a key typed in one frontend works
// for every other one without anything traveling over the socket.
// ---------------------------------------------------------------------------

import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'

/**
 * The providers of the menu. `ready: false` ones are announced but not
 * connectable yet: picking them says "coming soon".
 */
export const PROVIDERS = [
  {
    id: 'nvidia',
    name: 'NVIDIA NIM',
    desc: 'build.nvidia.com',
    ready: true,
    modelsUrl: 'https://integrate.api.nvidia.com/v1/models',
    chatUrl: 'https://integrate.api.nvidia.com/v1/chat/completions',
  },
  { id: 'gemini', name: 'Google Gemini', desc: 'aistudio.google.com', ready: false },
  { id: 'openrouter', name: 'OpenRouter', desc: 'openrouter.ai', ready: false },
  { id: 'groq', name: 'Groq', desc: 'console.groq.com', ready: false },
  { id: 'together', name: 'Together AI', desc: 'api.together.ai', ready: false },
]

export const providerById = (id) => PROVIDERS.find((p) => p.id === String(id || '')) || null

// --- keys -----------------------------------------------------------------

/** ~/.decail/keys.json (DECAIL_HOME moves the folder, as with the daemon) */
function keysFile() {
  const dir = process.env.DECAIL_HOME || path.join(homedir() || tmpdir(), '.decail')
  return path.join(dir, 'keys.json')
}

/** { providerId: key } of everything saved on this machine */
export function loadKeys() {
  try {
    const data = JSON.parse(readFileSync(keysFile(), 'utf8'))
    return data && typeof data === 'object' ? data : {}
  } catch {
    return {}
  }
}

export function apiKeyOf(providerId) {
  const key = loadKeys()[providerId]
  return typeof key === 'string' && key.trim() ? key.trim() : null
}

/** Saves (or replaces) the key of a provider. Returns the key saved. */
export function saveApiKey(providerId, key) {
  const clean = String(key || '').trim()
  if (!clean) return null
  const file = keysFile()
  try {
    mkdirSync(path.dirname(file), { recursive: true })
  } catch {
    /* the folder may already be there */
  }
  const all = loadKeys()
  all[providerId] = clean
  try {
    writeFileSync(file, JSON.stringify(all, null, 2), { mode: 0o600 })
  } catch {
    return null
  }
  return clean
}

/** Forgets the key of a provider (disconnect). */
export function forgetApiKey(providerId) {
  const file = keysFile()
  const all = loadKeys()
  if (!(providerId in all)) return false
  delete all[providerId]
  try {
    if (Object.keys(all).length) writeFileSync(file, JSON.stringify(all, null, 2), { mode: 0o600 })
    else rmSync(file, { force: true })
  } catch {
    return false
  }
  return true
}

/** ids of the providers that have a key on this machine */
export function connectedProviderIds() {
  return PROVIDERS.filter((p) => apiKeyOf(p.id)).map((p) => p.id)
}

/**
 * Test seam: replaces `fetch` (the tests talk to a fake API, with no network).
 * `null` restores the real one.
 */
let fetchImpl = null
export function setFetchImpl(fn) {
  fetchImpl = fn
}
const http = (input, init) => (fetchImpl || fetch)(input, init)

// --- NVIDIA NIM -----------------------------------------------------------

/** Error text of an answer that is not ok (the API sends {error:{message}}) */
async function errorText(res) {
  try {
    const data = await res.json()
    if (data?.error?.message) return String(data.error.message)
    if (typeof data?.detail === 'string') return data.detail
  } catch {
    /* not JSON: the status says it all */
  }
  return `HTTP ${res.status}`
}

/**
 * The models an API key can see: the API itself says so (GET /v1/models), so
 * the list is always the real one and needs no catalog.
 * @returns {Promise<Array<{provider, id, desc}>>}
 */
export async function listModels(providerId, key) {
  const p = providerById(providerId)
  if (!p || !p.ready) throw new Error(`provider not available: ${providerId}`  )
  const res = await http(p.modelsUrl, {
    headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
  })
  if (!res.ok) throw new Error(await errorText(res))
  const data = await res.json()
  const list = Array.isArray(data?.data) ? data.data : []
  return list
    .map((m) => ({ provider: p.id, id: String(m.id || ''), desc: String(m.owned_by || '') }))
    .filter((m) => m.id)
    .sort((a, b) => a.id.localeCompare(b.id))
}

/**
 * Chat completion with streaming (SSE). `onChunk(text)` is called with each
 * piece of the answer as it arrives; the promise resolves when it ends.
 * @param {object}   opts
 * @param {string}   opts.provider
 * @param {string}   opts.key
 * @param {string}   opts.model
 * @param {Array<{role,content}>} opts.messages
 * @param {(text:string)=>void} opts.onChunk
 * @param {AbortSignal} [opts.signal] interrupting the turn cuts the request
 */
export async function streamChat(opts) {
  const p = providerById(opts.provider)
  if (!p || !p.ready) throw new Error(`provider not available: ${opts.provider}`)
  const res = await http(p.chatUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${opts.key}`,
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify({
      model: opts.model,
      messages: opts.messages,
      temperature: 0.6,
      top_p: 0.7,
      max_tokens: 1024,
      stream: true,
    }),
    signal: opts.signal,
  })
  if (!res.ok) throw new Error(await errorText(res))

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buf += decoder.decode(value, { stream: true })
    // one SSE event per line: "data: {...}" and "data: [DONE]" end it
    let i = buf.indexOf('\n')
    while (i !== -1) {
      const line = buf.slice(0, i).trim()
      buf = buf.slice(i + 1)
      if (line.startsWith('data:')) {
        const payload = line.slice(5).trim()
        if (payload && payload !== '[DONE]') {
          try {
            const json = JSON.parse(payload)
            const piece = json?.choices?.[0]?.delta?.content
            if (piece) opts.onChunk(String(piece))
          } catch {
            /* a half line: it arrives whole in the next read */
          }
        }
      }
      i = buf.indexOf('\n')
    }
  }
}