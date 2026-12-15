import { expect, mock, test } from 'claude-code/testing'

import { addReading, EMPTY_WEEK, toWeek, weekChart } from '../hooks/week'
import { withTabularDigits, isBareEngine, toShow, barCells, barSvg, barTitle, elapsedOf, fillOf, hintPaceOf, label, PACE_COLORS, paceHint, paceOf, projectedOf, textRuns, toLimits, toPaceConfig, untilReset, usageFileText } from '../hooks/register'

const NOW = Date.parse('2026-10-14T20:00:00Z')

const H = 3_600_000
const at = (percent: number, minutesLeft: number) => ({ percent, resetsAt: NOW + minutesLeft * 60_000 })

test('pace: projected use over the share of the window gone', async () => {
  // 49% used with 2h 56m left of 5h: 41% gone, heading for 119%
  expect(Math.round(elapsedOf(at(49, 176), 5 * H, NOW)! * 1000)).toBe(413)
  expect(Math.round(projectedOf(at(49, 176), 5 * H, NOW)!)).toBe(119)
  expect(paceOf(at(49, 176), 5 * H, NOW)).toBe('ahead')
  expect(paceHint(at(49, 176), 5 * H, NOW)).toBe(' ↑119%')
  // On pace: 30% used halfway
  expect(paceOf(at(30, 150), 5 * H, NOW)).toBe('ok')
  expect(paceHint(at(30, 150), 5 * H, NOW)).toBe('')
  // Well past pace is still orange by default: red is kept for 90% used
  expect(paceOf(at(70, 150), 5 * H, NOW)).toBe('ahead')
  expect(paceOf(at(70, 150), 5 * H, NOW, toPaceConfig({ red_pace: 125 }))).toBe('over')
  expect(paceOf(at(90, 10), 5 * H, NOW)).toBe('over')
  expect(paceOf(at(89, 10), 5 * H, NOW)).toBe('ahead')
  // Orange from 60% used even behind pace: 60% with 30m left is heading for 67%
  expect(paceOf(at(59, 30), 5 * H, NOW)).toBe('ok')
  expect(paceOf(at(60, 30), 5 * H, NOW)).toBe('ahead')
  // Too early to say before a tenth of the window: only the used floors
  expect(projectedOf(at(20, 290), 5 * H, NOW)).toBe(null)
  expect(paceOf(at(20, 290), 5 * H, NOW)).toBe('ok')
  // Past its reset or with no reset time: no pace, no tick
  expect(paceOf(at(90, -1), 5 * H, NOW)).toBe('ok')
  expect(elapsedOf({ percent: 10, resetsAt: null }, 5 * H, NOW)).toBe(null)
})

test('the text colors each percent by fill and each hint arrow by pace, the rest dim', async () => {
  const D = 24 * 60
  const runs = textRuns(at(67, 141), at(33, 4 * D + 17 * 60), NOW)
  expect(runs.map(r => r.text).join('')).toBe('67% 2h21m ↑126% · 7d 33% 4d17h ↑101%')
  expect(runs).toEqual([
    { text: '67%', color: PACE_COLORS.ahead },
    { text: ' 2h21m' },
    { text: ' ' },
    { text: '↑', color: PACE_COLORS.ahead },
    { text: '126%' },
    { text: ' · 7d ' },
    { text: '33%', color: PACE_COLORS.ok },
    { text: ' 4d17h' },
    { text: ' ' },
    { text: '↑', color: PACE_COLORS.ahead },
    { text: '101%' },
  ])
  // By fill alone: green below 60%, orange from 60%, red from 90%
  expect([59, 60, 89, 90].map(p => fillOf(p))).toEqual(['ok', 'ahead', 'ahead', 'over'])
  // On pace: no hints, the 5-hour percent green
  expect(textRuns(at(30, 150), null, NOW)).toEqual([{ text: '30%', color: PACE_COLORS.ok }, { text: ' 2h30m' }])
})

test('settings move or turn off each threshold', async () => {
  expect(toPaceConfig({})).toEqual({ orangeUsed: 60, redUsed: 90, orangePace: 100, redPace: null, showBelow: false, sevenDayWait: 12 })
  const cfg = toPaceConfig({ orange_used: 0, red_used: 80, orange_pace: '110%', red_pace: 'off' })
  expect(cfg).toEqual({ orangeUsed: null, redUsed: 80, orangePace: 110, redPace: null, showBelow: false, sevenDayWait: 12 })
  // 49% heading for 119%: still orange with orange at a projected 110%
  expect(paceOf(at(49, 176), 5 * H, NOW, cfg)).toBe('ahead')
  // 70% halfway heads for 140%: red by default, only orange with the pace red off
  expect(paceOf(at(70, 150), 5 * H, NOW, cfg)).toBe('ahead')
  expect(paceOf(at(80, 10), 5 * H, NOW, cfg)).toBe('over')
  // 65% with 30m left heads for 72%: orange by the 60% floor, green with it off
  expect(paceOf(at(65, 30), 5 * H, NOW)).toBe('ahead')
  expect(paceOf(at(65, 30), 5 * H, NOW, cfg)).toBe('ok')
  // Any whole number in range; out of range or no number: the default
  expect(toPaceConfig({ orange_used: '65', red_used: 95 })).toMatchObject({ orangeUsed: 65, redUsed: 95 })
  expect(toPaceConfig({ red_used: 150, orange_pace: 'soon' })).toMatchObject({ redUsed: 90, orangePace: 100 })
})

test('the arrow follows the pace settings: shown from orange_pace, red from red_pace', async () => {
  // 49% heading for 119%
  expect(paceHint(at(49, 176), 5 * H, NOW, toPaceConfig({ orange_pace: 120 }))).toBe('')
  expect(paceHint(at(49, 176), 5 * H, NOW, toPaceConfig({ orange_pace: 110 }))).toBe(' ↑119%')
  expect(hintPaceOf(at(49, 176), 5 * H, NOW, toPaceConfig({ red_pace: 115 }))).toBe('over')
  expect(paceHint(at(49, 176), 5 * H, NOW, toPaceConfig({ orange_pace: 0 }))).toBe('')
  // The used floors do not color the arrow: 65% used on pace has no arrow
  expect(paceHint(at(65, 30), 5 * H, NOW)).toBe('')
  // pace_below: the projection shows under the orange pace too, its arrow green, pointing down under the limit
  const below = toPaceConfig({ pace_below: true })
  expect(paceHint(at(30, 180), 5 * H, NOW, below)).toBe(' ↓75%')
  expect(textRuns(at(30, 180), null, NOW, below)).toContainEqual({ text: '↓', color: PACE_COLORS.ok })
  // Over the limit but under orange_pace: up, still green
  expect(paceHint(at(42, 180), 5 * H, NOW, toPaceConfig({ pace_below: true, orange_pace: 110 }))).toBe(' ↑105%')
  expect(hintPaceOf(at(49, 176), 5 * H, NOW, below)).toBe('ahead')
  // Still nothing in the first tenth of the window
  expect(paceHint(at(20, 290), 5 * H, NOW, below)).toBe('')
})

test('the 7-day window is projected after seven_day_wait hours, 12 by default', async () => {
  const sevenGone = (hours: number) => at(5, (7 * 24 - hours) * 60)
  expect(projectedOf(sevenGone(11), 7 * 24 * H, NOW)).toBe(null)
  expect(Math.round(projectedOf(sevenGone(13), 7 * 24 * H, NOW)!)).toBe(65)
  expect(projectedOf(sevenGone(13), 7 * 24 * H, NOW, toPaceConfig({ seven_day_wait: 24 }))).toBe(null)
  expect(projectedOf(sevenGone(1), 7 * 24 * H, NOW, toPaceConfig({ seven_day_wait: 0 }))).not.toBe(null)
})

test('the band beneath gets fixed-width digits on its Texts, nothing else changed', async () => {
  const band = { type: 'Box', props: { key: 'cm' }, children: [{ type: 'Text', props: { dimColor: true }, children: ['59:42'] }, 'left'] }
  expect(withTabularDigits(band as never)).toEqual({
    type: 'Box',
    props: { key: 'cm' },
    children: [{ type: 'Text', props: { dimColor: true, tabular: true }, children: ['59:42'] }, 'left'],
  })
  expect(withTabularDigits(null)).toBe(null)
  // Once the band sets tabular itself, even off, it is handed on untouched
  const fixed = { type: 'Box', children: [{ type: 'Text', props: { tabular: true }, children: ['59:42'] }, { type: 'Text', children: ['left'] }] }
  expect(withTabularDigits(fixed as never)).toBe(fixed)
  const optedOut = { type: 'Text', props: { tabular: false }, children: ['59:42'] }
  expect(withTabularDigits(optedOut as never)).toBe(optedOut)
})

test('the bar describes what it shows', async () => {
  expect(barTitle(at(67, 141), NOW)).toBe(
    '5-hour limit: 67% used, 53% of the window gone (resets in 2h 21m). At this rate: 126% by the reset, ahead of pace. Past the orange line of 60% used.',
  )
  expect(barTitle(at(10, 290), NOW)).toBe('5-hour limit: 10% used, 3% of the window gone (resets in 4h 50m). Too early in the window to project.')
})

test('the bar shows the fill in its pace color and a tick at the clock', async () => {
  const svg = barSvg(50, 'ahead', 0.25, 160)
  expect(svg).toContain(`width="80" height="4" rx="2" fill="${PACE_COLORS.ahead}"`)
  expect(svg).toContain('x="39" y="0" width="2" height="8"')
  expect(barSvg(50, 'ok', null, 160)).not.toContain('height="8" rx="1"')
  expect(barCells(50, 0.25).map(r => r.text).join('')).toBe('━━━━━┃━━━━──────────')
  expect(barCells(10, 0.9).map(r => r.text).join('')).toBe('━━────────────────┃─')
})

test('time to reset reads in days, hours or minutes', async () => {
  expect(untilReset(NOW + (2 * 60 + 14) * 60_000, NOW)).toBe('2h 14m')
  expect(untilReset(NOW + (3 * 24 + 4) * 3_600_000, NOW)).toBe('3d 4h')
  expect(untilReset(NOW + 12 * 60_000, NOW)).toBe('12m')
  expect(untilReset(NOW - 1000, NOW)).toBe('reset')
  expect(untilReset(null, NOW)).toBe(null)
})

test('windows are picked by kind and labelled', async () => {
  const limits = toLimits([
    { kind: 'five_hour', percentUsed: 42.5, resetsAt: new Date(NOW + 90 * 60_000).toISOString() },
    { kind: 'seven_day', percentUsed: 18, resetsAt: new Date(NOW + 50 * 3_600_000).toISOString() },
  ])
  expect(label(limits.fiveHour!, NOW)).toBe('43% (1h 30m)')
  expect(label(limits.sevenDay!, NOW)).toBe('18% (2d 2h)')
  // Past its reset, a window reads 0% until the next response says otherwise
  expect(label(limits.fiveHour!, NOW + 2 * 3_600_000)).toBe('0%')
  expect(toLimits([]).fiveHour).toBe(null)
})

test('the band draws on terminal and desktop once a reading arrives', async ($, on) => {
  on('session.measure', (_$, e) => ({ changed: e.changed }))
  // The engine's own band beneath ours: an empty box
  on('ui.render', ($e, e) => h($e.ui.resolve(e).Box, { key: 'engine' }) as never)
  const now = NOW
  mock.clock(on, { now })
  await $.session.measure({
    context: { window: 200_000 } as never,
    rateLimits: [
      { kind: 'five_hour', percentUsed: 42, resetsAt: new Date(now + 90 * 60_000).toISOString() },
      { kind: 'seven_day', percentUsed: 18, resetsAt: new Date(now + 50 * 3_600_000).toISOString() },
    ],
    changed: ['rateLimits'],
  })
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({
      plugin: 'limit-band',
      surface,
      component: 'AbovePrompt',
      props: { hasSurvey: false, isWorking: false, maxRows: 20, bodyColumns: 100, view: {} } as never,
    })
    expect(await ui.find({ key: 'limit-band' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /42% 1h30m · 7d 18% 2d2h/ })).toBeDefined()
    if (surface === 'desktop') {
      // The engine's band sits under the row, not in the chip's column, so the limits stay level with the chip
      const row = await ui.find({ key: 'row' })
      expect(row).toBeDefined()
      expect(JSON.stringify(row)).not.toContain('"engine"')
      expect(await ui.find({ key: 'engine' })).toBeDefined()
    }
    await ui.unmount()
  }
})

test('usage_file: percent and reset in unix seconds; a dropped window keeps the last one', async () => {
  const S = (ms: number) => Math.round(ms / 1000)
  const first = JSON.parse(usageFileText({ fiveHour: at(42, 90), sevenDay: at(18, 3000) }, null, NOW))
  expect(first).toEqual({
    updated_at: S(NOW),
    five_hour: { percent: 42, resets_at: S(NOW + 90 * 60_000) },
    seven_day: { percent: 18, resets_at: S(NOW + 3000 * 60_000) },
  })
  // The 5-hour window reset and was dropped: its last reading stays, the 7-day one updates
  const later = JSON.parse(usageFileText({ fiveHour: null, sevenDay: at(19, 2900) }, JSON.stringify(first), NOW + H))
  expect(later.five_hour).toEqual(first.five_hour)
  expect(later.seven_day.percent).toBe(19)
  expect(later.updated_at).toBe(S(NOW + H))
  // Nothing readable before: nulls, no throw
  expect(JSON.parse(usageFileText({ fiveHour: null, sevenDay: null }, 'not json', NOW))).toEqual({ updated_at: S(NOW), five_hour: null, seven_day: null })
})

test('the 7-day history adds a reading when it moves or half an hour on, and starts over with a new window', async () => {
  const w = (percent: number, resetsAt = NOW + 3 * 24 * H) => ({ percent, resetsAt })
  let hist = addReading(EMPTY_WEEK, w(10), NOW)
  expect(hist.points).toEqual([[NOW, 10]])
  // The same percent soon after: nothing new, the same object back
  expect(addReading(hist, w(10), NOW + 60_000)).toBe(hist)
  hist = addReading(hist, w(11), NOW + 60_000)
  hist = addReading(hist, w(11), NOW + 40 * 60_000)
  expect(hist.points.map(p => p[1])).toEqual([10, 11, 11])
  // A reset a few seconds off is the same window; a week later is a new one
  expect(addReading(hist, w(12, NOW + 3 * 24 * H + 5000), NOW + H).points).toHaveLength(4)
  expect(addReading(hist, w(1, NOW + 10 * 24 * H), NOW + 4 * 24 * H).points).toEqual([[NOW + 4 * 24 * H, 1]])
  // No window, or no reset time: unchanged
  expect(addReading(hist, null, NOW)).toBe(hist)
  expect(addReading(hist, { percent: 5, resetsAt: null }, NOW)).toBe(hist)
  // What the store held, if it is not a history, is the empty one
  expect(toWeek({ resetsAt: 'x' })).toEqual(EMPTY_WEEK)
  expect(toWeek(hist)).toBe(hist)
})

test('the 7-day chart: used so far, and from half a day in a forecast to the reset', async () => {
  // 14% used 4.5 days in: 3.1% a day, heading for 22%
  const w = { percent: 14, resetsAt: NOW + 2.5 * 24 * H }
  const chart = weekChart(EMPTY_WEEK, w, NOW)!
  expect(chart.alt).toBe('7-day limit: 14% used. Averaging 3.1% a day · 22% by the reset.')
  expect(chart.source).toContain('#f2c94c')
  // Heading past 100%: the forecast is red and the chart reaches above 100%
  const over = weekChart(EMPTY_WEEK, { percent: 80, resetsAt: NOW + 3 * 24 * H }, NOW)!
  expect(over.alt).toContain('140% by the reset')
  expect(over.source).toContain('#e53935')
  expect(over.source).toContain('>150%<')
  // Too early in the window for a forecast; no reading, no chart
  expect(weekChart(EMPTY_WEEK, { percent: 3, resetsAt: NOW + 7 * 24 * H - H }, NOW)!.alt).toBe('7-day limit: 3% used. Too early in the window to forecast.')
  expect(weekChart(EMPTY_WEEK, null, NOW)).toBe(null)
})

test('on the desktop the bare engine node is left out', async ($, on) => {
  on('session.measure', (_$, e) => ({ changed: e.changed }))
  // Beneath the band nothing but the engine's own node, as in a session with no survey
  on('ui.render', () => ({ type: 'engine', ref: 1 }) as never)
  mock.clock(on, { now: NOW })
  await $.session.measure({
    context: { window: 200_000 } as never,
    rateLimits: [{ kind: 'five_hour', percentUsed: 42, resetsAt: new Date(NOW + 90 * 60_000).toISOString() }],
    changed: ['rateLimits'],
  })
  // With and without a subagent's view, where the cache band steps aside and the limits draw alone
  for (const view of [{}, { agentId: 'a1' }]) {
    const ui = await $.ui.mount({
      plugin: 'limit-band',
      surface: 'desktop',
      component: 'AbovePrompt',
      props: { hasSurvey: false, isWorking: false, maxRows: 20, bodyColumns: 100, view } as never,
    })
    expect(await ui.find({ key: 'limit-band' })).toBeDefined()
    expect(JSON.stringify(await ui.findAll({ type: 'Box' }))).not.toContain('"engine"')
    await ui.unmount()
  }
  expect(isBareEngine({ type: 'engine', ref: 1 } as never)).toBe(true)
  expect(isBareEngine({ type: 'Box', props: {} } as never)).toBe(false)
  expect(isBareEngine(null)).toBe(false)
})

test('show: cache and limits by default, or either alone', () => {
  expect(toShow(undefined)).toEqual({ cache: true, limits: true })
  expect(toShow('cache and limits')).toEqual({ cache: true, limits: true })
  expect(toShow('cache')).toEqual({ cache: true, limits: false })
  expect(toShow('limits')).toEqual({ cache: false, limits: true })
})

for (const show of ['cache', 'limits'] as const) {
  test(`show=${show}: the band draws only that`, { options: { show } }, async ($, on) => {
    on('session.measure', (_$, e) => ({ changed: e.changed }))
    on('ui.render', ($e, e) => h($e.ui.resolve(e).Box, { key: 'engine' }) as never)
    mock.clock(on, { now: NOW })
    await $.session.measure({
      context: { window: 200_000 } as never,
      rateLimits: [{ kind: 'five_hour', percentUsed: 42, resetsAt: new Date(NOW + 90 * 60_000).toISOString() }],
      changed: ['rateLimits'],
    })
    for (const surface of ['terminal', 'desktop'] as const) {
      const ui = await $.ui.mount({
        plugin: 'limit-band',
        surface,
        component: 'AbovePrompt',
        props: { hasSurvey: false, isWorking: false, maxRows: 20, bodyColumns: 120, view: {} } as never,
      })
      expect(Boolean(await ui.find({ key: 'limit-band' })), surface).toBe(show === 'limits')
      // The Desktop's collapsed cache row always draws, with its ☰
      if (surface === 'desktop') expect(Boolean(await ui.find({ key: 'open' })), surface).toBe(show === 'cache')
      await ui.unmount()
    }
  })
}
