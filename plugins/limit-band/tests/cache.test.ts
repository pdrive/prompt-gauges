import type { On } from 'claude-code'
import { expect, mock, test, type Engine } from 'claude-code/testing'

import { fmtApprox } from '../hooks/format'
import { isPriceTable, parsePricing } from '../hooks/live-prices'
import { applyRequest, EMPTY_CACHE, EMPTY_TOTALS, inferCause, isBreak } from '../hooks/model'
import { keptWarmUsd, requestCostUsd, setLivePrices, writeCostUsd } from '../hooks/pricing'
import { parseTtl } from '../hooks/ttl'

const T0 = Date.parse('2026-10-04T10:00:00Z')
const MINUTE = 60_000
const OPUS = 'claude-opus-5-5'

// A 5 minute entry keeps the tests that move the clock short: its ticks are few.
type Body = Parameters<typeof test>[1]
const withOptions = (options: Record<string, unknown>) => (name: string, body: Body) => test(name, options as never, body as never)
const fiveMinute = withOptions({ options: { ttl: '5m' }, timeoutMs: 30_000 })
const slow = withOptions({ timeoutMs: 30_000 })
const idleCap = withOptions({ options: { ttl: '5m', idle_cap: '1h' }, timeoutMs: 60_000 })

type Use = { read: number; written: number; uncached: number; output: number; model?: string }

// The engine beneath the mod: a clock the test moves, a store in memory, toasts collected, a model
// request that answers with whatever the test set, and a fork that counts its calls. A test that
// passes `staleStore` gets a store that reads the price record as missing while `staleStore.isStale`
// is set: what a separate process finds when it read the store before another process wrote it.
async function boot($: Engine, on: On, transcript: { path: string; tail: string } = { path: '', tail: '' }, staleStore: { isStale: boolean } | null = null) {
  const clock = mock.clock(on, { now: T0 })
  if (staleStore) {
    const kept = new Map<string, unknown>()
    on('store.get', (_$, e) => ({ value: staleStore.isStale && e.key === 'prices' ? undefined : kept.get(e.key) }) as never)
    on('store.set', (_$, e) => {
      kept.set(e.key, JSON.parse(JSON.stringify(e.value)))
      return { value: undefined } as never
    })
    on('store.delete', (_$, e) => {
      kept.delete(e.key)
      return { value: undefined } as never
    })
    on('store.keys', () => ({ value: [...kept.keys()] }) as never)
  } else {
    mock.store(on, {})
  }
  const toasts: string[] = []
  on('ui.toast', (_$, e) => {
    toasts.push(e.text)
    return { value: undefined } as never
  })
  on('ui.render', () => ({ type: 'Text', props: {}, children: ['drawn by Claude Code'] }) as never)

  let current: Use = { read: 0, written: 0, uncached: 0, output: 0 }
  on('turn.step', async function* (_$, e) {
    yield { kind: 'text', index: 0, text: 'ok' } as never
    return {
      turnId: e.turnId,
      index: e.index,
      answer: 'ok',
      toolUses: [],
      stopReason: 'end_turn',
      usage: {
        input_tokens: current.uncached,
        output_tokens: current.output,
        cache_read_input_tokens: current.read,
        cache_creation_input_tokens: current.written,
        model: current.model ?? OPUS,
      },
    } as never
  })

  on('turn.start', (_$, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_$, e) => ({ text: e.answer }))

  const fork = {
    calls: 0,
    // What a ping reads back; the test replaces it to slow a ping down or fail it.
    answer: async (): Promise<unknown> => ({
      isAnswered: true,
      text: 'ok',
      usage: { input_tokens: 12, output_tokens: 3, cache_read_input_tokens: 61_000, cache_creation_input_tokens: 0 },
    }),
  }
  on('model.fork', async () => {
    fork.calls += 1
    return { value: await fork.answer() } as never
  })

  // Where the session's transcript is, as the mod finds it: one find, then the tail of the file.
  on('session.id', () => ({ value: 'session-1' }) as never)
  on('env.get', () => ({ value: undefined }) as never)
  // The price page fails in a test unless the test says otherwise, so the built-in table prices every
  // request here; each time it is asked for is counted.
  const page = { calls: 0, respond: (): unknown => ({ status: 503, ok: false, headers: {}, text: '' }) }
  on('http.fetch', () => {
    page.calls += 1
    return { value: page.respond() } as never
  })
  // The folders `mkdir` made, as the file system holds them: a second `mkdir` of one fails, as on disk.
  const folders = new Set<string>()
  on('process.run', (_$, e) => {
    const [program, ...args] = e.argv
    if (program === '/bin/mkdir') {
      const path = args[args.length - 1]!
      const isNew = !folders.has(path)
      folders.add(path)
      return { value: { exitCode: isNew || args[0] === '-p' ? 0 : 1, stdout: '', stderr: '' } } as never
    }
    if (program === '/bin/rmdir') {
      folders.delete(args[0]!)
      return { value: { exitCode: 0, stdout: '', stderr: '' } } as never
    }
    return { value: { exitCode: 0, stdout: program === '/usr/bin/find' ? transcript.path : transcript.tail, stderr: '' } } as never
  })
  on('classic.SessionStart', () => ({}) as never)
  on('session.end', () => ({ sessionId: 'session-1' }) as never)
  on('session.start', () => ({ cwd: '/work' }))
  on('command.register', () => ({ value: undefined }) as never)
  // Where the session draws; a test moves it to the Desktop.
  const surfaces: string[] = ['terminal']
  on('session.surfaces', () => ({ value: [...surfaces] }) as never)
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })

  const request = async (use: Use, extra: Record<string, unknown> = {}) => {
    current = use
    const step = $.turn.step({ turnId: 't1', index: 0, model: use.model ?? OPUS, messageCount: 1, ...extra } as never)
    for await (const chunk of step) void chunk
    await step.result
  }
  return { clock, toasts, fork, request, surfaces, page }
}

// The command, as the person types it.
const keepWarmOn = ($: Engine) => $.command.run({ command: 'limit-band', args: 'keep on' } as never)
const keepWarmOff = ($: Engine) => $.command.run({ command: 'limit-band', args: 'keep off' } as never)
const openDetail = ($: Engine) => $.command.run({ command: 'limit-band', args: '' } as never)
const closeDetail = ($: Engine) => $.command.run({ command: 'limit-band', args: 'less' } as never)

const BAND = (columns: number) =>
  ({ hasSurvey: false, isWorking: false, maxRows: 20, bodyColumns: columns, scroll: { offset: 0, bodyRows: 20 }, view: {} }) as never

const band = ($: Engine, surface: 'terminal' | 'desktop', columns = 200) =>
  $.ui.mount({ plugin: 'limit-band', surface, component: 'AbovePrompt', props: BAND(columns) })

const textsOf = async (ui: { findAll: (q: { type: string }) => Promise<{ text: string }[]> }) =>
  (await ui.findAll({ type: 'Text' })).map(t => t.text).join('')

// What a person can read on the band: its text, and on the Desktop what each drawing says.
const readableOf = async (ui: { findAll: (q: { type: string }) => Promise<{ text?: string; props: { alt?: unknown } }[]> }) =>
  (await ui.findAll({ type: 'Text' })).map(t => t.text).join('') + ' ' + (await ui.findAll({ type: 'Svg' })).map(s => String(s.props.alt)).join(' ')

// The Desktop's drawings, by what each says.
const altsOf = async (ui: { findAll: (q: { type: string }) => Promise<{ props: { alt?: unknown; isInteractive?: unknown } }[]> }) =>
  (await ui.findAll({ type: 'Svg' })).map(s => ({ alt: String(s.props.alt), isInteractive: s.props.isInteractive === true }))

// The color of the collapsed Desktop row's "warm": green on, orange paused, red off.
const warmerColor = async (ui: { findAll: (q: { type: string }) => Promise<{ text: string; props: { color?: unknown } }[]> }) =>
  (await ui.findAll({ type: 'Text' })).find(t => t.text === 'warm' || t.text === 'paused')?.props.color

// The band's own buttons, without the rows of keep-warm choices the open Desktop band shows.
const mainLabelsOf = async (ui: { findAll: (q: { type: string }) => Promise<{ props: { key?: unknown; label?: unknown } }[]> }) =>
  (await ui.findAll({ type: 'Button' })).filter(b => !/^(lead|cap):/.test(String(b.props.key))).map(b => b.props.label)

const labelsOf = async (ui: { findAll: (q: { type: string }) => Promise<{ props: { label?: unknown } }[]> }) =>
  (await ui.findAll({ type: 'Button' })).map(b => b.props.label)

// How a drawn node reads in a terminal: text as it is, a button as "[ label ]", the pieces of a row
// side by side (a row's column gap between them, a Box of fixed width taking that width) and the rows
// of a column one under another.
type DrawnProps = { flexDirection?: string; columnGap?: number; label?: string; width?: number; color?: string; backgroundColor?: string }
type Node = { type?: string; props?: DrawnProps; children?: unknown[] }

const textIn = (node: unknown): string => (typeof node === 'string' ? node : ((node as Node).children ?? []).map(textIn).join(''))

function rowsOf(node: unknown): string[] {
  if (typeof node === 'string') return [node]
  const n = node as Node
  if (n.type === 'Button') return [`[ ${n.props?.label} ]`]
  if (n.type !== 'Box') return [textIn(node)]
  const kids = (n.children ?? []).map(rowsOf)
  if (n.props?.flexDirection === 'column') return kids.flat()
  const row = kids.map(k => k.join(' ')).join(' '.repeat(n.props?.columnGap ?? 0))
  return [typeof n.props?.width === 'number' ? row.padEnd(n.props.width) : row]
}

// The columns a drawn row takes: its texts and buttons side by side with the row's gaps between.
function cellsIn(node: unknown): number {
  const n = node as Node
  if (typeof node === 'string') return node.length
  if (n.type === 'Button') return (n.props?.label?.length ?? 0) + 4
  if (n.type !== 'Box') return textIn(node).length
  const kids = (n.children ?? []).map(cellsIn)
  const own = n.props?.flexDirection === 'column' ? Math.max(0, ...kids) : kids.reduce((a, b) => a + b, 0) + (n.props?.columnGap ?? 0) * Math.max(0, kids.length - 1)
  return typeof n.props?.width === 'number' ? Math.max(own, n.props.width) : own
}

// The drawn rows wider than the room they have: text that would wrap or be cut.
function overflowing(node: unknown, width: number): string[] {
  const n = node as Node
  if (typeof node === 'string' || n.type !== 'Box') return []
  if (n.props?.flexDirection !== 'column') return cellsIn(node) > width ? [rowsOf(node).join(' ')] : []
  return (n.children ?? []).flatMap(k => overflowing(k, width))
}

// The lines the band takes, the line another mod drew under it included.
function linesOf(node: unknown): number {
  const n = node as Node
  if (typeof node === 'string' || n.type !== 'Box') return 1
  const kids = (n.children ?? []).map(linesOf)
  return n.props?.flexDirection === 'column' ? kids.reduce((a, b) => a + b, 0) : Math.max(1, ...kids)
}

// Every color a terminal Text names: the band draws in the person's theme, so each is a theme key.
function colorsIn(node: unknown, out: string[] = []): string[] {
  const n = node as Node
  if (typeof node === 'string' || !n) return out
  if (n.type === 'Text' && n.props?.color) out.push(n.props.color)
  if (n.type === 'Text' && n.props?.backgroundColor) out.push(n.props.backgroundColor)
  for (const k of n.children ?? []) colorsIn(k, out)
  return out
}

const WIDTHS = [...Array.from({ length: 91 }, (_, i) => 40 + i), 140, 160, 200, 250]

// At every width the terminal band draws no row wider than itself, its buttons are whole, and the
// text holds every part in `parts`.
async function expectBandFits($: Engine, state: string, parts: readonly string[] = []) {
  for (const columns of WIDTHS) {
    const ui = await band($, 'terminal', columns)
    const [root] = await ui.findAll({ type: 'Box' })
    expect(overflowing(root, columns), `${state}, ${columns} wide: a row wider than the band`).toEqual([])
    const text = (await textsOf(ui)) + (await labelsOf(ui)).join(' ')
    for (const part of parts) expect(text, `${state}, ${columns} wide: ${part}`).toContain(part)
    await ui.unmount()
  }
}

// Three requests of a long conversation: 97% of the last one read from the cache.
const THREE: Use[] = [
  { read: 0, written: 60_400, uncached: 30, output: 300 },
  { read: 60_000, written: 1_500, uncached: 40, output: 250 },
  { read: 61_000, written: 2_000, uncached: 60, output: 350 },
]

test('every cache break names its cause', () => {
  const base = { gapMs: 5 * MINUTE, ttlMs: 60 * MINUTE, prevModel: OPUS, model: OPUS, pending: null }
  const rows: [string, Parameters<typeof inferCause>[0], string][] = [
    ['idle past the entry life', { ...base, gapMs: 63 * MINUTE }, 'expired after 63m idle'],
    ['expiry beats a model switch', { ...base, gapMs: 90 * MINUTE, model: 'claude-sonnet-5-5' }, 'expired after 90m idle'],
    ['a resumed session that lapsed', { ...base, gapMs: null, pending: { kind: 'idle', idleMs: 150 * MINUTE } }, 'expired after 2h 30m idle'],
    ['the model changed', { ...base, model: 'claude-sonnet-5-5' }, 'model switched'],
    ['a compaction ran', { ...base, pending: { kind: 'compacted' } }, 'compacted'],
    ['/clear ran', { ...base, gapMs: null, prevModel: '', pending: { kind: 'cleared' } }, 'cleared'],
    ['nothing else explains it', base, 'prefix changed (system prompt, tools or MCP servers)'],
  ]
  for (const [name, input, cause] of rows) expect(inferCause(input), name).toBe(cause)

  // A break writes more than 20K tokens and reads less than half of what the last request cached.
  expect(isBreak(20_000, 0, 60_000), 'a small write').toBe(false)
  expect(isBreak(60_000, 0, 0), 'no earlier request to lose a prefix from').toBe(false)
  expect(isBreak(30_000, 25_000, 25_000), 'a big new message on a prefix that was read').toBe(false)
  expect(isBreak(30_000, 30_000, 60_000), 'half of the prefix still read').toBe(false)
  expect(isBreak(30_000, 29_999, 60_000), 'less than half read').toBe(true)
  expect(isBreak(60_000, 0, 60_000), 'the prefix was lost').toBe(true)
})

test('the entry life is read from the newest cache write in the transcript', () => {
  const line = (h: number, m: number) =>
    JSON.stringify({ type: 'assistant', message: { usage: { cache_creation: { ephemeral_1h_input_tokens: h, ephemeral_5m_input_tokens: m } } } })
  expect(parseTtl(`cut off mid-line {"x":\n${line(0, 9000)}\n${line(4000, 0)}\n`)).toBe(60 * MINUTE)
  expect(parseTtl(`${line(4000, 0)}\n${line(0, 9000)}\n{"type":"user"}\n`)).toBe(5 * MINUTE)
  expect(parseTtl(`${line(0, 0)}\n{"type":"user"}\n`)).toBeNull()
})

// Rows as Anthropic's pricing page prints them, links and footnote marks included.
const PAGE = `## Model pricing

| Model | Base input tokens | 5m cache writes | 1h cache writes | Cache hits and refreshes | Output tokens |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Claude Mythos 5.1 ([limited availability](https://support.claude.com/en/articles/1)) | $10 / MTok | $12.50 / MTok | $20 / MTok | $0.25 / MTok<sup>1</sup> | $50 / MTok |
| Claude Opus 5.5 | $4 / MTok | $5 / MTok | $8 / MTok | $0.20 / MTok<sup>2</sup> | $20 / MTok |
| Claude Opus 4 ([retired, except on Google Cloud](https://platform.claude.com/docs/en/about-claude/model-deprecations)) | $15 / MTok | $18.75 / MTok | $30 / MTok | $1.50 / MTok | $75 / MTok |
| Claude Haiku 5.5 (for prompts up to 100,000 tokens) | $0.10 / MTok | $0.125 / MTok | $0.20 / MTok | $0.01 / MTok | $0.50 / MTok |
| Claude Haiku 5.5 (for prompts over 100,000 tokens) | $0.50 / MTok | $0.625 / MTok | $1 / MTok | $0.05 / MTok | $2.50 / MTok |
| Claude Haiku 3.5 ([retired, except on Google Cloud](https://platform.claude.com/docs/en/about-claude/model-deprecations)) | $0.80 / MTok | $1 / MTok | $1.60 / MTok | $0.08 / MTok | $4 / MTok |

## Batch processing
`

test("Anthropic's price table is read by column, every row named", () => {
  const prices = new Map(parsePricing(PAGE))
  expect([...prices.keys()].sort()).toEqual(['claude-3-5-haiku', 'claude-haiku-5-5', 'claude-mythos-5-1', 'claude-opus-4', 'claude-opus-5-5'])
  expect(prices.get('claude-opus-5-5')).toEqual({ input: 4, write5m: 5, write1h: 8, read: 0.2, output: 20 })
  expect(prices.get('claude-opus-4')).toEqual({ input: 15, write5m: 18.75, write1h: 30, read: 1.5, output: 75 })
  expect(prices.get('claude-haiku-5-5')).toEqual({
    upTo: 100_000,
    small: { input: 0.1, write5m: 0.125, write1h: 0.2, read: 0.01, output: 0.5 },
    large: { input: 0.5, write5m: 0.625, write1h: 1, read: 0.05, output: 2.5 },
  })

  // A page that changed its shape never replaces a good table: each of these reads as nothing.
  const opus = '| Claude Opus 5.5 | $4 / MTok | $5 / MTok | $8 / MTok | $0.20 / MTok<sup>2</sup> | $20 / MTok |'
  const doubts: [string, string][] = [
    ['a column renamed', PAGE.replace('5m cache writes', '5 minute writes')],
    ['a price that is not dollars a million', PAGE.replace(opus, opus.replace('$20 / MTok', 'contact us'))],
    ['a cache read above its input price', PAGE.replace(opus, opus.replace('$0.20 / MTok', '$9 / MTok'))],
    ['a model row it cannot name', PAGE.replace('Claude Opus 5.5', 'Claude Opus Preview')],
    ['one Haiku 5.5 tier without the other', PAGE.replace(/^.*prompts over 100,000.*$/m, '')],
    ['fewer than three models', PAGE.split('\n').filter(l => !/Claude (Mythos|Opus|Haiku 3)/.test(l)).join('\n')],
  ]
  for (const [name, page] of doubts) expect(parsePricing(page), name).toBeNull()

  // A table kept from an earlier read is used only in the shape a read makes.
  expect(isPriceTable(parsePricing(PAGE)), 'what a read makes').toBe(true)
  const opusPrice = { input: 4, write5m: 5, write1h: 8, read: 0.2, output: 20 }
  const damaged: [string, unknown][] = [
    ['nothing saved', undefined],
    ['an empty table', []],
    ['an entry that is not a pair', [['claude-opus-5-5']]],
    ['a price that is text', [['claude-opus-5-5', { ...opusPrice, read: '0.2' }]]],
    ['a tiered price missing its larger tier', [['claude-haiku-5-5', { upTo: 100_000, small: opusPrice }]]],
    ['a negative price', [['claude-opus-5-5', { ...opusPrice, output: -1 }]]],
  ]
  for (const [name, entries] of damaged) expect(isPriceTable(entries), name).toBe(false)
})

// The price page is asked for at most once a day, the day counted from the last time it was asked,
// so a page that keeps failing is not asked again by every session that starts, and sessions that
// start together ask once between them.
slow('the price page is asked for at most once a day, when it fails and when sessions start together', async ($, on) => {
  // Sessions that start together each read the store before any of them writes it (`staleStore`).
  const store = { isStale: false }
  const { clock, page } = await boot($, on, undefined, store)
  const settle = () => new Promise(resolve => setTimeout(resolve, 20))
  const start = async () => {
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
    await settle()
  }
  try {
    await settle()
    expect(page.calls, 'the first session asks').toBe(1)
    await start()
    await start()
    expect(page.calls, 'later sessions that day do not, though the page failed').toBe(1)
    await clock.advance(24 * 60 * MINUTE)
    store.isStale = true
    await start()
    await start()
    await start()
    store.isStale = false
    expect(page.calls, 'three sessions starting together a day later ask once').toBe(2)
    await clock.advance(24 * 60 * MINUTE)
    page.respond = () => ({ status: 200, ok: true, headers: {}, text: PAGE })
    await start()
    expect(page.calls, 'a day later it asks again').toBe(3)
    await start()
    expect(page.calls, 'and after a good read, not again that day').toBe(3)
  } finally {
    setLivePrices(null)
  }
})

// Dollars to the billionth, so float rounding in a sum never reads as a different price.
const usd = (v: number | null) => (v === null ? null : Math.round(v * 1e9) / 1e9)

test('a request is priced at the tier its own prompt falls in, and the page wins over the built-in table', () => {
  setLivePrices(null)
  const haiku = 'claude-haiku-5-5'
  // A 1 hour write of 10K tokens: 20 cents a million in a short prompt, a dollar in one past 100K.
  expect(usd(writeCostUsd(haiku, 10_000, 60 * MINUTE, 50_000))).toBe(usd(0.002))
  expect(usd(writeCostUsd(haiku, 10_000, 60 * MINUTE, 150_000))).toBe(usd(0.01))
  const long = { read: 90_000, written: 10_000, uncached: 1_000, output: 1_000 }
  expect(usd(requestCostUsd(haiku, long, 60 * MINUTE))).toBe(usd((1_000 * 0.5 + 90_000 * 0.05 + 10_000 * 1 + 1_000 * 2.5) / 1e6))
  expect(usd(requestCostUsd('claude-opus-5-5[1m]', long, 5 * MINUTE))).toBe(usd((1_000 * 4 + 90_000 * 0.2 + 10_000 * 5 + 1_000 * 20) / 1e6))
  expect(writeCostUsd('claude-unknown-9', 10_000, 60 * MINUTE)).toBeNull()

  // The band's write cost follows the whole request's prompt, not the write alone: 30K written in a
  // 121K prompt is a long-prompt write at a dollar a million, not 20 cents.
  const usage = { model: haiku, input_tokens: 1_000, cache_read_input_tokens: 90_000, cache_creation_input_tokens: 30_000, output_tokens: 500 }
  const { next } = applyRequest({ cache: EMPTY_CACHE, history: [], totals: EMPTY_TOTALS, breaks: [] },
    { startedAt: T0, usage: usage as never, ttlMs: 60 * MINUTE }, null)
  expect(usd(next.totals.writeCostUsd)).toBe(usd(0.03))

  setLivePrices([['claude-opus-5-5', { input: 1, write5m: 1, write1h: 1, read: 1, output: 1 }]])
  expect(writeCostUsd('claude-opus-5-5', 1_000_000, 60 * MINUTE)).toBe(1)
  // A model the page did not list still has its built-in price.
  expect(writeCostUsd('claude-haiku-4-5', 1_000_000, 60 * MINUTE)).toBe(2)
  // A million tokens kept warm paid the read price, 0.1, instead of the hour write price, 2.
  expect(usd(keptWarmUsd('claude-haiku-4-5', 1_000_000, 60 * MINUTE))).toBe(usd(1.9))
  setLivePrices(null)

  // How an estimate reads: a loss early in a session (writes not yet paid back) never prints a
  // symbol pair such as "-< $0.01".
  const shown: [number, string][] = [[0.31, '~$0.31'], [0.003, '< $0.01'], [-0.06, '-$0.06'], [-0.007, '-$0.01'], [-0.003, '~$0.00'], [-140, '-$140']]
  for (const [usd, text] of shown) expect(fmtApprox(usd), String(usd)).toBe(text)
})

fiveMinute('a rebuilt cache is explained once, and subagent requests do not count', async ($, on) => {
  const { clock, toasts, request } = await boot($, on)
  // The first request of a session writes the whole context and is no break.
  await request({ read: 0, written: 182_000, uncached: 20, output: 300 })
  expect(toasts).toEqual([])

  // A subagent's request reads and writes entries of its own.
  await request({ read: 0, written: 90_000, uncached: 0, output: 10 }, { agentId: 'agent-1' })
  expect(toasts).toEqual([])

  await clock.advance(63 * MINUTE)
  await request({ read: 0, written: 182_000, uncached: 20, output: 300 })
  // The warning that the entry was about to lapse came first, while keep warm was off.
  expect(toasts).toEqual(['Cache expires in 40s · Warm now to keep it', 'Cache rebuilt · 182K tokens re-written · expired after 63m idle'])

  await openDetail($)
  const text = await textsOf(await band($, 'terminal'))
  // Two main requests: the subagent's one is not among them.
  expect(text).toContain('2 requests')
  expect(text).toContain('182K re-written')
  expect(text).toContain('expired after 63m idle')
})

fiveMinute('a big new message on a cached prefix is no break, and a lost prefix is', async ($, on) => {
  const { toasts, request } = await boot($, on)
  await request({ read: 0, written: 25_000, uncached: 20, output: 300 })
  // A large file read early on: 30K tokens written, the 25K prefix still read.
  await request({ read: 25_000, written: 30_000, uncached: 20, output: 300 })
  expect(toasts).toEqual([])

  await request({ read: 0, written: 55_000, uncached: 20, output: 300 })
  expect(toasts).toEqual(['Cache rebuilt · 55K tokens re-written · prefix changed (system prompt, tools or MCP servers)'])
})

fiveMinute('a resumed session starts from the context it had, so a lapsed one is a break and a warm one is not', async ($, on) => {
  const { toasts, request } = await boot($, on)
  const resume = (idleSeconds: number, isExpired: boolean) =>
    $.classic.SessionStart({ source: 'resume', seconds_since_last_response: idleSeconds, context_tokens: 150_000, prompt_cache_likely_expired: isExpired, model: OPUS } as never)

  await resume(100, false)
  await request({ read: 150_000, written: 30_000, uncached: 20, output: 300 })
  expect(toasts).toEqual([])

  await resume(7200, true)
  await request({ read: 0, written: 180_000, uncached: 20, output: 300 })
  expect(toasts).toEqual(['Cache rebuilt · 180K tokens re-written · expired after 2h idle'])
})

fiveMinute('the first request after /clear is told apart from a fresh session, and the totals start over', async ($, on) => {
  const { toasts, request } = await boot($, on)
  await request({ read: 0, written: 60_000, uncached: 20, output: 300 })
  await $.session.end({ reason: 'clear' } as never)
  await request({ read: 0, written: 60_000, uncached: 20, output: 300 })
  expect(toasts).toEqual(['Cache rebuilt · 60K tokens re-written · cleared'])
  await openDetail($)
  expect(await textsOf(await band($, 'terminal'))).toContain('1 request')
})

fiveMinute('keep warm pings once at the lead time and restarts the entry', async ($, on) => {
  const { clock, toasts, fork, request } = await boot($, on)
  await keepWarmOn($)
  await request({ read: 0, written: 60_000, uncached: 30, output: 100 })

  // A 5 minute entry has 40 seconds of lead: nothing before it, one ping at it.
  await clock.advance(250 * 1000)
  expect(fork.calls).toBe(0)
  await clock.advance(15 * 1000)
  expect(fork.calls).toBe(1)

  // The ping started at 4:20 and restarted the entry then, so it is warm well past the first expiry.
  await clock.advance(30 * 1000)
  const ui = await band($, 'terminal')
  expect(await textsOf(ui)).toMatch(/4:[0-9]{2}/)
  // The count of pings is in the detail, never on the closed band.
  expect(await textsOf(ui)).not.toContain('warm ping')
  await ui.press({ key: 'more' })
  expect(await textsOf(ui)).toMatch(/1 warm ping · \d+K tokens read · cost saved ~\$\d+\.\d\d/)
  // And the ping says what it did, as Warm now does.
  expect(toasts).toEqual([expect.stringMatching(/^Cache warmed · \d+K tokens read · cost saved ~\$/)])
})

fiveMinute('a ping that finds the cache already gone says it rebuilt it and does not count as keeping it warm', async ($, on) => {
  const { clock, toasts, fork, request } = await boot($, on)
  await keepWarmOn($)
  await request({ read: 0, written: 60_000, uncached: 30, output: 100 })
  fork.answer = async () => ({
    isAnswered: true,
    text: 'ok',
    usage: { input_tokens: 12, output_tokens: 3, cache_read_input_tokens: 0, cache_creation_input_tokens: 61_000 },
  })

  await clock.advance(265 * 1000)
  expect(fork.calls).toBe(1)
  expect(toasts).toEqual(['The cache had already expired, so the background request rebuilt it · 61K tokens written, timer restarted · ~$0.31'])

  // The rebuilt entry is warm from the ping on, and the keep-warm row does not call it a kept-warm ping.
  await clock.advance(30 * 1000)
  expect(fork.calls).toBe(1)
  await openDetail($)
  const text = await textsOf(await band($, 'terminal', 200))
  expect(text).toMatch(/● 4:[0-9]{2}/)
  expect(text).toContain('No ping has kept it warm yet · 1 rebuilt a lapsed cache · cost ~$0.31')
})

fiveMinute('keep warm waits for a running turn, and pings once it ends', async ($, on) => {
  const { clock, fork, request } = await boot($, on)
  await keepWarmOn($)
  await request({ read: 0, written: 60_000, uncached: 30, output: 100 })
  await $.turn.start({ text: 'go on', turnId: 't2' })
  await clock.advance(280 * 1000)
  expect(fork.calls).toBe(0)

  await $.turn.complete({ answer: 'done', durationMs: 1000, isAborted: false, turnId: 't2', reason: 'answer', usage: null } as never)
  await clock.advance(2 * 1000)
  expect(fork.calls).toBe(1)
})

fiveMinute('keep warm never runs two pings at once and does not retry a failed one', async ($, on) => {
  const { clock, toasts, fork, request } = await boot($, on)
  await keepWarmOn($)
  await request({ read: 0, written: 60_000, uncached: 30, output: 100 })

  // A slow ping: the ticks that land while it is in flight start no second one.
  fork.answer = async () => {
    await clock.sleep(20_000)
    return { isAnswered: false, reason: 'api-error', status: 529, error: 'overloaded', usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } }
  }
  await clock.advance(262 * 1000)
  expect(fork.calls).toBe(1)
  await clock.advance(30 * 1000)
  expect(toasts).toEqual(['Keep warm skipped: the API answered 529 (overloaded)'])
  // The failure skips this expiry instead of retrying every second.
  await clock.advance(10 * 1000)
  expect(fork.calls).toBe(1)
})

idleCap('keep warm stops once the person has been idle past the cap', async ($, on) => {
  const { clock, fork, request } = await boot($, on)
  await keepWarmOn($)
  await request({ read: 0, written: 60_000, uncached: 30, output: 100 })

  // The first lead time after the hour finds the person idle past the cap.
  await clock.advance(66 * MINUTE)
  const pinged = fork.calls
  expect(pinged).toBeGreaterThan(5)
  // Closed, the terminal's Warm button says it, unhighlighted like off, and takes no row of its own.
  const closed = await band($, 'terminal')
  expect((await closed.find({ key: 'keep' }))?.props.label).toBe('Warm: paused ▴')
  expect((await closed.find({ key: 'keep' }))?.props.variant).toBeUndefined()
  expect(JSON.stringify(await closed.find({ key: 'keep' }))).toContain('"color":"warning"')
  expect(await readableOf(closed)).not.toContain('Paused')
  await closed.unmount()
  // Open, the keep-warm row says why.
  await openDetail($)
  expect(await readableOf(await band($, 'terminal'))).toMatch(/Paused(: no renewal past| at) 1h idle\./)
  await closeDetail($)
  // Collapsed, the Desktop says it as the terminal does: "paused" in orange in place of "warm".
  const desk = await band($, 'desktop')
  expect(await warmerColor(desk)).toBe('#ff9800')
  expect(await textsOf(desk)).toContain('paused')
  await desk.unmount()

  await clock.advance(10 * MINUTE)
  expect(fork.calls).toBe(pinged)
})

fiveMinute('warn once with keep warm off, and Warm now pings once on demand', async ($, on) => {
  const { clock, toasts, fork, request } = await boot($, on)
  await request({ read: 0, written: 60_000, uncached: 30, output: 100 })
  await clock.advance(270 * 1000)
  expect(toasts).toEqual(['Cache expires in 40s · Warm now to keep it'])
  expect(fork.calls).toBe(0)

  // Warm now is in the detail, with a key of its own while the band has the focus.
  await openDetail($)
  const ui = await band($, 'terminal')
  expect((await ui.find({ key: 'warm' }))?.props.hotkey).toBe('w')
  await ui.press({ key: 'warm' })
  expect(fork.calls).toBe(1)
  // What it saved: 61K tokens at the 5 minute write price, $5 a million, less the $0.20 read price.
  expect(toasts[1]).toBe('Cache warmed · 61K tokens read · cost saved ~$0.29')
})

fiveMinute('Warm now does nothing while a turn runs, and never pings twice at once', async ($, on) => {
  const { clock, toasts, fork, request, surfaces } = await boot($, on)
  await request({ read: 0, written: 60_000, uncached: 30, output: 100 })
  await openDetail($)
  const ui = await band($, 'terminal')

  await $.turn.start({ text: 'go on', turnId: 't2' })
  await ui.press({ key: 'warm' })
  expect(fork.calls).toBe(0)
  expect(toasts).toEqual(['Claude is working bro. No point warming cache 😎'])
  await $.turn.complete({ answer: 'done', durationMs: 1000, isAborted: false, turnId: 't2', reason: 'answer', usage: null } as never)

  // While a ping is on its way the button says so, and a second press makes no second request and
  // no second notice.
  fork.answer = async () => {
    await clock.sleep(5000)
    return { isAnswered: true, text: 'ok', usage: { input_tokens: 12, output_tokens: 3, cache_read_input_tokens: 61_000, cache_creation_input_tokens: 0 } }
  }
  const desktop = await band($, 'desktop', 200)
  const first = desktop.press({ key: 'warm' })
  await clock.advance(1000)
  expect((await ui.find({ key: 'warm' }))?.props.label).toBe('Warming…')
  const second = ui.press({ key: 'warm' })
  await clock.advance(5000)
  await Promise.all([first, second])
  expect(fork.calls).toBe(1)
  expect(toasts.slice(1)).toEqual([expect.stringMatching(/^Cache warmed · 61K tokens read/)])
  expect((await ui.find({ key: 'warm' }))?.props.label).toBe('Warm now')
  // In a terminal the result is a notice, and the band carries no line of its own.
  expect(await textsOf(ui)).not.toContain('Cache warmed')

  // The Desktop stacks notices at its window's corner, away from a split's pane, so there the band
  // says it instead, for a while, and no notice goes up.
  surfaces.splice(0, surfaces.length, 'desktop')
  const desk = desktop.press({ key: 'warm' })
  await clock.advance(5000)
  await desk
  expect(fork.calls).toBe(2)
  expect(toasts).toHaveLength(2)
  // Drawn like the band's rows, so it shrinks with them.
  expect((await altsOf(desktop)).map(d => d.alt)).toContain('Cache warmed · 61K tokens read · cost saved ~$0.29')
  await clock.advance(9000)
  expect(await readableOf(desktop)).not.toContain('Cache warmed')
})

slow('auto learns the entry life once the transcript holds the write, though it did not when the turn ended', async ($, on) => {
  const line = JSON.stringify({ message: { usage: { cache_creation: { ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: 61_000 } } } })
  // The turn ends before the write reaches the transcript file.
  const transcript = { path: '/home/u/.claude/projects/p/session-1.jsonl', tail: '{"type":"system"}\n' }
  const { clock, request } = await boot($, on, transcript)
  await request(THREE[0]!)
  await $.turn.complete({ answer: 'done', durationMs: 1000, isAborted: false, turnId: 't1', reason: 'answer', usage: null } as never)
  await clock.advance(5 * 1000)
  await openDetail($)
  const early = await band($, 'terminal')
  expect(await textsOf(early)).toContain('1 hour cache, assumed')
  await early.unmount()

  transcript.tail = `{"type":"system"}\n${line}\n`
  await clock.advance(20 * 1000)
  const text = await textsOf(await band($, 'terminal'))
  // Five minutes, known: the countdown is a five-minute one and nothing says assumed.
  expect(text).toMatch(/● 4:[0-9]{2}/)
  expect(text).toContain('5 minute cache')
  expect(text).not.toContain('assumed')
})

slow('closed, the band is one line: the countdown, the cache length, the hit rate and the buttons', async ($, on) => {
  const { clock, request } = await boot($, on)
  // Nothing to show in the terminal before the first request, until the detail is asked for; the
  // Desktop's collapsed row says there is no cache yet.
  const before = await band($, 'terminal')
  expect(await textsOf(before)).toBe('drawn by Claude Code')
  await before.unmount()
  const beforeDesktop = await band($, 'desktop')
  expect(await textsOf(beforeDesktop)).toMatch(/^no cache yet·warm/)
  await beforeDesktop.unmount()
  await openDetail($)
  const empty = await band($, 'terminal')
  expect(await textsOf(empty)).toContain('No cache yet')
  expect(await textsOf(empty)).toContain('No requests yet')
  expect(await labelsOf(empty)).toEqual(['Warm: off', 'Less ▾'])
  await empty.unmount()
  // The Desktop says the same, and nothing about a re-write before there is a cache to re-write.
  const emptyDesktop = await band($, 'desktop')
  expect((await altsOf(emptyDesktop)).map(d => d.alt)).toEqual(['This session: No requests yet', 'No cache yet'])
  await emptyDesktop.unmount()
  await closeDetail($)

  for (const use of THREE) await request(use)
  await clock.advance(10 * 1000)

  const terminal = await band($, 'terminal')
  const [root] = await terminal.findAll({ type: 'Box' })
  const text = await textsOf(terminal)
  expect(text).toContain('● 59:50')
  // The countdown's bar is solid cells: the life left in the warm color over a dim track.
  expect(colorsIn(root)).toEqual(expect.arrayContaining(['success', 'inactive']))
  // Closed, the first line is the countdown and keep warm; the cache length, the hit rates and
  // Warm now wait for the detail.
  expect(text).not.toContain('cache')
  expect(text).not.toContain('%')
  expect(text).not.toContain('requests')
  expect(await labelsOf(terminal)).toEqual(['Warm: off ▴', 'More ▴'])
  await openDetail($)
  const open = await band($, 'terminal')
  expect(await textsOf(open)).toContain('1 hour cache, assumed')
  expect(await textsOf(open)).toContain('hit 96.73% last request · 65.39% this session')
  // Where the band is short of room the two rates are named first.
  const narrow = await band($, 'terminal', 80)
  expect(await textsOf(narrow)).toContain('request 96.73% · session 65.39%')
  await narrow.unmount()
  await open.unmount()
  await closeDetail($)
  // One line, then the line another mod drew in the same place.
  expect(linesOf(root)).toBe(2)
  expect(text.endsWith('drawn by Claude Code')).toBe(true)
  // Every color is one of the person's theme keys, never a fixed color.
  for (const color of colorsIn(root)) expect(['inactive', 'success', 'warning', 'error', 'claude'], color).toContain(color)
  await terminal.unmount()

  // The Desktop has no closed band: with the detail shut it is the collapsed row.
  const desktop = await band($, 'desktop')
  expect((await altsOf(desktop)).map(d => d.alt)).toEqual(['Warm, 59:50 left'])
  expect(await textsOf(desktop)).toContain('drawn by Claude Code')
  expect(await labelsOf(desktop)).toEqual(['0', '3', '8', '☰'])
  await desktop.unmount()

  // Once the entry lapses the band says what the next message re-writes, and offers to compact.
  await clock.advance(61 * MINUTE)
  const expired = await band($, 'terminal')
  expect(await textsOf(expired)).toContain('expired  next message re-writes 63K tokens (~$0.51)')
  expect(await labelsOf(expired)).toEqual(['Warm: off ▴', 'Compact', 'More ▴'])
})

slow('the Desktop band is a collapsed row or open with its detail, and the choice is kept', async ($, on) => {
  const { request, surfaces, toasts, clock } = await boot($, on)
  for (const use of THREE) await request(use)

  // Collapsed by default: the dot, the time left, keep warm's choices and a button that opens the band.
  const desktop = await band($, 'desktop', 200)
  expect(await labelsOf(desktop)).toEqual(['0', '3', '8', '☰'])
  // The words are the app's own text; only the dot is drawn.
  expect((await altsOf(desktop)).map(d => d.alt)).toEqual([expect.stringMatching(/^Warm, \d\d:\d\d left$/)])
  expect(await textsOf(desktop)).toMatch(/^\d\d:\d\d·warm/)
  // Keep warm off: "warm" and 0 red, 3 and 8 dim.
  expect(await warmerColor(desktop)).toBe('#e53935')
  expect((await desktop.find({ key: 'cap-3h' }))?.props.dimColor).toBe(true)
  expect((await desktop.find({ key: 'cap-off' }))?.props.dimColor).toBeUndefined()

  // 3 or 8 turns keep warm on with that idle cap; 0 turns it off.
  await desktop.press({ key: 'cap-8h' })
  expect(await warmerColor(desktop)).toBe('#3cc43c')
  expect((await desktop.find({ key: 'cap-8h' }))?.props.dimColor).toBeUndefined()
  expect((await desktop.find({ key: 'cap-off' }))?.props.dimColor).toBe(true)
  await desktop.press({ key: 'cap-off' })
  expect(await warmerColor(desktop)).toBe('#e53935')
  await desktop.press({ key: 'cap-3h' })

  // The terminal has the app's own fold for its band, so it draws its first line whatever the Desktop chose.
  const terminal = await band($, 'terminal', 200)
  expect(await labelsOf(terminal)).toEqual(['Warm: 3h ▴', 'More ▴'])
  await terminal.unmount()

  // ☰ opens the band with its detail, and Less collapses it again.
  await desktop.press({ key: 'open' })
  expect(await mainLabelsOf(desktop)).toEqual(['Warm: on', 'Warm now', 'Less ▾'])
  expect(await readableOf(desktop)).toContain('This session')
  await desktop.press({ key: 'more' })
  expect(await labelsOf(desktop)).toEqual(['0', '3', '8', '☰'])

  // Keep warm and its idle cap stay for the next session, and the band stays collapsed.
  await $.session.end({ reason: 'clear' } as never)
  await $.classic.SessionStart({ source: 'clear' } as never)
  await request({ read: 0, written: 60_000, uncached: 20, output: 300 })
  expect(await labelsOf(desktop)).toEqual(['0', '3', '8', '☰'])
  expect((await desktop.find({ key: 'cap-3h' }))?.props.dimColor).toBeUndefined()
  // /limit-band hide collapses it whatever the detail; /limit-band show or more opens it.
  await $.command.run({ command: 'limit-band', args: 'more' } as never)
  expect(await mainLabelsOf(desktop)).toEqual(['Warm: on', 'Warm now', 'Less ▾'])
  await $.command.run({ command: 'limit-band', args: 'hide' } as never)
  expect(await labelsOf(desktop)).toEqual(['0', '3', '8', '☰'])
  await $.command.run({ command: 'limit-band', args: 'show' } as never)
  expect(await mainLabelsOf(desktop)).toEqual(['Warm: on', 'Warm now', 'Less ▾'])
  await desktop.press({ key: 'more' })

  // Collapsed, a notice still says itself, under the row, for a while, and never as a pop-up.
  surfaces.splice(0, surfaces.length, 'desktop')
  const before = toasts.length
  await request({ read: 0, written: 60_000, uncached: 20, output: 300 })
  expect((await altsOf(desktop)).map(d => d.alt)).toContainEqual(expect.stringMatching(/^Cache rebuilt · /))
  expect(toasts).toHaveLength(before)
  await clock.advance(9000)
  expect((await altsOf(desktop)).map(d => d.alt)).toEqual([expect.stringMatching(/^Warm, /)])

  // A word the command does not take is answered with the usage line and changes nothing.
  for (const args of ['more x', 'less x', 'hide x', 'show x', 'warm x', 'keep on x', 'keep off x', 'keep maybe']) {
    const answer = await $.command.run({ command: 'limit-band', args } as never)
    expect(answer).toEqual({ text: expect.stringMatching(/^Usage: \/limit-band /) })
  }
  expect(await labelsOf(desktop)).toEqual(['0', '3', '8', '☰'])
})

slow('More opens the detail in the band and Less closes it, and the choice is kept', async ($, on) => {
  const { clock, request } = await boot($, on)
  for (const use of THREE) await request(use)
  await clock.advance(5 * MINUTE)
  await request({ read: 0, written: 63_000, uncached: 20, output: 100 })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await band($, surface, 200)
    if (surface === 'terminal') expect((await ui.find({ key: 'more' }))?.props.hotkey).toBe('m')
    await ui.press({ key: surface === 'terminal' ? 'more' : 'open' })
    const text = await readableOf(ui)
    // The session's numbers, each labelled once, the requests and the latest break, under their labels.
    const writes = surface === 'terminal' ? 'write cost ~$' : 'write cost'
    for (const part of ['This session', '% hit', '4 requests', 'read', 'written', 'saved', writes, 'Last break', '63K re-written', 'prefix changed (system prompt, tools or MCP servers)']) {
      expect(text, `${surface}: ${part}`).toContain(part)
    }
    // The last requests as dots, a red mark on the one whose cache read dropped, and the count in words.
    expect(text).toContain('● ● ● ▲')
    expect(text).toContain(surface === 'terminal' ? 'Last 4 requests' : '1 cache break in the last 4')
    expect(text).toContain('1 cache break')
    // The Desktop draws three rows above and on the first line, each one image that says in words what
    // it shows: the session's numbers in order, the last requests beside the latest break, and the
    // countdown with the two rates. None is interactive, and all share one width and leave their height
    // to it, so a narrow band shrinks them alike.
    if (surface === 'desktop') {
      const drawings = await altsOf(ui)
      expect(drawings).toHaveLength(3)
      expect(drawings[2]!.alt).toContain(' left, ')
      expect(drawings[0]!.alt).toMatch(/^This session: \S+ hit rate, 4 requests, \S+ read, \S+ written, \S+ write cost, \S+ saved$/)
      expect(drawings[1]!.alt).toMatch(/^Last 4 requests: .*; Last break: prefix changed/)
      expect(drawings[2]!.alt).toMatch(/; hit \d+\.\d\d% last request · \d+\.\d\d% this session$/)
      expect(drawings.some(d => d.isInteractive)).toBe(false)
      const sizes = (await ui.findAll({ type: 'Svg' })).map(s => [s.props.width, s.props.height])
      expect(new Set(sizes.map(([w]) => w)).size).toBe(1)
      expect(sizes.every(([w, h]) => typeof w === 'number' && h === undefined)).toBe(true)
    }
    expect(await labelsOf(ui)).toEqual(['Warm: off', 'Warm now', 'Less ▾'])
    // With keep warm off its choices are not drawn.
    expect(await ui.find({ key: 'lead' })).toBeUndefined()
    await ui.press({ key: 'more' })
    expect(await readableOf(ui)).not.toContain('This session')
    await ui.unmount()
  }

  // The detail stays open for the next session, as keep warm does.
  await openDetail($)
  await $.session.end({ reason: 'clear' } as never)
  await $.classic.SessionStart({ source: 'clear' } as never)
  await request({ read: 0, written: 60_000, uncached: 20, output: 300 })
  expect(await textsOf(await band($, 'terminal'))).toContain('This session')
})

fiveMinute('keep warm shows its choices in the band whenever it is on, and they choose by button', async ($, on) => {
  const { request } = await boot($, on)
  for (const use of THREE) await request(use)

  // The Desktop gives each choice a stepper in the open band, its value green between − and +: a
  // menu would close with every second's redraw.
  await openDetail($)
  const desktop = await band($, 'desktop', 160)
  await desktop.press({ key: 'keep' })
  const texts = async () => (await desktop.findAll({ type: 'Text' })).map(t => t.text)
  expect(await texts()).toEqual(expect.arrayContaining(['warm before', 'auto', 'idle', '3h']))
  // At the start of its options − is dim and does nothing
  expect((await desktop.find({ key: 'lead:-' }))?.props.dimColor).toBe(true)
  await desktop.press({ key: 'lead:-' })
  expect(await texts()).toContain('auto')
  await desktop.press({ key: 'lead:+' })
  await desktop.press({ key: 'cap:+' })
  expect(await texts()).toEqual(expect.arrayContaining(['1m', '4h']))
  // Every hour from 1 to 8, then never
  for (let i = 0; i < 9; i++) await desktop.press({ key: 'cap:+' })
  expect(await texts()).toContain('never')
  expect((await desktop.find({ key: 'cap:+' }))?.props.dimColor).toBe(true)
  for (let i = 0; i < 6; i++) await desktop.press({ key: 'cap:-' })
  expect(await texts()).toContain('3h')
  await desktop.press({ key: 'lead:-' })
  await desktop.press({ key: 'keep' })
  expect(await desktop.find({ key: 'lead:+' })).toBeUndefined()
  await desktop.unmount()
  await closeDetail($)

  for (const surface of ['terminal'] as const) {
    const ui = await band($, surface, 160)
    expect(await ui.find({ key: 'cap' })).toBeUndefined()

    // Closed, one Warm button: it opens a list of off and every idle cap, on one row where it fits.
    expect((await ui.find({ key: 'keep' }))?.props.label).toBe('Warm: off ▴')
    expect(JSON.stringify(await ui.find({ key: 'keep' }))).toContain('"color":"error"')
    await ui.press({ key: 'keep' })
    expect((await ui.find({ key: 'keep' }))?.props.label).toBe('Warm: off ▾')
    expect((await ui.find({ key: 'warm:off' }))?.props.variant).toBe('primary')
    expect((await labelsOf(ui)).slice(0, 10)).toEqual(['off', '1h', '2h', '3h', '4h', '5h', '6h', '7h', '8h', 'always'])
    await ui.press({ key: 'warm:3h' })
    expect(await ui.find({ key: 'warm:3h' })).toBeUndefined()
    expect((await ui.find({ key: 'keep' }))?.props.label).toBe('Warm: 3h ▴')
    // Its value in the theme's green, as the Desktop colors "warm"; off was red
    expect(JSON.stringify(await ui.find({ key: 'keep' }))).toContain('"color":"success"')
    expect(await ui.find({ key: 'cap' })).toBeUndefined()
    expect(await textsOf(ui)).not.toContain('No pings yet.')

    // Open, Warm is a toggle and its two choices are buttons that say they open: an arrow and a hint.
    await ui.press({ key: 'more' })
    expect((await ui.find({ key: 'keep' }))?.props.label).toBe('Warm: on')
    expect(await textsOf(ui)).not.toContain('Keep warm')
    expect((await ui.find({ key: 'lead' }))?.props.label).toBe('Warm before expiry: automatic ▴')
    expect((await ui.find({ key: 'cap' }))?.props.label).toBe('Stop after idle: 3 hours ▴')
    expect(await textsOf(ui)).toContain('click to change')

    // Opened, the choices stay where they are and its options list under them, one per row, the
    // current one highlighted; its own button closes them unchanged and a pick closes them.
    const [root] = await ui.findAll({ type: 'Box' })
    const closedLines = linesOf(root)
    await ui.press({ key: 'lead' })
    expect((await ui.find({ key: 'lead' }))?.props.label).toBe('Warm before expiry: automatic ▾')
    expect((await ui.find({ key: 'cap' }))?.props.label).toBe('Stop after idle: 3 hours ▴')
    const open = await labelsOf(ui)
    expect(open.filter(l => !['Warm: on', 'Warm now', 'Less ▾', 'Warm before expiry: automatic ▾', 'Stop after idle: 3 hours ▴'].includes(l as string))).toEqual(['automatic', '1 minute', '2 minutes', '4 minutes', '8 minutes'])
    if (surface === 'terminal') expect(linesOf((await ui.findAll({ type: 'Box' }))[0]!)).toBe(closedLines + 5)
    expect((await ui.find({ key: 'lead:auto' }))?.props.variant).toBe('primary')
    expect((await ui.find({ key: 'lead:2m' }))?.props.variant).toBeUndefined()
    await ui.press({ key: 'lead' })
    expect(await ui.find({ key: 'lead:2m' })).toBeUndefined()
    expect((await ui.find({ key: 'lead' }))?.props.label).toBe('Warm before expiry: automatic ▴')
    await ui.press({ key: 'lead' })
    await ui.press({ key: 'lead:2m' })
    expect(await ui.find({ key: 'lead:2m' })).toBeUndefined()
    expect((await ui.find({ key: 'lead' }))?.props.label).toBe('Warm before expiry: 2 minutes ▴')
    await ui.press({ key: 'cap' })
    await ui.press({ key: 'cap:none' })
    expect((await ui.find({ key: 'cap' }))?.props.label).toBe('Stop after idle: never ▴')

    // With the detail open, the count of pings joins the row.
    expect(await textsOf(ui)).toContain('No pings yet.')
    for (const [picker, value] of [['lead', 'auto'], ['cap', '3h']] as const) {
      await ui.press({ key: picker })
      await ui.press({ key: `${picker}:${value}` })
    }

    // Toggled any number of times, by button or command, the choices show exactly while it is on.
    let isOn = true
    for (const by of ['button', 'command', 'button', 'button', 'command'] as const) {
      if (by === 'button') await ui.press({ key: 'keep' })
      else await (isOn ? keepWarmOff($) : keepWarmOn($))
      isOn = !isOn
      expect(Boolean(await ui.find({ key: 'cap' })), `${surface}: keep warm ${isOn ? 'on' : 'off'}`).toBe(isOn)
      expect((await ui.find({ key: 'keep' }))?.props.label).toBe(`Warm: ${isOn ? 'on' : 'off'}`)
    }
    expect(isOn).toBe(false)
    await ui.unmount()
  }
})

slow('an open choice lists its options right above its own button, and the first line stays at the bottom, at every width', async ($, on) => {
  const { request } = await boot($, on)
  for (const use of THREE) await request(use)
  await keepWarmOn($)
  await openDetail($)
  for (const columns of WIDTHS) {
    for (const [which, first] of [['lead', 'automatic'], ['cap', '1 hour']] as const) {
      const ui = await band($, 'terminal', columns)
      await ui.press({ key: which })
      const [root] = await ui.findAll({ type: 'Box' })
      const rows = rowsOf(root)
      const label = String((await ui.find({ key: which }))?.props.label)
      const at = rows.findIndex(r => r.includes(`[ ${label} ]`))
      const option = rows.findIndex(r => r.includes(`[ ${first} ]`))
      const where = `${columns} wide, ${which}`
      // The list stands above the row of the button that opened it, starting in that button's column.
      expect(option, where).toBeGreaterThanOrEqual(0)
      expect(option, where).toBeLessThan(at)
      expect(rows[option]!.indexOf(`[ ${first} ]`), where).toBe(rows[at]!.indexOf(`[ ${label} ]`))
      // The first line, with its buttons, is the band's last, under the detail and the keep-warm row.
      const main = rows.findIndex(r => r.includes('[ Warm: on ]'))
      expect(main, where).toBeGreaterThan(rows.findIndex(r => r.includes('This session')))
      expect(main, where).toBeGreaterThan(at)
      await ui.press({ key: which })
      await ui.unmount()
    }
  }
})

slow('the band never draws a row wider than itself and loses nothing, from 40 to 250 columns, in every state', async ($, on) => {
  const { clock, request } = await boot($, on)
  await openDetail($)
  await expectBandFits($, 'no cache, open', ['No cache yet'])
  await closeDetail($)

  for (const use of THREE) await request(use)
  await request({ read: 0, written: 63_000, uncached: 20, output: 100 })
  await request({ read: 0, written: 63_000, uncached: 20, output: 100 })
  await clock.advance(10 * 1000)
  // Closed, every piece of the first line is there at every width, whatever row it landed on.
  await expectBandFits($, 'warm, closed', ['● 59:50', 'Warm: off', 'More ▴'])
  await openDetail($)
  await expectBandFits($, 'warm, open, two breaks', ['● 59:50', '%', 'session', 'This session', '5 requests', 'Last break', 'and 1 more'])
  await keepWarmOn($)
  await expectBandFits($, 'warm, open, keep warm on', ['automatic ▴', 'Stop', 'No pings yet.'])
  const ui = await band($, 'terminal')
  await ui.press({ key: 'cap' })
  await ui.unmount()
  await expectBandFits($, 'warm, open, a choice open', ['Stop', '1 hour', '3 hours', '8 hours', 'never'])
  await keepWarmOff($)

  // Expiring soon says so in words as well as color.
  await clock.advance(52 * MINUTE)
  await expectBandFits($, 'expiring soon, open', ['expiring'])
  await closeDetail($)
  await expectBandFits($, 'expiring soon, closed', ['expiring'])

  await clock.advance(9 * MINUTE)
  await expectBandFits($, 'expired, closed', ['expired', 're-writes'])
  await openDetail($)
  await keepWarmOn($)
  await expectBandFits($, 'expired, open, keep warm on', ['expired', 'Compact', 'automatic ▴'])

  // Wide enough, the first line holds the status and the buttons together.
  await closeDetail($)
  await keepWarmOff($)
  const wide = await band($, 'terminal', 200)
  const [root] = await wide.findAll({ type: 'Box' })
  expect(linesOf(root)).toBe(2)
})

idleCap('the band fits its width with pings counted and keep warm paused for idleness', async ($, on) => {
  const { clock, fork, request } = await boot($, on)
  await keepWarmOn($)
  for (const use of THREE) await request(use)
  await request({ read: 0, written: 63_000, uncached: 20, output: 100 })
  await clock.advance(66 * MINUTE)
  expect(fork.calls).toBeGreaterThan(5)
  await openDetail($)
  await expectBandFits($, 'pings counted and paused', ['Paused', '1h idle', 'warm pings'])
})

test('the cache band and the 5-hour limit draw on one row, and the limit moves under it while the detail is open', async ($, on) => {
  on('session.measure', (_$, e) => ({ changed: e.changed }))
  const { request } = await boot($, on)
  await request(THREE[0]!)
  await $.session.measure({
    context: { window: 200_000 },
    rateLimits: [
      { kind: 'five_hour', percentUsed: 42, resetsAt: new Date(T0 + 90 * MINUTE).toISOString() },
      { kind: 'seven_day', percentUsed: 14, resetsAt: new Date(T0 + 60 * 60 * MINUTE).toISOString() },
    ],
    changed: ['rateLimits'],
  } as never)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await band($, surface)
    // On the desktop the row sits in a column, with what draws under the band beneath it
    const root = surface === 'desktop' ? await ui.find({ key: 'row' }) : (await ui.findAll({ type: 'Box' }))[0]
    expect(root!.props.flexDirection).toBe('row')
    // Level with the band's middle row, not the bottom border of its frame
    expect(root!.props.alignItems).toBe('center')
    expect(await ui.find({ key: 'limit-band' })).toBeDefined()
    expect(await textsOf(ui)).toContain('42% 1h30m')
    expect(await labelsOf(ui)).toContain(surface === 'desktop' ? '☰' : 'Warm: off ▴')
    await ui.unmount()
  }
  // A terminal too narrow for both: the limits go under the band, which keeps the whole width
  const narrow = await band($, 'terminal', 70)
  expect((await narrow.findAll({ type: 'Box' }))[0]!.props.flexDirection).toBe('column')
  expect(await labelsOf(narrow)).toContain('More ▴')
  await narrow.unmount()
  await openDetail($)
  const open = await band($, 'desktop')
  expect((await open.find({ key: 'row' }))!.props.flexDirection).toBe('column')
  // The open band has the 7-day chart on its right, and the reading was kept for the next session
  expect((await altsOf(open)).map(d => d.alt)).toContainEqual(expect.stringMatching(/^7-day limit: 14% used\. Averaging /))
  // With keep warm on, its choices take the last requests' row, so the band stays about the same size.
  expect((await altsOf(open)).map(d => d.alt)).toContainEqual(expect.stringMatching(/^Last 1 request/))
  await keepWarmOn($)
  expect(textIn(await open.find({ key: 'keepwarm' }))).toMatch(/warm before.*idle/)
  const alts = (await altsOf(open)).map(d => d.alt)
  expect(alts.some(t => t.startsWith('Last '))).toBe(false)
  expect(alts.find(t => t.startsWith('This session:'))).toContain('saved')
  await open.unmount()
})

idleCap('paused shows right after the last ping keep warm will send, while that entry still has time left, a reload or not', async ($, on) => {
  const { clock, fork, request } = await boot($, on)
  await keepWarmOn($)
  await request({ read: 0, written: 60_000, uncached: 30, output: 100 })
  const closed = async () => {
    const ui = await band($, 'terminal')
    const state = { label: (await ui.find({ key: 'keep' }))?.props.label, text: await textsOf(ui) }
    await ui.unmount()
    return state
  }
  let elapsed = 0
  let lastPingAt = 0
  let calls = 0
  while (elapsed < 70 * MINUTE) {
    await clock.advance(10 * 1000)
    elapsed += 10 * 1000
    // A reload of the module half way runs session.start again; the idle cap keeps counting from the message
    if (elapsed === 30 * MINUTE) await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
    if (fork.calls !== calls) {
      calls = fork.calls
      lastPingAt = elapsed
    }
    if ((await closed()).label === 'Warm: paused ▴') break
  }
  // Paused within a moment of the last ping, before the hour (the cap) since the last message is up, the entry still live
  expect(calls).toBeGreaterThan(5)
  expect(elapsed - lastPingAt).toBeLessThanOrEqual(10 * 1000)
  expect(elapsed).toBeLessThan(60 * MINUTE)
  expect((await closed()).text).not.toContain('expired')
  // No ping after it
  await clock.advance(10 * MINUTE)
  expect(fork.calls).toBe(calls)
})

fiveMinute('expiring soon shortens to expiring to keep the closed band one row', async ($, on) => {
  const { clock, request } = await boot($, on)
  await request({ read: 0, written: 60_000, uncached: 30, output: 100 })
  // 40 seconds left of five minutes: in its last sixth
  await clock.advance(4 * MINUTE + 20 * 1000)
  const wide = await band($, 'terminal', 120)
  expect(await textsOf(wide)).toContain('expiring soon')
  await wide.unmount()
  // A 59-column band: the countdown, its bar, "expiring" and both buttons on one row
  const narrow = await band($, 'terminal', 59)
  const [root] = await narrow.findAll({ type: 'Box' })
  expect(await textsOf(narrow)).toContain('expiring')
  expect(await textsOf(narrow)).not.toContain('expiring soon')
  expect(linesOf(root)).toBe(2)
})

fiveMinute('while keep warm will renew the entry, the countdown stays green and says nothing of expiring', async ($, on) => {
  const { clock, request } = await boot($, on)
  await keepWarmOn($)
  await request({ read: 0, written: 60_000, uncached: 30, output: 100 })
  // 45 seconds left of five minutes, before the ping at 40: in its last sixth, still to be renewed
  await clock.advance(4 * MINUTE + 15 * 1000)
  const renewing = await band($, 'terminal')
  expect(await textsOf(renewing)).not.toContain('expiring')
  await renewing.unmount()
  // With keep warm off it says so
  await keepWarmOff($)
  expect(await textsOf(await band($, 'terminal'))).toContain('expiring')
})
