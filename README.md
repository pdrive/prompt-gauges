# prompt-gauges

Two Claude Code mods for keeping an eye on how much room you have left: **context-label** shows the context window's fill in the prompt footer; **limit-band** shows the prompt cache's countdown and the 5-hour and 7-day usage limits above the prompt. They work in the terminal and in the desktop app's Code tab. Changes per version: [CHANGELOG.md](CHANGELOG.md).

![limit-band above the prompt and context-label in the footer, in the desktop app](docs/screenshot.png)

*Above the prompt, limit-band: the prompt cache (left) and the usage limits (right). In the footer, context-label beside the model name.*

## Install with Claude Code

Copy this into Claude Code:

```text
Install the Claude Code mods from https://github.com/pdrive/prompt-gauges. Read the "Install with Claude Code" section of its README and follow those steps, asking me before you install anything.
```

> **For Claude Code, installing these mods.** Ask the user before each step that installs or changes anything.
>
> 1. Ask which mods they want: **context-label** (context fill in the prompt footer), **limit-band** (prompt cache countdown and usage limits above the prompt), or both.
> 2. Install from a shell, leaving out what they declined:
>    ```
>    claude plugin install context-label --marketplace pdrive/prompt-gauges
>    claude plugin install limit-band --marketplace pdrive/prompt-gauges
>    ```
> 3. If `cache-maxxer@vayaan-labs` is installed, offer to disable it (`claude plugin disable cache-maxxer@vayaan-labs`): limit-band has its band built in, so with both it shows twice.
> 4. Tell the user to run `/reload-plugins` (or start a new session); the settings are in `/config` (`context-label.*`, `limit-band.*`).
> 5. Without a shell, use the desktop app steps under [Install by hand](#install-by-hand).

## Install by hand

At a Claude Code prompt (answer `y` to add the marketplace, then pick a scope), or from a shell as `claude plugin install ...`:

```
/plugin install context-label --marketplace pdrive/prompt-gauges
/plugin install limit-band --marketplace pdrive/prompt-gauges
```

In the desktop app: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `pdrive/prompt-gauges`, then **Add plugin**.

## context-label · v0.8.1

The context window's fill, always visible in the prompt footer beside the model name:

```
■☐☐☐☐ ctx 23% 228k C        Opus 5.5  Medium
```

- **The bar** is five squares over the whole window (`bar_cells`, 4 to 20); a square fills once the fill is halfway into it. The desktop footer cuts the slot at a fixed width, so a longer bar can push the text off; lower `bar_cells` if you see that.
- **The color** says how much you should care:

  | Color  | From (defaults) | Why |
  |--------|-----------------|-----|
  | green  | 0 | |
  | yellow | half the window (500k of 1M), or 100k on Haiku | each turn resends the whole context; Haiku 5.5's price per token goes up 5x past 100k ([pricing](https://platform.claude.com/docs/en/about-claude/pricing#long-context-pricing)) |
  | orange | 72% of the way to auto-compact | getting close |
  | red    | 93% of the way to auto-compact | auto-compact is near, which can break a chat |

  Orange and red follow your session's auto-compact point, or the whole window with auto-compact off.
- **The text** is the percent and tokens used, as `/context` shows them, after every response. A fresh or just-compacted session shows nothing until its first response.
- **The end of the text** is the output style's first letter (`C` for Concise, `D` for default) or the window size (`/1M`); the desktop slot has room for one (`text_end`).

Settings, with `/config` (defaults shown). Thresholds are whole numbers from 0 to 100, 0 is off; checked from red down, so a lower level set above a higher one never shows:

```
/config context-label.yellow_at=50          # % of the window
/config context-label.orange_at=72          # % of the way to auto-compact
/config context-label.red_at=93             # % of the way to auto-compact
/config context-label.haiku_price_step=true # yellow at 100k on Haiku 5.5
/config context-label.show=bar and text|bar|text
/config context-label.bar_cells=5           # squares in the bar, 4 to 20
/config context-label.text_end=output style|window size|nothing
```

## limit-band · v0.11.2

One row above the prompt: the prompt cache on the left, the usage limits on the right.

```
● 59:58 · warm 0 3 8 · ☰                    5h ━━━━━━━━┃━────────── 49% 2h56m ↑119% · 7d 31% 4d18h
```

### The prompt cache

Claude Code caches the conversation for 5 minutes or an hour; a message after it lapses re-writes the whole context at full price. The band shows:

- **the countdown** to the cache's expiry, green while keep warm will renew it; otherwise orange `expiring` in the last sixth, red in the last thirtieth, then a red `expired` with what the next message re-writes;
- **keep warm**: a one-word request shortly before expiry (`lead`) keeps the cache alive, until you have been idle for `idle_cap`. On the desktop, `0` turns it off and `3`/`8` turn it on with that idle cap; `warm` is green while on, red while off, and becomes an orange `paused` once the next renewal would fall past the idle cap;
- **☰ opens the detail**: the countdown and hit rates (last request, this session), the session's tokens read and written with what they cost and saved, the last ten requests with any cache break and its cause, keep warm's settings as steppers, and the 7-day limit as a chart with a forecast to its reset. In the terminal the closed band is one line: the countdown, **Warm: 3h ▴**, its value green while it will renew, orange `paused` once the next renewal would fall past the idle cap, red `off`, which lists off and each idle cap, and **More ▴**, which opens the rest, with **Warm now**. In a terminal too narrow for both, the limits sit under it:

![limit-band in a narrow terminal: the cache countdown, Warm: paused in orange and More in a frame, the limits under it](docs/screenshot-terminal.png)

![limit-band's open band in the desktop app: the session's numbers, keep warm's steppers, the countdown and hit rates, and the 7-day chart](docs/screenshot-open.png)

`/limit-band` opens it too: `/limit-band more|less|hide|show|warm|keep on|off`.

### The usage limits

The 5-hour bar is colored by **pace**, not by how full it is: 49% used is fine early in the window, not with 41% of it gone.

- **projected** = used % ÷ the share of the window gone by. **Green** on pace, **orange** from a projected 100%; near the top the used share wins: **orange** from 60% used, **red** from 90%.
- Each window's percent is colored by the used share; `↑119%` shows its projection once it reaches `orange_pace`, its arrow orange (or red past `red_pace`).
- The **tick** on the bar is the window's clock: a fill past it is ahead of pace.
- No projection in the first tenth of the 5-hour window or the first 12 hours of the 7-day one, when it would be noise.

The percents come from the last API response; the countdowns tick on their own. The limits show only on a subscription with usage limits. While the cache detail is open, or in a terminal too narrow for both, they sit under it.

### Settings

With `/config` (defaults shown). Percents are whole numbers, 0 is off; the levels are checked from red down, so they never overlap:

```
/config limit-band.show=cache and limits|cache|limits  # hiding the cache turns keep warm off too
/config limit-band.orange_used=60    # % used, 0 to 100
/config limit-band.red_used=90       # % used, 0 to 100
/config limit-band.orange_pace=100   # % projected, 0 to 500
/config limit-band.red_pace=0        # % projected, 0 to 500
/config limit-band.pace_below=false  # show the projection below orange_pace too, ↓ under 100%
/config limit-band.seven_day_wait=12 # hours into the 7-day window before it is projected
/config limit-band.usage_file=       # absolute path to also write the limits to as JSON
/config limit-band.ttl=auto          # cache length: auto (read from the session), 1h or 5m
/config limit-band.lead=auto         # warning and keep-warm ping this long before expiry: auto (4m for 1h, 40s for 5m), 1m to 8m
/config limit-band.idle_cap=3h       # keep warm stops after this long idle: 1h to 8h, or none
/config limit-band.live_prices=on    # read model prices from Anthropic's pricing page once a day
```

On Windows the daily price read does not run yet, so the dollar figures use the prices limit-band shipped with.

`usage_file` lets another program show the limits (a widget, a stream deck): each new reading is written as `{"updated_at": 1767225600, "five_hour": {"percent": 42, "resets_at": 1767231000}, "seven_day": {...}}`, in unix seconds; `resets_at` in the past means that window has reset. On Windows with the desktop app, pick a path outside `AppData` (e.g. under `%USERPROFILE%\.cache`): the app is an MSIX package, so a file it writes under `AppData` lands in its private folder.

### Credits

The cache band is [vayaan-labs/cache-maxxer](https://github.com/vayaan-labs/cache-maxxer) 1.0.0 (MIT, notice in `plugins/limit-band/LICENSE-cache-maxxer`), built in; with `cache-maxxer@vayaan-labs` also installed it shows twice, so disable that. Pace coloring is an idea from [PCritchfield/claude-gauges](https://github.com/PCritchfield/claude-gauges) (MIT); this is its own implementation.

## Working on the mods

Each mod is a Claude Code hooks module under `plugins/<mod>/`: `.claude-plugin/plugin.json` (manifest and `/config` settings), `hooks/hooks.json`, `hooks/register.tsx` (the module; limit-band's cache band is `hooks/cache.tsx` and the files it imports), `types/index.d.ts` (state contract) and `tests/*.test.ts`. `.claude-plugin/marketplace.json` lists them.

To run your changes, add a local clone as a marketplace and install from it; an edit plus `/reload-plugins` reloads them:

```
claude plugin marketplace add <path to your clone>
claude plugin install context-label@prompt-gauges
claude plugin install limit-band@prompt-gauges
```

Check a change with `claude plugin validate .` and `claude plugin test plugins/<mod>`.

Limits of the desktop app worth knowing. Those marked *unconfirmed* were seen in an earlier version of the app and not rechecked since Claude Code 2.1.321:

- **The prompt footer (context-label)** draws text only: an `Svg` is dropped, a `Button` loses its colors, sibling `Text`s are spaced apart (nest them in one `Text`), and the slot is cut at about 21 characters, bar included. *Unconfirmed.*
- **The band above the prompt (limit-band)**, collapsed, is one row with little room: anything added can push it onto two. The app's own node for the band (`next(e)` with no survey) takes a row of empty height, so limit-band leaves it out.
- **A native `Select` closes on every redraw**, and the countdown redraws each second: hence steppers. *Unconfirmed.*
- **A `Text` takes no flex props**; wrap it in a `Box`.
- **Hotkeys work only once the band has focus** (a click, or ctrl+x tab), so the desktop band shows none.
- **No `isInteractive` on an `Svg`**: it draws the SVG in a frame, which reloads on every redraw, so it flashes each tick. *Unconfirmed.*
- **A number that ticks** wants `tabular` on its `Text` (the desktop; the terminal's digits are one cell each already).

## License

MIT
