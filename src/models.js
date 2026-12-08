// ---------------------------------------------------------------------------
// models.js — catálogo de modelos para /model y el selector con ^D
// ---------------------------------------------------------------------------

export const models = [
  { provider: 'decail', id: 'decail-1', desc: 'motor local de prueba' },
  { provider: 'openai', id: 'gpt-5', desc: 'razonamiento general' },
  { provider: 'openai', id: 'gpt-5-mini', desc: 'rápido y barato' },
  { provider: 'anthropic', id: 'claude-sonnet-4-5', desc: 'equilibrado' },
  { provider: 'anthropic', id: 'claude-opus-4-5', desc: 'el más capaz' },
  { provider: 'google', id: 'gemini-2.5-pro', desc: 'contexto largo' },
  { provider: 'deepseek', id: 'deepseek-chat', desc: 'código' },
  { provider: 'qwen', id: 'qwen3-coder', desc: 'código' },
]

/** Etiqueta "proveedor/modelo" */
export const modelLabel = (m) => `${m.provider}/${m.id}`

/** Busca un modelo por su etiqueta completa o solo por el id */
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