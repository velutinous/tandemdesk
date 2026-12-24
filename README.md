# tandemdesk

Several models open at once, each with its own chat. tandemdesk runs AI models and coding agents side by side in your browser, with live gauges, reusable skills, and any model API you care to add.

![A model is chosen from a menu, then each column is given its own prompt and writes its own answer while the gauges on the right move](docs/shots/desk.gif)

**[Try the preview in your browser](https://velutinous.github.io/tandemdesk/preview/)** or [watch the one-minute video](docs/shots/tandemdesk.mp4). Both use the built-in demo models, which send canned text and say so. Nothing in them is a real AI answer.

It runs on your own computer. There is no account, no telemetry and nothing to host.

## Try it in a minute

You need [Node.js](https://nodejs.org) 20 or newer.

```sh
npx github:velutinous/tandemdesk demo
```

This opens the desk with a throwaway profile and a built-in demo model. The demo model is not an AI: it sends back canned text so you can see how everything works before you add a real one. To keep your settings, run it without `demo`:

```sh
npx github:velutinous/tandemdesk
```

## What you get

- **Side by side.** Up to four columns, each a model with its own prompt box and its own conversation. A prompt goes only to the column you type it in, and you can prompt one column while another is still writing. A bar at the bottom sends one prompt to every column when you want to compare answers. One model failing never stops the others.
- **Any model API.** Anthropic, OpenAI, Google Gemini, OpenRouter, Groq, Mistral, DeepSeek and xAI are ready-made. Ollama and LM Studio cover models on your own machine. Anything else that speaks the OpenAI chat format can be added by its address.
- **Agents you already have.** Claude Code, Codex and Gemini CLI run through their own command line, so they use the sign-in you already did. Any other command-line agent can be added by typing its command.
- **Live gauges.** Processor, memory and disk as ring gauges. A context bar per model with tick marks. Rate-limit bars read from what each service reports. A daily budget bar with a marker for an even pace.
- **Skills for every model.** A skill is a folder with a `SKILL.md`, the same format Claude Code uses. Switch one on and its instructions go to every model on the desk, not only Claude.
- **Dark glass themes.** Silverline (black and silver over engraved hills), Slate and Daybreak. Themes exported from T3 Code can be dropped in.
- **A pack for T3 Code.** The same look for [T3 Code](https://github.com/pingdotgg/t3code), with restyled gauge panels. See [t3/README.md](t3/README.md).

## Previews

Every picture here was taken from the browser preview by [`scripts/shots.mjs`](scripts/shots.mjs), with the demo models.

| Silverline | Slate | Daybreak |
| --- | --- | --- |
| ![The desk in the Silverline theme: black glass panels over engraved silver hills](docs/shots/desk-silverline.webp) | ![The desk in the Slate theme: flat dark grey panels with no background art](docs/shots/desk-slate.webp) | ![The desk in the Daybreak theme: light panels with dark text](docs/shots/desk-daybreak.webp) |

| On a phone | Adding a model API | Settings |
| --- | --- | --- |
| <img src="docs/shots/phone.webp" width="220" alt="The desk at phone width: the columns are stacked and the threads and gauges are behind tabs"> | ![The Models dialog, listing the services that can be added](docs/shots/models.webp) | ![The Settings dialog with the three themes, the daily budget and the working folder](docs/shots/settings.webp) |

The preview is the real page from `web/` with the server swapped for a small stand-in, built by `npm run build:preview` into `docs/preview`. It cannot reach a real model, a key or your files, and its processor, memory and disk readings are sample numbers, because a web page cannot read those.

## Adding a model API

Open **Models**, pick a service, and add it.

![The dialog for adding OpenRouter: name, address, where the key comes from, and a table for model prices](docs/add-api.png)

Then press **Check connection and fetch models**. That asks the service for its model list, which proves the address and key work without sending a prompt, so it costs nothing.

| You pick | It talks to | Key |
| --- | --- | --- |
| Anthropic | `api.anthropic.com`, through Anthropic's official SDK | `ANTHROPIC_API_KEY` |
| OpenAI | `api.openai.com/v1` | `OPENAI_API_KEY` |
| Google Gemini | `generativelanguage.googleapis.com/v1beta` | `GEMINI_API_KEY` |
| OpenRouter, Groq, Mistral, DeepSeek, xAI | each service's OpenAI-compatible address | its own variable |
| Ollama, LM Studio | this computer | none |
| Any OpenAI-compatible API | the address you type | optional |
| Claude Code, Codex, Gemini CLI | the command already installed here | the agent's own sign-in |
| Any command-line agent | the command you type | whatever it needs |

Prices are never guessed. Cost appears only for models whose price you typed in, or when an agent reports its own cost. Otherwise the desk says "no price set".

### Keys

You pay the AI service for what you use, on your own key.

- **Best:** keep the key in an environment variable and tell the desk its name. The desk reads it when it starts and never writes it down.
- **Or:** paste it once. It is saved in `~/.tandemdesk/keys.json`, readable only by you.

Either way, the browser never receives a key. It is told where the key comes from and its last four characters, nothing more. A key is sent only to the address you set for that service, only over https (or to this same computer), and never follows a redirect. Error messages have keys removed before they are shown or saved.

To stop using a key, press **Forget saved key** or **Remove**, and revoke it on the service's own site.

### Agents

An agent runs in the working folder you choose under **Settings**, with whatever permissions that agent normally has. tandemdesk starts the command directly, never through a shell, and passes your prompt as input rather than as part of a command line. Claude Code is run in its non-interactive mode, where it asks for nothing and does only what its own settings already allow.

## Skills

Skills are found in four places:

| Where | Shown as |
| --- | --- |
| [`skills/`](skills) in this repository | from tandemdesk |
| `~/.tandemdesk/skills/` | from yours |
| `~/.claude/skills/` | from Claude Code |
| `.claude/skills/` in your working folder | from this project |

Three come with the desk: `check-before-done` (say what was actually checked), `plain-answer` (answer first, no filler) and `second-opinion` (each model flags where another might disagree, which suits side-by-side use).

A switched-on skill is added to the instructions of every model. For a command-line agent it is placed in front of your first prompt.

## Themes

Pick one under **Settings**. To add your own, put a JSON file in `~/.tandemdesk/themes/`:

```json
{
  "name": "Harbour",
  "appearance": "dark",
  "art": "contours",
  "colors": { "canvas": "#06121a", "accent": "#9fd3e6", "fill": "#c9ecf7" }
}
```

Colours you leave out fall back to a built-in theme. A theme exported from T3 Code works as it is. Only plain hex colours are read from a theme file, so a theme cannot carry anything else in.

## How it is kept safe

- The server listens on `127.0.0.1` only.
- Every request must carry a token that only the desk's own page is given, must come from the desk's own address, and must ask for the desk by its real host name. That last check is what stops another website from reaching it by pointing a name of its own at your machine.
- The page loads no scripts, styles or images from anywhere else, and a strict content policy enforces that.
- What a model writes is added to the page as plain text, never as HTML.
- Any other program running as you on the same computer can still read your settings folder. That is the limit of what a local app can promise.

## How this compares to T3 Code

T3 Code is a full control plane for coding agents: phone apps, remote machines, git worktrees and approvals. tandemdesk is much smaller and does a different job. It is for keeping several models next to each other, on their own prompts or on the same one, including ones T3 Code has no provider for, and seeing what each one costs. If you live in T3 Code, the [theme and gauge pack](t3/README.md) brings the look there.

## What has and has not been checked

Run `npm test` for 75 checks. They cover every adapter, the key rules, the server's defences, skills, themes, the ledger and the T3 Code pack.

- Each model API was tested against a local stand-in that speaks its format. **No real service was called and no real key was used**, so a difference between a service and its documented format would not have been caught.
- Claude Code and Codex were tested with a stand-in program that prints their output format. The real commands were not run. Gemini CLI and custom commands are treated as plain text.
- For newer Claude models the desk asks the API to pass a declined request to another model. The request is checked in tests, but that path has not been run against the real API. Switch it off per provider with `"fallbacks": false` in `~/.tandemdesk/providers.json` if it causes trouble.
- The desk was opened in Chromium at desktop and phone width. Other browsers were not tried.
- The T3 Code pack has not been loaded into a running T3 Code. See [t3/README.md](t3/README.md).
- Windows was not tried.

## Working on it

```sh
git clone https://github.com/velutinous/tandemdesk
cd tandemdesk
npm install
npm test
npm start
```

The only dependency is Anthropic's SDK. The page is plain HTML, CSS and JavaScript with no build step.

| Folder | Holds |
| --- | --- |
| `lib/providers/` | One file per kind of service, and the key rules |
| `lib/` | The server, threads, gauges, skills, themes and the usage ledger |
| `web/` | The page |
| `skills/` | The skills that come with the desk |
| `t3/` | The T3 Code pack and its installer |
| `test/` | The checks |

## Credits

The idea of running agents side by side comes from [T3 Code](https://github.com/pingdotgg/t3code), and the idea of a dark glass theme with gauges for it from [Cloudbreaker](https://github.com/Haaris-7/Cloudbreaker). No code or images from either are used here. `t3/fixture.html` is a hand copy of a small piece of T3 Code's markup (MIT licensed), kept only so the pack's selectors can be tested. tandemdesk is not affiliated with either project.

## Licence

MIT. See [LICENSE](LICENSE).
