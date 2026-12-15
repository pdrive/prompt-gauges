# Changelog

Newest first. `claude plugin list` shows the version you have; `claude plugin update <mod>@prompt-gauges` gets the latest.

## context-label

### 0.8.1
- Just under 1M tokens reads `1M`, not `1000k`.

### 0.8.0
- The text ends with the output style's first letter (`C` for Concise, `D` for default) instead of the window size; `text_end` picks either, or nothing. The desktop slot has room for one.
- Tokens drop the decimal from 10k up, to fit.

### 0.7.0
- A five-square bar instead of four; `bar_cells` sets it from 4 to 20 (the desktop footer cuts the slot at a fixed width, so a long bar clips the text).
- The text drops its middle dot: `ctx 35% 353k/1M`, to fit.
- A square fills once the fill is halfway into it (10%, 30%, 50%, 70%, 90% with five), instead of when it is nearly full.

### 0.6.0
- The ctx text is drawn in the monospace face.

### 0.5.0
- Thresholds are plain whole numbers, 0 to 100; 0 turns a level off.
- Yellow from half the context window (100k on Haiku 5.5, where its price per token goes up; `haiku_price_step` switches that off).
- Orange from 72% and red from 93% of the way to auto-compact.

### 0.4.0
- First release: a four-square bar in the prompt footer, colored green, yellow, orange and red, with `ctx 35% · 353k/1M` beside it, and its settings in `/config`.

## limit-band

### 0.11.2
- Keep warm shows paused right after its last renewal, not an expiry later, on both surfaces.
- `/reload-plugins` no longer restarts keep warm's idle clock.
- While keep warm will renew the cache, the countdown stays green with no `expiring`; orange and red mean it will lapse.
- Desktop: the chip says `paused` in orange in place of `warm`.
- Terminal: the Warm button's value is green while it will renew, orange paused, red off, like the desktop's `warm`.
- Terminal: `expiring soon` shortens to `expiring` where that keeps the closed band on one row.
- `expired` is red, not gray, on both surfaces: the next message re-writes the whole context.
- Terminal: the limits sit level with the cache band's row, not its frame's bottom border, and the countdown's bar keeps its gap from the buttons.

### 0.11.1
- Terminal: paused for idleness, the closed band's button reads `Warm: paused`, unhighlighted, instead of a row of its own.
- `/limit-band` in a `-p` run says "Prompt cache:", not "Cache Maxxer:".

### 0.11.0
- `show`: the cache and the limits, or either alone. Hiding the cache turns keep warm and its notices off.
- Terminal: the closed band is one line, the countdown, `Warm: 3h ▴` (a list of off and each idle cap) and More; the cache length, hit rates, Warm now and how early it pings are under More.
- The command is `/limit-band`, not `/cache-maxxer`.
- Terminal: in a window too narrow for both, the limits sit under the cache band instead of squeezing it.

### 0.10.0
- The prompt cache band is built in ([Cache Maxxer](https://github.com/vayaan-labs/cache-maxxer) 1.0.0, MIT): countdown, hit rates, keep warm, `/cache-maxxer`, and its settings `ttl`, `lead`, `idle_cap`, `live_prices`. Disable `cache-maxxer@vayaan-labs` if installed, or it shows twice.
- Desktop: collapsed to one row, `● 59:58 · warm 0 3 8 · ☰`; ☰ opens the detail with the 7-day limit as a chart and forecast.
- The 7-day percent is colored by how full it is, like the 5-hour one.
- Desktop: the limits stay level with the cache row, and the band no longer has an empty row under it since the app's latest update.

### 0.9.0
- `usage_file` (off by default): each new reading of the 5-hour and 7-day limits is also written to that file as JSON, for a widget or stream deck.

### 0.8.1
- Shorter times, `67% 2h21m ↑126% · 7d 33% 4d17h ↑102%`, so three-digit percents still fit on one row beside Cache Maxxer's band.

### 0.8.0
- `pace_below` (off by default): the projection shows below `orange_pace` too, its arrow green, `↓75%` under the limit.
- The 7-day window is projected after 12 hours instead of 17 (a tenth); `seven_day_wait` sets it.

### 0.7.0
- The `↑` hint follows the pace settings: shown from `orange_pace`, red past `red_pace`.
- Fixed-width digits, so the ticking countdowns don't shift the row; also on Cache Maxxer's band beside it, until that band sets them itself.
- No hover tooltip on the bar: its frame flashed on every redraw.

### 0.6.0
- Thresholds are plain whole numbers (0 is off); the bar is 80px wide.

### 0.5.0
- Orange instead of amber, and a clearer red.
- Red only from 90% used; red by pace is a setting, off by default.
- The 5-hour percent is colored by how full the window is; only the hint's `↑` takes the pace color; times and the 7-day percent stay dim.
- The 7-day window gets its own `↑` projection.

### 0.4.0
- Pace thresholds and used floors in `/config`; orange from 60% used and red from 90% used, whatever the pace.

### 0.3.0
- The bar is colored by pace (where the window ends at the current rate), with a `↑` projection and a tick at the window's clock.

### 0.2.0
- First release: the 5-hour bar above the prompt with its time to reset, and the 7-day window beside it, on one row with Cache Maxxer's band.
