// ---------------------------------------------------------------------------
// models.js — model catalog for /model and the ^D picker
// ---------------------------------------------------------------------------

export const models = [
  { provider: 'decail', id: 'decail-1', desc: 'local test engine' },
  { provider: 'openai', id: 'gpt-5', desc: 'general reasoning' },
  { provider: 'openai', id: 'gpt-5-mini', desc: 'fast and cheap' },
  { provider: 'anthropic', id: 'claude-sonnet-4-5', desc: 'well balanced' },
  { provider: 'anthropic', id: 'claude-opus-4-5', desc: 'the most capable' },
  { provider: 'google', id: 'gemini-2.5-pro', desc: 'long context' },
  { provider: 'deepseek', id: 'deepseek-chat', desc: 'code' },
  { provider: 'qwen', id: 'qwen3-coder', desc: 'code' },
]

/** The "provider/model" label */
export const modelLabel = (m) => `${m.provider}/${m.id}`

/** Finds a model by its full label or just the id */
export function findModel(name) {
  const q = String(name).trim().toLowerCase()
  if (!q) return null
  return (
    models.find((m) => modelLabel(m).toLowerCase() === q) ||
    models.find((m) => m.id.toLowerCase() === q) ||
    null
  )
}

export default models