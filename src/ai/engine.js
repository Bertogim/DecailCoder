// ---------------------------------------------------------------------------
// engine.js — the router: ONE engine that decides WHO answers.
//
// The backend is built with an engine (src/backend/index.js) and never asks
// again. So the default engine is this one: on every turn it looks at the state
// and routes:
//
//   provider 'decail' (or no key)   → the simulated engine (src/ai/fake.js)
//   provider 'nvidia' + a key      → the real one, over the network
//
// That way /connect does not need to touch the daemon that owns the turns: it
// only changes store.provider / store.model (which DO travel to it) and the
// router of the next turn picks the real one up. A real harness plugged in by
// hand (`new Backend({ engine })`) keeps working exactly as before.
// ---------------------------------------------------------------------------

import { runTurn as fakeRunTurn } from './fake.js'
import { apiKeyOf, providerById, streamChat } from './providers.js'

/** Local provider: no key, no network: the simulated engine */
export const LOCAL_PROVIDER = 'decail'

/** Every error says how to try again (the chat answers with `r`) */
export const RETRY_HINT = ' — r to retry'

/**
 * Abort token of a turn. Besides `aborted` (what the backend looks at) it
 * carries the AbortController that cuts the HTTP request in flight: esc does
 * not wait for the next chunk to notice.
 */
export class Token {
  constructor() {
    this.aborted = false
    this.ctrl = new AbortController()
  }
  abort() {
    this.aborted = true
    try {
      this.ctrl.abort()
    } catch {
      /* already aborted */
    }
  }
}

/** The history of a chat as messages for the API (tools are not sent yet) */
function messagesOf(chat) {
  const out = []
  for (const m of chat.messages) {
    const text = (m.parts || [])
      // a notice of the frontend (api:false) is for the user, not context
      .filter((p) => p.type === 'text' || (p.type === 'system' && p.api !== false))
      .map((p) => p.text || '')
      .join('\n')
      .trim()
    if (!text) continue
    const role = m.role === 'assistant' ? 'assistant' : m.role === 'system' ? 'system' : 'user'
    out.push({ role, content: text })
  }
  return out
}

/**
 * A real turn over the network: the answer streams into a text part of the
 * chat, chunk by chunk, exactly as the simulated engine does.
 */
async function providerTurn(chat, userText, ctx, token, { provider, key, model }) {
  const name = `${provider}/${model}`
  ctx.setStatus(`asking ${name}…`, 'run')
  try {
    const msg = chat.assistant('')
    const part = msg.parts[0]
    await streamChat({
      provider,
      key,
      model,
      messages: messagesOf(chat),
      signal: token.ctrl.signal,
      onChunk: (piece) => {
        part.text += piece
        ctx.emit()
      },
    })
    if (!part.text && !token.aborted) part.text = '*(the model returned nothing)*'
    if (token.aborted) part.text += '\n\n*(interrupted)*'
    ctx.setStatus('ready', 'ok')
  } catch (err) {
    if (!token.aborted) {
      // an error ALWAYS carries its retry: `r` in the chat asks again
      chat.system(`error ${name}: ${err.message}${RETRY_HINT}`, 'error')
      ctx.setStatus(`error ${name}`, 'err')
    }
  }
  ctx.emit()
}

/**
 * The router engine.
 * @param {object}   opts
 * @param {()=>object} [opts.getStore] where the provider/model live (the
 *   backend's store: the daemon reads the same one the frontends write)
 */
export function routerEngine({ getStore } = {}) {
  return {
    Token,
    async runTurn(chat, userText, ctx, token) {
      const st = getStore ? getStore() : null
      const provider = providerById(st?.provider)
      const key = provider && provider.ready ? apiKeyOf(provider.id) : null
      if (provider && key && provider.id !== LOCAL_PROVIDER) {
        return providerTurn(chat, userText, ctx, token, {
          provider: provider.id,
          key,
          model: st?.model,
        })
      }
      // no real one connected: the simulated engine answers, as always
      return fakeRunTurn(chat, userText, ctx, token)
    },
  }
}

export default routerEngine