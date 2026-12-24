# The tandemdesk look for T3 Code

Three themes for [T3 Code](https://github.com/pingdotgg/t3code), and restyled bars for its three gauge panels.

| Theme | What it is |
| --- | --- |
| Tandemdesk Silverline | Black and silver glass over engraved hills |
| Tandemdesk Slate | Flat silver slate, no picture |
| Tandemdesk Daybreak | Light |

| Gauge | What changes |
| --- | --- |
| `load` | Machine load: thicker bars with quarter marks |
| `context` | Context window: a taller bar with tick marks under it |
| `limits` | Usage limits: thicker bars and a bolder pace marker |

## Install

On the machine that runs T3 Code:

```sh
npx github:velutinous/tandemdesk t3
```

That writes all three themes with every gauge restyled. To choose:

```sh
npx github:velutinous/tandemdesk t3 --theme silverline --gauges context,limits
npx github:velutinous/tandemdesk t3 --dry-run     # show what would be written
npx github:velutinous/tandemdesk t3 --remove      # take them out again
```

Then, in T3 Code:

1. Open **Settings → Appearance** and pick a Tandemdesk theme. From a terminal, `t3 theme set tandemdesk-silverline` does the same.
2. The gauge panels are hidden by default. Right-click the thread details card and tick **Machine load**, **Context window** and **Usage limits**.

To install by hand, copy a `.json` from [`themes/`](themes) into `~/.t3/userdata/themes/`. Silverline also needs its `.png` beside it. The files in `themes/` have every gauge switched on.

The installer only writes and removes files whose names start with `tandemdesk-`. If a theme hides something you need, `t3 theme set t3-code` puts T3 Code's own theme back.

## Why it should survive T3 Code updates

T3 Code publishes a short list of names that theme CSS may rely on, and warns that every other class name changes between releases. This pack uses only that list, plus the ids T3 Code gives each block of the thread details card. A test fails if any other class name appears in the CSS.

The rows inside a gauge panel have no names of their own, so they are found by position: label, bar, value. If T3 Code changes that order, the gauges fall back to T3 Code's own look and the themes keep working.

## What has and has not been checked

- The theme files match the format in T3 Code's source: version, name length, colour roles, CSS size, and no file loading.
- The gauge selectors were run against [`fixture.html`](fixture.html), a hand copy of the relevant markup from T3 Code's source at commit `f7d544a6` (24 December 2026). Each one matched the parts it is meant to.
- **Not checked:** the pack has not been loaded into a running T3 Code, so how it looks there has not been seen. Please open an issue with a screenshot if something is off.
- T3 Code's ring-shaped gauges are not part of this pack. The tandemdesk app has its own.

## Changing it

Edit the colours in `src/palettes.mjs` or the CSS in `src/`, then run `npm run build:t3`. `npm test` checks the result.
