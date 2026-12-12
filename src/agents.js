// ---------------------------------------------------------------------------
// agents.js — the agents of decail (the modes: build, plan...).
//
// This is the catalog the /agent picker builds from. Today there are two, but
// nothing here assumes there are only two: adding an agent is adding a line
// (and tomorrow, a line in <data dir>/config.json, which is already written as
// a placeholder for exactly that: see src/state/config.js).
//
// An agent is a MODE of working, not a model: it says how the agent behaves
// (what it may touch), while the model is who answers (/model).
// ---------------------------------------------------------------------------

export const AGENTS = [
  {
    id: 'build',
    name: 'build',
    desc: 'reads and writes: applies the changes',
    // its own color: it paints its row in /agent and the footer
    color: '#7ee0b8',
  },
  {
    id: 'plan',
    name: 'plan',
    desc: 'read only: proposes before touching anything',
    color: '#b48ef7',
  },
]

/** The agent everyone starts in */
export const DEFAULT_AGENT = 'build'

export const agentById = (id) => AGENTS.find((a) => a.id === String(id || '')) || null

/** The next agent in the list (tab / ⇧tab cycle through ALL of them) */
export function nextAgent(id, dir = 1) {
  const i = AGENTS.findIndex((a) => a.id === id)
  if (i === -1) return AGENTS[0]
  const next = (i + dir + AGENTS.length) % AGENTS.length
  return AGENTS[next]
}

export default AGENTS
