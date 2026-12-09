// ---------------------------------------------------------------------------
// layout.js — computes the rectangle (x, y, w, h) of each screen area
//
//  ┌──────────────────────────────────────────┐
//  │ chats  [#fix-auth] [#refactor] [+]  info │  tabbar      (1 row)
//  ├──────────────────────────────────────────┤
//  │                                          │  separator   (1 row)
//  │            messages (scroll)             │  messages    (the rest)
//  │                                          │
//  ├──────────────────────────────────────────┤
//  │ ⚙ thinking…                   ⌁ 12% 2.4k │  status      (1 row)
//  │ ╭──────────────────────────────────────╮ │
//  │ │ Ask anything…                        │ │  input       (N rows)
//  │ ╰──────────────────────────────────────╯ │
//  │  ⏎ send   ⇧⏎ newline      ^g themes  │  footer      (1 row)
//  └──────────────────────────────────────────┘
// ---------------------------------------------------------------------------

export const MIN_HEIGHT = 12
export const MIN_WIDTH = 40

export function computeLayout(width, height, inputLines, footerLines = 1) {
  const h = Math.max(MIN_HEIGHT, height)
  const w = Math.max(MIN_WIDTH, width)

  const tabbarH = 1
  const sepH = 1
  const statusH = 1
  const footerH = Math.max(1, footerLines)
  const inputH = Math.min(Math.max(1, inputLines), 6) + 2 // border + content

  const messagesH = Math.max(3, h - tabbarH - sepH - statusH - inputH - footerH)

  let y = 0
  const tabbar = { x: 0, y, w, h: tabbarH }
  y += tabbarH
  const separator = { x: 0, y, w, h: sepH }
  y += sepH
  const messages = { x: 0, y, w, h: messagesH }
  y += messagesH
  const status = { x: 0, y, w, h: statusH }
  y += statusH
  const input = { x: 0, y, w, h: inputH }
  y += inputH
  const footer = { x: 0, y, w, h: footerH }

  return { tabbar, separator, messages, status, input, footer, width: w, height: h }
}