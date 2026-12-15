import type { Window, WeekHistory } from '../types'

// The 7-day window's readings over time, and the chart the open band draws of them: what was used so
// far (green), and a forecast from now to the reset at the rate used so far (yellow, red once it
// would pass 100%). Claude Code keeps no history of the readings, so this mod keeps its own, across
// sessions; before its first reading of a window the line runs straight from 0% at the window's start.

const HOUR = 3_600_000
const DAY = 24 * HOUR
const WEEK = 7 * DAY
// A new point once the percent moves or this long after the last one, and no more than MAX_POINTS
const SAMPLE_MS = 30 * 60_000
const MAX_POINTS = 400
// Readings of one window can name its reset a few seconds apart
const SAME_WINDOW_MS = HOUR

export const EMPTY_WEEK: WeekHistory = { resetsAt: 0, points: [] }

export const GREEN = '#3cc43c'
export const FORECAST = '#f2c94c'
export const OVER = '#e53935'

// The history with this reading added: a reading of a new window starts it over.
export function addReading(hist: WeekHistory, w: Window | null, now: number): WeekHistory {
  if (w === null || w.resetsAt === null || w.resetsAt <= now) return hist
  const same = Math.abs(hist.resetsAt - w.resetsAt) < SAME_WINDOW_MS
  const points = same ? hist.points : []
  const last = points[points.length - 1]
  // `last` is only ever this window's
  if (last && last[1] === w.percent && now - last[0] < SAMPLE_MS) return hist
  // Every other point goes once the list is full, so a long week keeps its shape
  const kept = points.length >= MAX_POINTS ? points.filter((_, i) => i % 2 === 0) : points
  return { resetsAt: w.resetsAt, points: [...kept, [now, w.percent]] }
}

// A stored history, or the empty one when it is not one.
export function toWeek(value: unknown): WeekHistory {
  const v = value as WeekHistory | undefined
  const isPoint = (p: unknown) => Array.isArray(p) && p.length === 2 && p.every(n => typeof n === 'number')
  return v && typeof v.resetsAt === 'number' && Array.isArray(v.points) && v.points.every(isPoint) ? v : EMPTY_WEEK
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const dayLabel = (t: number) => {
  const d = new Date(t)
  return `${MONTHS[d.getMonth()]} ${d.getDate()}`
}

export type WeekChart = { source: string; alt: string; width: number; height: number }

const STYLE =
  '<style>' +
  'svg{--fg:#1d1d1f;--muted:#6e6e73;--faint:rgba(0,0,0,.09)}' +
  '@media (prefers-color-scheme:dark){svg{--fg:#f2f2f2;--muted:#9b9ba1;--faint:rgba(255,255,255,.13)}}' +
  'text{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;font-variant-numeric:tabular-nums;fill:var(--muted);font-size:10px}' +
  '.label{font-family:ui-monospace,"SF Mono",Menlo,Consolas,monospace;font-size:9px;letter-spacing:.14em}' +
  '</style>'

const fmt = (n: number) => (n < 10 && n > 0 && Math.round(n * 10) % 10 !== 0 ? n.toFixed(1) : String(Math.round(n)))

// The chart of the 7-day window, or null without a reading that says where the window is.
export function weekChart(hist: WeekHistory, w: Window | null, now: number, width = 340, height = 150): WeekChart | null {
  if (w === null || w.resetsAt === null || w.resetsAt <= now) return null
  const start = w.resetsAt - WEEK
  const elapsed = Math.max(0, now - start)
  const perDay = elapsed > 0 ? (w.percent / elapsed) * DAY : 0
  // The forecast waits for half a day of the window: before that one busy morning reads as a week.
  const projected = elapsed >= DAY / 2 ? (w.percent * WEEK) / elapsed : null
  const forecastColor = projected !== null && projected >= 100 ? OVER : FORECAST
  const top = Math.max(100, projected === null ? 0 : Math.ceil(projected / 50) * 50)

  // The plot: room on the left for the percent labels, at the top for the heading, under it for the days
  const L = 30
  // The end's dot and label end at the right edge, so the chart sits flush with the band's
  const R = width - 5
  const T = 22
  const B = height - 34
  const x = (t: number) => L + ((Math.min(Math.max(t, start), w.resetsAt) - start) / WEEK) * (R - L)
  const y = (p: number) => B - (Math.min(Math.max(p, 0), top) / top) * (B - T)
  const pt = (t: number, p: number) => `${x(t).toFixed(1)},${y(p).toFixed(1)}`

  const parts: string[] = [STYLE, `<text class="label" x="0" y="10">7-DAY LIMIT</text>`]
  // Gridlines at 0, 50 and 100% (and the top when the forecast runs past 100%), 100% dashed; 50% goes
  // once the top is far enough up that its label would run into 0% and 100%
  for (const p of [...new Set(top > 200 ? [0, 100, top] : [0, 50, 100, top])]) {
    parts.push(`<line x1="${L}" y1="${y(p)}" x2="${R}" y2="${y(p)}" stroke="var(--faint)" stroke-width="1"${p === 100 ? ' stroke-dasharray="4 3"' : ''}/>`)
    parts.push(`<text x="${L - 4}" y="${y(p) + 3.5}" text-anchor="end">${p}%</text>`)
  }
  // Each day's start, its date under the first, the middle one and the last
  for (let i = 0; i <= 7; i++) {
    const t = start + i * DAY
    parts.push(`<line x1="${x(t)}" y1="${B}" x2="${x(t)}" y2="${B + 3}" stroke="var(--muted)" stroke-width="1"/>`)
    if (i === 0 || i === 7 || i === 3) parts.push(`<text x="${x(t)}" y="${B + 14}" text-anchor="${i === 0 ? 'start' : i === 7 ? 'end' : 'middle'}">${dayLabel(t)}</text>`)
  }
  // Now, a faint line top to bottom
  parts.push(`<line x1="${x(now)}" y1="${T}" x2="${x(now)}" y2="${B}" stroke="var(--faint)" stroke-dasharray="2 3"/>`)

  // What was used: from 0% at the start, through the readings of this window, to now
  const readings = hist.points.filter(([t]) => t >= start && t <= now)
  const used = [pt(start, 0), ...readings.map(([t, p]) => pt(t, p)), pt(now, w.percent)]
  if (projected !== null) {
    parts.push(`<polygon points="${pt(now, w.percent)} ${pt(w.resetsAt, projected)} ${pt(w.resetsAt, 0)} ${pt(now, 0)}" fill="${forecastColor}" fill-opacity=".08"/>`)
    parts.push(`<line x1="${x(now)}" y1="${y(w.percent)}" x2="${x(w.resetsAt)}" y2="${y(projected)}" stroke="${forecastColor}" stroke-width="1.5"/>`)
    parts.push(`<circle cx="${x(w.resetsAt)}" cy="${y(projected)}" r="3" fill="none" stroke="${forecastColor}" stroke-width="1.5"/>`)
    parts.push(`<text x="${x(w.resetsAt)}" y="${y(projected) - 7}" text-anchor="end" font-weight="600" style="fill:${forecastColor}">${Math.round(projected)}%</text>`)
  }
  parts.push(`<polyline points="${used.join(' ')}" fill="none" stroke="${GREEN}" stroke-width="1.5" stroke-linejoin="round"/>`)
  parts.push(`<circle cx="${x(now)}" cy="${y(w.percent)}" r="3" fill="none" stroke="${GREEN}" stroke-width="1.5"/>`)

  const summary = projected === null ? 'Too early in the window to forecast' : `Averaging ${fmt(perDay)}% a day · ${Math.round(projected)}% by the reset`
  parts.push(`<text x="${width}" y="${height - 4}" text-anchor="end" font-size="13" style="fill:var(--fg)">${summary}</text>`)
  const alt = `7-day limit: ${Math.round(w.percent)}% used. ${summary}.`
  return { source: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${parts.join('')}</svg>`, alt, width, height }
}
