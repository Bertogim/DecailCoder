// ---------------------------------------------------------------------------
// providers.js — real AI providers: catalog, API keys and the clients.
//
// The catalog is what the /connect menu shows. Only NVIDIA NIM is wired up
// today (the rest are announced so the menu has a shape); the API is the
// OpenAI-compatible one of build.nvidia.com, so adding another provider is a
// matter of adding its URLs here.
//
// The keys live in the VAULT of the data folder of the machine (see
// src/backend/db.js): AES-256-GCM, with a key that only exists on this
// machine. It is not the OS keychain (there is none in a terminal without
// dependencies), but a backup or a sync does not leak them in the clear. The
// daemon reads the same vault when it answers, so a key typed in one frontend
// works for every other one without anything traveling over the socket.
// ---------------------------------------------------------------------------

import { existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { Vault } from '../backend/db.js'
import { dataDir } from '../state/paths.js'

/**
 * The providers of the menu. `ready: false` ones are announced but not
 * connectable yet: picking them says "coming soon".
 */
export const PROVIDERS = [
  {
    id: 'nvidia',
    name: 'NVIDIA NIM',
    desc: 'build.nvidia.com',
    // el color típico de la empresa: pinta sus tarjetas y su tree
    color: '#76b900',
    ready: true,
    modelsUrl: 'https://integrate.api.nvidia.com/v1/models',
    chatUrl: 'https://integrate.api.nvidia.com/v1/chat/completions',
  },
  { id: 'gemini', name: 'Google Gemini', desc: 'aistudio.google.com', color: '#4285f4', ready: false },
  { id: 'openrouter', name: 'OpenRouter', desc: 'openrouter.ai', color: '#646ecb', ready: false },
  { id: 'groq', name: 'Groq', desc: 'console.groq.com', color: '#f55036', ready: false },
  { id: 'together', name: 'Together AI', desc: 'api.together.ai', color: '#7c5cff', ready: false },
]

export const providerById = (id) => PROVIDERS.find((p) => p.id === String(id || '')) || null

// --- keys -----------------------------------------------------------------

/** The vault of this machine (the same one the daemon reads) */
let _vault = null
let _vaultMarca = null
function vault() {
  // the folder can move (DECAIL_HOME): a new one is a new vault
  const marca = String(process.env.DECAIL_HOME || '')
  if (!_vault || _vaultMarca !== marca) {
    _vault = new Vault()
    _vaultMarca = marca
  }
  return _vault
}

/**
 * The key of a provider, or null. The first time it also looks in the OLD
 * plain file (~/.decail/keys.json, or DECAIL_HOME/keys.json): if there is one,
 * its keys are moved to the vault and the plain file disappears. One migration,
 * and nothing is left readable in the clear.
 */
export function apiKeyOf(providerId) {
  migrateLegacyKeys()
  return vault().get(providerId)
}

/** { providerId: key } of everything saved on this machine */
export function loadKeys() {
  migrateLegacyKeys()
  const v = vault()
  const out = {}
  for (const id of v.ids()) out[id] = v.get(id)
  return out
}

/** Saves (or replaces) the key of a provider. Returns the key saved. */
export function saveApiKey(providerId, key) {
  const clean = vault().set(providerId, key)
  if (clean) forgetLegacyKey(providerId)
  return clean
}

/** Forgets the key of a provider (disconnect). */
export function forgetApiKey(providerId) {
  const fuera = vault().delete(providerId)
  return forgetLegacyKey(providerId) || fuera
}

/** ids of the providers that have a key on this machine */
export function connectedProviderIds() {
  return PROVIDERS.filter((p) => apiKeyOf(p.id)).map((p) => p.id)
}

// --- the old plain file (only to move it to the vault, once) ---------------

function legacyKeysFile() {
  // the data folder first (the whole old folder may have moved here), and the
  // old location of before, for whoever never moved it
  try {
    const enCarpeta = legacyKeysEn(dataDir())
    if (enCarpeta) return enCarpeta
  } catch {
    /* the folder may not exist yet */
  }
  return path.join(homedir() || tmpdir(), '.decail', 'keys.json')
}

function legacyKeysEn(dir) {
  const file = path.join(dir, 'keys.json')
  return existsSync(file) ? file : null
}

let legacyMarca = null

/** Moves the keys of the old plain file to the vault, and erases the file */
function migrateLegacyKeys() {
  const marca = String(process.env.DECAIL_HOME || '')
  if (legacyMarca === marca) return
  legacyMarca = marca
  try {
    const data = JSON.parse(readFileSync(legacyKeysFile(), 'utf8'))
    if (!data || typeof data !== 'object') return
    const v = vault()
    for (const [id, key] of Object.entries(data)) {
      if (typeof key === 'string' && key.trim() && !v.get(id)) v.set(id, key)
    }
    rmSync(legacyKeysFile(), { force: true })
  } catch {
    /* there is no old file: nothing to move */
  }
}

function forgetLegacyKey(providerId) {
  try {
    const file = legacyKeysFile()
    const data = JSON.parse(readFileSync(file, 'utf8'))
    if (!data || typeof data !== 'object' || !(providerId in data)) return false
    delete data[providerId]
    if (Object.keys(data).length) {
      writeFileSync(file, JSON.stringify(data, null, 2), { mode: 0o600 })
    } else {
      rmSync(file, { force: true })
    }
    return true
  } catch {
    return false
  }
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

// --- what the API lists ---------------------------------------------------

/**
 * Families of model that are NOT text: embeddings, rerankers, image, audio…
 * The API lists them all together, and the picker is only for what answers
 * with text, so they are discarded before reaching the list. (VILA is NOT
 * here: it answers text given an image, so it is a text model with vision.)
 */
const NO_TEXTO = /(embed|rerank|bge|clip|ocr|whisper|parakeet|canary|tts|segmentation|segformer|detr|diffusion|florence|nougat|e5-v|vit-|sam-|paligemma|cosmos)/i

/** Is this model id one that answers with text? */
export function esModeloDeTexto(id) {
  return !NO_TEXTO.test(String(id || ''))
}

/**
 * And does it SEE? A vision model answers text given an image: they carry
 * "vl", "vlm" or "vision" between separators in their id (nemotron-...-vl-...,
 * llama-3.2-11b-vision-instruct), or they are VILA. The picker marks them with
 * a bright V, and they are the ones that accept an image pasted in the box.
 */
const VISION = /(?:^|[-_/])(?:vl|vlm|vision)(?:$|[-_/])|vila/i

/** Is this model id one that accepts images? */
export function esModeloVision(id) {
  return VISION.test(String(id || ''))
}

/**
 * And does it THINK? A reasoning model answers with its reasoning first
 * (deepseek-r1, qwq, magistral, gpt-oss, glm, kimi, some nemotron...). The
 * API of the list does not say so, so it is read from the id: when in doubt,
 * the control is NOT offered (nothing is forced on a model that has nothing).
 */
const PIENSA = /(?:^|[-_/])(?:r1|qwq|magistral|gpt-oss|reasoning|thinking|glm|kimi|nemotron|openreasoning)(?:$|[-_/])/i

/** Does this model id think (accept a think/variants control)? */
export function modoPiensa(id) {
  return PIENSA.test(String(id || ''))
}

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
 * the list is always the real one and needs no catalog. The ones that are not
 * text (embeddings, rerankers, image, audio) are discarded.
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
    .filter((m) => m.id && esModeloDeTexto(m.id))
    .sort((a, b) => a.id.localeCompare(b.id))
}

/**
 * Chat completion with streaming (SSE). `onChunk(text)` is called with each
 * piece of the answer as it arrives; `onReasoning(text)`, with the thinking of
 * the models that THINK, when they send it apart. The promise resolves when it
 * ends.
 * @param {object}   opts
 * @param {string}   opts.provider
 * @param {string}   opts.key
 * @param {string}   opts.model
 * @param {Array<{role,content}>} opts.messages
 * @param {string}   [opts.think] none | low | medium | high (how much it thinks)
 * @param {(text:string)=>void} opts.onChunk
 * @param {(text:string)=>void} [opts.onReasoning]
 * @param {AbortSignal} [opts.signal] interrupting the turn cuts the request
 */
export async function streamChat(opts) {
  const p = providerById(opts.provider)
  if (!p || !p.ready) throw new Error(`provider not available: ${opts.provider}`)
  // how much it thinks: none turns it off where it can be turned off, and the
  // levels ask for that much (never forced on a model that does not think)
  const nivel = String(opts.think || 'none')
  const cuerpo = {
    model: opts.model,
    messages: opts.messages,
    temperature: 0.6,
    top_p: 0.7,
    max_tokens: 1024,
    stream: true,
  }
  if (nivel !== 'none') {
    cuerpo.chat_template_kwargs = { thinking: true }
    cuerpo.reasoning_effort = nivel
  } else if (modoPiensa(opts.model)) {
    // a model that thinks, at none: it is asked not to (if it can)
    cuerpo.chat_template_kwargs = { thinking: false }
  }
  const res = await http(p.chatUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${opts.key}`,
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify(cuerpo),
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
            const delta = json?.choices?.[0]?.delta
            const piece = delta?.content
            // the thinking, when the model sends it apart from the answer
            const razona = delta?.reasoning_content || delta?.reasoning
            if (razona && opts.onReasoning) opts.onReasoning(String(razona))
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