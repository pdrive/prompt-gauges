export type Window = { percent: number; resetsAt: number | null }
export type Limits = { fiveHour: Window | null; sevenDay: Window | null }
// ok: on pace; ahead: would run out before the reset, or 60% used; over: well past that, or 90% used (the defaults)
export type Pace = 'ok' | 'ahead' | 'over'
// The userConfig thresholds in percent, null is off; showBelow: the hint also below the orange pace;
// sevenDayWait: hours into the 7-day window before it is projected
// The 7-day window's readings this mod has seen, across sessions: [ms since the epoch, percent used]
export type WeekHistory = { resetsAt: number; points: [number, number][] }
export type PaceConfig = { orangeUsed: number | null; redUsed: number | null; orangePace: number | null; redPace: number | null; showBelow: boolean; sevenDayWait: number }

// ---- The cache band, from vayaan-labs/cache-maxxer 1.0.0 (MIT) ----

// What the band draws from. Every value is plain JSON, so it survives a reload of the module.

// One request of the main conversation.
export type Req = {
  // Tokens read from the cache, written to it, and sent uncached
  read: number
  written: number
  uncached: number
  isBreak: boolean
}

// The conversation's cache: when the last request that read or wrote it started (0 before one),
// how long an entry lives (null until the transcript has shown a write), the model that wrote it,
// the size of the context its next request sends, and what the last main request read plus wrote
// (0 before one), which is what a later request is compared with to tell whether the prefix was lost.
export type CacheState = {
  startedAt: number
  ttlMs: number | null
  model: string
  ctx: number
  cached: number
}

// Session totals. The dollar figures count only requests whose model has a known price.
export type Totals = {
  requests: number
  read: number
  written: number
  uncached: number
  savingsUsd: number
  writeCostUsd: number
  isPriced: boolean
}

export type BreakInfo = {
  at: number
  written: number
  costUsd: number | null
  cause: string
}

// What the person can change while the session runs. The toggle persists as the default for new sessions.
export type CacheSettings = {
  keepWarm: boolean
  lead: string
  idleCap: string
}

// Keep-warm pings made so far this session. A ping that found the cache already gone and rebuilt it
// is counted in `rebuilds`, not in `count` or `read`; its cost is in `costUsd` with the rest.
export type Pings = {
  count: number
  read: number
  rebuilds: number
  costUsd: number
  isPriced: boolean
}

declare module 'claude-code' {
  interface PluginState {
    'limit-band': {
      limits: Limits
      tick: number
      week: WeekHistory
      // The cache band's (Cache Maxxer's): its keys, all but `cache` prefixed `cache`
      cache: CacheState
      cacheHistory: readonly Req[]
      cacheTotals: Totals
      cacheBreaks: readonly BreakInfo[]
      cacheSettings: CacheSettings
      cachePings: Pings
      // When the person last sent something (ms since the epoch), for the idle cap
      cacheActivity: number
      // The idle cap's label once keep warm has stopped for lack of activity, else empty
      cachePaused: string
      // Which keep-warm choice has its options open in the band ('lead' or 'cap'), else empty
      cachePicker: string
      // Whether the band shows the session's detail above its first line
      cacheExpanded: boolean
      // The second the countdown last moved, written each second so the band redraws
      cacheTick: number
      // Whether a ping is on its way, so Warm now says Warming… until it is back
      cachePinging: boolean
      // What the last Warm now did, and until when (ms since the epoch) the Desktop band says so
      cacheNotice: { text: string; until: number }
      // Whether the Desktop band is tucked away to its chip
      cacheHidden: boolean
    }
  }
}
