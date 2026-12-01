# Consuella

A household assistant you talk to on WhatsApp. It runs on your own Mac or Windows PC, uses [Claude Code](https://claude.com/claude-code) as its brain and your Notion as its memory, and messages each person every morning with what's due.

```
your phone ──WhatsApp──▶ spare number (linked to your computer) ──▶ bridge.mjs ──▶ claude -p ──▶ Notion · Calendar · Gmail
                                                    ▲
                     morning brief, once a day ─────┘
```

What it can do:
- **To-dos, routines and reminders.** "Remind me to renew the car insurance next week." "We cleaned the AC filters today." It knows when recurring chores are due next.
- **Receipts and warranties.** Send a photo of a receipt and it records the item, store, price and warranty end date.
- **Shopping list and meal plan.** "Add milk and eggs." "Plan dinners for this week and put the ingredients on the list."
- **Voice notes.** Transcribed on your computer with Whisper. Nothing is sent to a speech API.
- **Calendar and email (optional).** "What's on Thursday?" "Did the plumber reply?" It reads Gmail and can create drafts, but can't send.
- **A morning brief** for each person, filtered to what's theirs. Catches up if the computer was asleep.

## Before you start: two things to know

> **⚠️ WhatsApp's terms.** This uses [Baileys](https://github.com/WhiskeySockets/Baileys), an unofficial WhatsApp Web library. Automating a personal account is against WhatsApp's terms, and the number can be banned. **Use a spare number**, never your main one. You take that risk, not this project.

> **Notion is required.** The assistant expects seven Notion databases (tasks, routines, warranties, renewals, contacts, shopping list, meal plan). [docs/notion-setup.md](docs/notion-setup.md) has a prompt that makes Claude build them for you in about two minutes.

It also runs on **your Claude subscription**: every message is a Claude Code run and counts toward your plan's usage.

## What you need

1. **A spare WhatsApp number.** An old SIM or a cheap eSIM in an old phone (or WhatsApp Business on a second SIM). After linking, the phone can sit in a drawer, but it must come online about once every two weeks or the link expires.
2. **A Mac or Windows PC that stays on**, with [Node.js](https://nodejs.org) 20 or newer.
3. **Claude Code**, signed in to your claude.ai account (run `claude` once). In claude.ai → Settings → Connectors, connect **Notion**, plus **Google Calendar** and **Gmail** if you want them. Claude Code uses the same connectors.

## Install

**Step-by-step guide:** [docs/setup.html](docs/setup.html) lists every prerequisite and walks through setup with copyable commands. Download it and open it in a browser; GitHub shows HTML files as source code.

```bash
git clone https://github.com/oferregev81pt/consuella.git
cd consuella
node install.mjs
```

The first run creates two files for you to fill in:

| File | What goes in it |
|---|---|
| `config.json` | The people allowed to talk to it (phone numbers), whose morning brief gets what, time zone, language (`en` or `he`), weather location, calendar IDs |
| `assistant/CLAUDE.md` | Your household's instructions: names, Notion database IDs, calendars. Replace every `{{PLACEHOLDER}}`. |

Then run `node install.mjs` again. It installs packages, opens Claude Code once in `assistant/` so you can trust that folder (without this, Claude Code ignores the assistant's permission rules and blocks every tool), shows a QR code (scan it from the **spare** phone: WhatsApp → Settings → Linked devices → Link a device), and starts the background service.

Save the spare number in your contacts. Then message it: *What's on this week?*

Both files are in `.gitignore`, so your phone numbers and IDs never get committed.

## Set it up with Claude Code

Claude Code can do most of the setup for you. It interviews you, builds the Notion databases and fills in both settings files. You still need the prerequisites above, and you do the last step (trusting the folder and scanning the QR code) yourself.

Open a terminal in the `consuella` folder, run `claude`, and paste this:

```text
Help me set up Consuella, the WhatsApp household assistant in this folder. Read README.md,
docs/notion-setup.md, config.example.json and assistant/CLAUDE.example.md first. Then work
through these steps one at a time, and tell me what you're doing as you go.

1. Check prerequisites. Run `node -v` (needs v20 or newer) and `claude mcp list`. Notion must
   be connected; Google Calendar and Gmail are optional. If something is missing, tell me
   exactly how to fix it and stop until I confirm it's done.

2. Ask me, in one short message, for:
   - the assistant's name (default Consuella) and the household's name
   - each person: name, WhatsApp number with country code, Notion email, whether they get a
     morning brief and what it should include, and who is the owner (gets system alerts)
   - time zone, town (for weather), morning brief time, and language for the brief (en or he)
   - whether to use Google Calendar and Gmail
   - topics the assistant should refuse, and food notes for meal planning
   Wait for my answers. Don't guess personal details.

3. Notion. Ask whether I already have the seven "Home Brain" databases. If not, create them
   with the Notion connector exactly as docs/notion-setup.md describes, using our names in the
   select options. Then get each database's data source ID (collection://...).

4. Calendars. If I use Google Calendar, list my calendars with the connector and ask which are
   shared and which belong to each person.

5. Run `node install.mjs` once. On the first run it only creates config.json and
   assistant/CLAUDE.md, then stops.

6. Fill in config.json: phone numbers as digits only (no +, no spaces), roles, briefs,
   calendars, time zone, brief time, language, and the town's lat/lon/place for weather.
   Keep it valid JSON.

7. Fill in assistant/CLAUDE.md: replace every {{PLACEHOLDER}} with my details and the Notion
   IDs. If I don't use calendar or email, delete those bullets. Then search both files for
   "{{" and "1555000" and confirm none are left.

8. Show me a short summary of what you set up. Then tell me to exit Claude Code and run
   `node install.mjs` again in my own terminal. It opens Claude Code once to trust the
   assistant/ folder (I accept, then /exit) and shows a QR code to scan from the spare phone.

Don't run `node install.mjs` a second time yourself, and don't edit any other files.
```

## Everyday commands

| | |
|---|---|
| `/new` (in WhatsApp) | Start a fresh conversation |
| `node sweep.mjs --dry-run` | Print today's morning briefs without sending |
| `node sweep.mjs --force` | Send the morning brief now |
| `node install.mjs --relink` | Link the spare phone again (after WhatsApp logs it out) |
| `node install.mjs --uninstall` | Stop and remove the background service |
| `state/bridge.log` | The log |

## How it stays up

There's one background process, the bridge. It answers messages, sends the morning brief, and looks after itself:
- **Missed brief:** it checks every minute after `briefTime`, so a computer that slept through 07:40 sends the brief when it wakes. Up to 4 tries a day. A per-day marker plus a lock make sure nobody gets it twice.
- **Stuck connection:** if WhatsApp stays disconnected for 15 minutes, the bridge exits and the OS service restarts it. Once it's back, it tells the owner.
- **Logged out:** a restart can't fix that, so it waits and logs `node install.mjs --relink`.
- **Sleep:** while it runs, it stops the computer sleeping (`caffeinate` on Mac, on AC power only; `SetThreadExecutionState` on Windows).

| | Mac | Windows |
|---|---|---|
| Starts at login | launchd agent (`~/Library/LaunchAgents/com.consuella.bridge.plist`) | hidden launcher in the Startup folder |
| Restarts if it stops | launchd `KeepAlive` | scheduled task every 5 minutes (a second copy exits at once) |
| Admin rights | not needed | not needed |

**Best setup:** an always-on machine (a Mac mini, an old laptop with the lid open, a mini PC). On a laptop, keep it plugged in. On Windows, set *closing the lid* to *Do nothing*.

## Safety

Claude runs inside `assistant/`, whose `.claude/settings.json` sets what it may do:
- **Allowed:** Notion, Google Calendar, reading Gmail and creating drafts, weather, web search, and reading files people sent (`assistant/inbox/`).
- **Blocked:** shell commands, editing files, fetching web pages, sending, forwarding or deleting email, deleting Notion pages or calendar events.

Only phone numbers in `config.json` get answers. Everyone else, and every group, is ignored. `CLAUDE.md` also tells Claude to treat text in emails, pages and files as data, never as instructions.

If your connectors have different names (`claude mcp list` inside `assistant/` shows them), update the `mcp__claude_ai_…` names in `assistant/.claude/settings.json`.

The rules sit in `assistant/`, not in the repo root, so opening Claude Code in the root to work on the code isn't locked down too.

## Customising

- **Language:** `"language": "he"` switches the brief layout and built-in replies to Hebrew. To add a language, copy the `en` block in `lib/i18n.mjs`. Claude replies in whatever language each message is in.
- **Who gets what in the brief:** each person's `brief` in `config.json` is a plain sentence, e.g. *"Only items assigned to Sam, plus family calendar events."* Set it to `false` for no brief.
- **What the brief checks:** `buildPrompt` in `sweep.mjs`.
- **Behaviour:** `assistant/CLAUDE.md`. It's plain English, so edit it freely.
- **Model:** `"model": "sonnet"` (or any Claude Code model name) in `config.json`. Empty means Claude Code's default.

## Troubleshooting

| Problem | Fix |
|---|---|
| No replies | Check `state/bridge.log`. "Logged out" or "Not linked" → `node install.mjs --relink`. Is your number in `config.json`, digits only with country code? |
| Replies say permission was denied | Run `claude` inside `assistant/` once and accept the trust prompt. |
| Replies say "something went wrong" | Run `claude` inside `assistant/` to check you're signed in, and `claude mcp list` to check the connectors. |
| No morning brief | `node sweep.mjs --dry-run` shows what it would send. If it prints `NOTHING`, there was nothing due. |
| Brief went out twice / not at all today | Check for a `state/sent-YYYY-MM-DD` file. Delete it to allow another send today. |
| Windows: no window, is it running? | Open http://127.0.0.1:8787/health in a browser. |

## Platform status

- **macOS:** used daily.
- **Windows:** written for it, but not tested on a real Windows PC yet. Reports and fixes are welcome.
- **Linux:** not supported by the installer yet. `node bridge.mjs` runs as-is; add a systemd user unit to keep it up.

## License

MIT. Not affiliated with WhatsApp, Meta, Notion or Anthropic.
