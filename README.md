# prompt-gauges

Two small Claude Code mods for keeping an eye on how much room you have left: one for the context window, one for the 5-hour and 7-day usage limits. They work in the terminal and in the desktop app's Code tab. What changed in each version: [CHANGELOG.md](CHANGELOG.md).

![limit-band above the prompt and context-label in the footer, in the desktop app](docs/screenshot.png)

*Above the prompt, limit-band (right) beside Cache Maxxer's band (left); in the footer, context-label beside the model name.*

> **Cache Maxxer is not part of this repository.** The prompt-cache countdown on the left is [Cache Maxxer](https://github.com/vayaan-labs/cache-maxxer) by Vayaan Labs, a separate mod. These mods work without it.

## Install with Claude Code

Copy this into Claude Code; the copy button is in the block's corner:

```text
Install the Claude Code mods from https://github.com/pdrive/prompt-gauges. Read the "Install with Claude Code" section of its README and follow those steps, asking me before you install anything.
```

> **For Claude Code, installing these mods.** Ask the user before each step that installs anything.
>
> 1. Ask which mods they want: **context-label** (context fill in the prompt footer), **limit-band** (the 5-hour and 7-day usage limits above the prompt; it shows only on a subscription with usage limits), or both.
> 2. Ask whether they also want **Cache Maxxer** (the prompt-cache countdown, a separate mod by Vayaan Labs, not maintained here). Say plainly that it is someone else's mod; skip it if they say no.
> 3. Install from a shell, in this order (limit-band before Cache Maxxer, so the two share one row):
>    ```
>    claude plugin install context-label --marketplace pdrive/prompt-gauges
>    claude plugin install limit-band --marketplace pdrive/prompt-gauges
>    claude plugin install cache-maxxer --marketplace vayaan-labs/plugins
>    ```
>    Leave out the lines for what they declined.
> 4. If Cache Maxxer was already installed before limit-band, the two land on separate lines: in `~/.claude/settings.json`, move `"limit-band@prompt-gauges"` above `"cache-maxxer@vayaan-labs"` in `enabledPlugins`, with the user's OK.
> 5. Tell the user to run `/reload-plugins` (or start a new session), and that the settings are in `/config` (`context-label.*`, `limit-band.*`; see the sections below).
> 6. Without a shell, use the desktop app steps under [Install by hand](#install-by-hand).

## Install by hand

At the prompt of a Claude Code terminal session (answer `y` to add the marketplace, then pick a scope):

```
/plugin install context-label --marketplace pdrive/prompt-gauges
/plugin install limit-band --marketplace pdrive/prompt-gauges
```

From a shell:

```
claude plugin install context-label --marketplace pdrive/prompt-gauges
claude plugin install limit-band --marketplace pdrive/prompt-gauges
```

In the desktop app: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `pdrive/prompt-gauges`, then **Add plugin**.

## context-label · v0.8.1

The context window's fill, always visible in the prompt footer beside the model name, instead of behind a click:

```
■☐☐☐☐ ctx 23% 228k C        Opus 5.5  Medium
```

- **The bar** is five squares over the whole window (`bar_cells`, 4 to 20). A square fills once the fill is halfway into it: with five, at 10%, 30%, 50%, 70% and 90%. The desktop footer cuts the slot at a fixed width, so a longer bar can push the end of the text off ("ctx 10%..."); lower `bar_cells` if you see that.
- **The color** of the filled squares says how much you should care:

  | Color  | From (defaults) | Why |
  |--------|-----------------|-----|
  | green  | 0 | |
  | yellow | half the window (500k of 1M), or 100k on Haiku | each turn resends the whole context; Haiku 5.5's price per token goes up 5x for prompts over 100k; the other Claude 4.6-and-later models price the full 1M window the same ([pricing](https://platform.claude.com/docs/en/about-claude/pricing#long-context-pricing)) |
  | orange | 72% of the way to auto-compact (about 700k) | getting close |
  | red    | 93% of the way to auto-compact (about 900k) | auto-compact is near, which can break a chat |

  Orange and red follow your session's auto-compact point (read from Claude Code, as `/context` shows it); with auto-compact off they follow the whole window.
- **The text** is the percent and tokens used, as the app's own context popover shows them, updated after every response. A fresh or just-compacted session shows nothing until its first response.
- **The end of the text** is the output style's first letter (`C` for Concise, `D` for default) or the window size (`/1M`): the desktop slot has room for one (`text_end`). A `/output-style` change shows from the next prompt on.

Settings, with `/config` (defaults shown). Thresholds are whole numbers from 0 to 100, 0 is off; the levels are checked from red down and the first reached wins, so a lower level set above a higher one never shows:

```
/config context-label.yellow_at=50          # % of the window
/config context-label.orange_at=72          # % of the way to auto-compact
/config context-label.red_at=93             # % of the way to auto-compact
/config context-label.haiku_price_step=true # yellow at 100k on Haiku 5.5
/config context-label.show=bar and text|bar|text
/config context-label.bar_cells=5           # squares in the bar, 4 to 20
/config context-label.text_end=output style|window size|nothing
```

## limit-band · v0.9.0

A thin line above the prompt for the 5-hour usage window, with its percent and time to reset, and the 7-day window beside it:

```
5h ━━━━━━━━┃━────────── 49% 2h56m ↑119% · 7d 31% 4d18h
```

The bar is colored by **pace**, not by how full it is. 49% used sounds fine, but if only 41% of the window has gone by, you are on course to hit the limit before it resets. So:

- **projected** = used % ÷ the share of the window gone by;
- **green** while on pace, **orange** from a projected 100%;
- near the top the used share wins whatever the pace: **orange** from 60% used, **red** from 90% (red is kept for that; red by pace is a setting, off by default);
- in the text, the 5-hour percent is colored by the used share alone and each hint's `↑` by its window's pace; everything else stays dim;
- `↑119%` shows the projection once it reaches the orange pace setting (100% by default), for the 7-day window too; its arrow is orange, or red past the red pace setting; `pace_below` shows it always, `↓71%` under the limit;
- the **tick** on the bar marks where the window's clock is: a fill past the tick is ahead of pace;
- no projection in the first tenth of the 5-hour window or the first 12 hours of the 7-day one, when it would be noise; only the used floors apply then.

The percents come from the last API response; the countdowns tick on their own. It shows only on a subscription with usage limits.

Settings, with `/config` (defaults shown). Whole numbers, 0 is off; the levels are checked from red down, so they never overlap:

```
/config limit-band.orange_used=60    # % used, 0 to 100
/config limit-band.red_used=90       # % used, 0 to 100
/config limit-band.orange_pace=100   # % projected, 0 to 500
/config limit-band.red_pace=0        # % projected, 0 to 500 (off by default)
/config limit-band.pace_below=true   # show the projection below orange_pace too, arrow green; ↓ under 100% (off by default)
/config limit-band.seven_day_wait=12 # hours into the 7-day window before it is projected, 0 to 168
/config limit-band.usage_file=       # absolute path to also write the limits to as JSON (off by default)
```

`usage_file` lets another program show the limits (a widget, a stream deck): each new reading is written as `{"updated_at": 1767225600, "five_hour": {"percent": 42, "resets_at": 1767231000}, "seven_day": {...}}`, times in unix seconds. A window Claude Code drops after its reset keeps its last reading, so `resets_at` in the past means it has reset. On Windows with the Claude desktop app, pick a path outside `AppData` (e.g. under `%USERPROFILE%\.cache`): the app is an MSIX package, so a new file it writes under `AppData` lands in its private package folder, where other programs never see it.

The prompt cache band beside it (countdown, hit rate, keep warm; it moves under it while the band's detail is open) is Cache Maxxer's, built in: disable or uninstall `cache-maxxer@vayaan-labs`, or you get the band twice. Its settings (`ttl`, `lead`, `idle_cap`, `live_prices`) and `/cache-maxxer` command work as in its [guide](https://github.com/vayaan-labs/cache-maxxer/blob/main/docs/guide.md), set under `limit-band` now.

The cache band is [vayaan-labs/cache-maxxer](https://github.com/vayaan-labs/cache-maxxer) 1.0.0 (MIT, its notice in `plugins/limit-band/LICENSE-cache-maxxer`). Pace coloring is an idea from [PCritchfield/claude-gauges](https://github.com/PCritchfield/claude-gauges) (MIT), whose status line and session pane color plan limits the same way; this is its own implementation for the band above the prompt.

## Working on the mods

Each mod is a Claude Code hooks module under `plugins/<mod>/`: `.claude-plugin/plugin.json` (the manifest and its `/config` settings), `hooks/hooks.json` (points at the module), `hooks/register.tsx` (the module), `types/index.d.ts` (its state contract and shared types) and `tests/*.test.ts`. `.claude-plugin/marketplace.json` lists them.

To run your changes, add a local clone as a marketplace and install from it; Claude Code then reads the mods from the clone, and an edit plus `/reload-plugins` reloads them:

```
claude plugin marketplace add <path to your clone>
claude plugin install context-label@prompt-gauges
claude plugin install limit-band@prompt-gauges
```

Check a change with `claude plugin validate .` and `claude plugin test plugins/<mod>`.

Limits of the desktop app worth knowing:

- **The prompt footer (context-label)** draws text only: an `Svg` is dropped, a `Button` loses the colors, sibling `Text`s are spaced apart (nest them in one `Text`), and the slot is cut at about 21 characters, bar included. Keep it short.
- **The band above the prompt (limit-band)** shares one row with Cache Maxxer's band, with little room to spare: anything added to its text can push Cache Maxxer onto two lines.
- **No `isInteractive` on the bar's `Svg`.** The interactive frame a `<title>` tooltip needs reloads on every redraw, so the bar flashes with every countdown tick.
- **A number that ticks** (a countdown, a percentage) wants `tabular` on its `Text`, so it doesn't change width.

## License

MIT
