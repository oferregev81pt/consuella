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

> **Notion is required.** Notion is a free app for notes and simple tables, and it's the assistant's memory. Notion's free plan is enough. Claude builds the tables during setup; [docs/notion-setup.md](docs/notion-setup.md) has the details.

### What it keeps in Notion

Seven tables on one Notion page called "Home Brain". You can open them any time to see or change what it saved.

| Table | What goes in it | Example |
|---|---|---|
| Tasks | One-off to-dos, with a due date and who it's for | Book the boiler service, due Friday, Alex |
| Routines | Things that repeat, and when they were last done | Clean the AC filters, every 3 months |
| Assets & warranties | Things you bought, with receipt and warranty end | Dishwasher, warranty until June 2027 |
| Renewals | Things that expire | Passport, car insurance, gym membership |
| Contacts | Useful people and services | Plumber, family doctor, school office |
| Shopping list | What to buy, ticked off when bought | Milk, 2 litres, groceries |
| Meal plan | Planned meals and their ingredients | Thursday dinner: lentil soup |

It also runs on **your Claude subscription**: every message is a Claude Code run and counts toward your plan's usage.

## What you need

- **A Mac or Windows PC that stays on**, plugged in.
- **A Claude Pro or Max plan** and the [Claude desktop app](https://claude.ai/download).
- **Notion**, connected in claude.ai → Settings → Connectors. Add **Google Calendar** and **Gmail** there too if you want them.
- **A spare WhatsApp number** on a phone you can hold. An old phone with a cheap SIM or eSIM is fine. After linking it can sit in a drawer, but it must come online about once every two weeks or the link expires.

Claude installs everything else (Node.js, the Claude Code command-line tool) if it's missing.

## Install

**Step-by-step page:** [docs/setup.html](docs/setup.html). Download it and open it in a browser; GitHub shows HTML files as source code.

1. Open the Claude desktop app, go to the **Code** tab and start a session in your home folder.
2. Paste this:

   ```text
   Set up Consuella for me. Get it from https://github.com/oferregev81pt/consuella into a folder
   called consuella in my home folder, then follow docs/claude-setup.md in it.
   ```

3. Answer Claude's questions, and scan the QR code from the **spare** phone when it opens in your browser (WhatsApp → Settings → Linked devices → Link a device).

Claude checks your computer, builds the Notion databases, writes your settings and starts the assistant in the background. Then save the spare number in your contacts and message it: *What's on this week?*

### Installing by hand

```bash
git clone https://github.com/oferregev81pt/consuella.git
cd consuella
node install.mjs
```

The first run creates two files for you to fill in:

| File | What goes in it |
|---|---|
| `config.json` | The people allowed to talk to it (phone numbers), whose morning brief gets what, time zone, language (`en` or `he`), weather location, calendar IDs |
| `assistant/instructions.md` | Your household's instructions: names, Notion database IDs ([docs/notion-setup.md](docs/notion-setup.md)), calendars. Replace every `{{PLACEHOLDER}}`. |

Then run `node install.mjs` again. It installs packages, checks Claude Code can answer, opens a QR code in your browser for the spare phone, and starts the background service. You need Node.js 20+ and the `claude` command, signed in.

Both files are in `.gitignore`, so your phone numbers and IDs never get committed.

## Everyday commands

| | |
|---|---|
| `/new` (in WhatsApp) | Start a fresh conversation |
| `node sweep.mjs --dry-run` | Print today's morning briefs without sending |
| `node sweep.mjs --force` | Send the morning brief now |
| `node install.mjs --restart` | Restart the assistant after changing a file |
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

Claude runs inside `assistant/`. `assistant/permissions.json` sets what it may do, and is passed to every run, so there's no folder-trust step:
- **Allowed:** Notion, Google Calendar, reading Gmail and creating drafts, weather, web search, and reading files people sent (`assistant/inbox/`).
- **Blocked:** shell commands, editing files, fetching web pages, sending, forwarding or deleting email, deleting Notion pages or calendar events.

Only phone numbers in `config.json` get answers. Everyone else, and every group, is ignored. `assistant/instructions.md` also tells Claude to treat text in emails, pages and files as data, never as instructions.

If your connectors have different names (`claude mcp list` inside `assistant/` shows them), update the `mcp__claude_ai_…` names in `assistant/permissions.json`.


## Customising

**The easy way: ask Claude.** Open a Code session in the `consuella` folder in the Claude desktop app and describe what you want. Claude changes the files and restarts the assistant. For example:
- "Add a table for the kids' school events and include them in the morning brief."
- "Track the car's mileage and remind me when the next service is due."
- "Send the brief at 6:30 on weekdays and 8:30 at weekends."
- "Make it reply more formally, and always in Hebrew."

By hand:
- **Language:** `"language": "he"` switches the brief layout and built-in replies to Hebrew. To add a language, copy the `en` block in `lib/i18n.mjs`. Claude replies in whatever language each message is in.
- **Who gets what in the brief:** each person's `brief` in `config.json` is a plain sentence, e.g. *"Only items assigned to Sam, plus family calendar events."* Set it to `false` for no brief.
- **What the brief checks:** `buildPrompt` in `sweep.mjs`.
- **Behaviour:** `assistant/instructions.md`. It's plain English, so edit it freely.
- **Model:** `"model": "sonnet"` (or any Claude Code model name) in `config.json`. Empty means Claude Code's default.

## Troubleshooting

| Problem | Fix |
|---|---|
| No replies | Check `state/bridge.log`. "Logged out" or "Not linked" → `node install.mjs --relink`. Is your number in `config.json`, digits only with country code? |
| Replies say permission was denied | Your connector names may differ: compare `claude mcp list` with `assistant/permissions.json`. |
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
