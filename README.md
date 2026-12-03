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
- **More features you can switch on:** a family group chat, an email scan for bills and deliveries, a week-ahead message, leave-now pings, vouchers, school, packages and a morning school brief from Mashov (Israel). See [Features](#features).

## Before you start: three things to know

> **It runs on your own Claude account.** Every reply, the morning brief and every scheduled feature is a Claude Code run on *your* Claude plan, so it counts toward your plan's usage limits. Notion, Google Calendar and Gmail are reached through the connectors on *your* claude.ai account (Settings → Connectors). You sign in to each one and grant it access yourself, in Notion's or Google's own screens. The assistant can reach only what those connectors can reach, and of that, only what `assistant/permissions.json` allows. Everyone you list in `config.json` (and group members, if you allow them) is using your Claude account and your connectors through the assistant, so list only people you trust. Disconnecting a connector in claude.ai cuts the assistant off from it straight away.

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

Some features add a table the first time they're used (Vouchers, School, Deliveries). The assistant creates it on the same page.

## What you need

- **A Mac or Windows PC that stays on**, plugged in.
- **A Claude Pro or Max plan** and the [Claude desktop app](https://claude.ai/download). The assistant uses this account for everything.
- **Notion**, connected to that account in claude.ai → Settings → Connectors. Add **Google Calendar** and **Gmail** there too if you want them. Each connector asks you to sign in and approve access; the assistant gets exactly that access, no more.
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
| `/features` (in WhatsApp) | List which features are on |
| http://127.0.0.1:8787/ | Settings page: switch features on and off (on the assistant's computer only) |
| `node sweep.mjs --dry-run` | Print today's morning briefs without sending |
| `node sweep.mjs --force` | Send the morning brief now |
| `node install.mjs --restart` | Restart the assistant after changing a file |
| `node install.mjs --relink` | Link the spare phone again (after WhatsApp logs it out) |
| `node install.mjs --uninstall` | Stop and remove the background service |
| `state/bridge.log` | The log |

## Features

The basics are always on. Everything else is a switch. The Default column shows which ones start on.

| Feature | What it does | Needs | Default |
|---|---|---|---|
| Morning brief | A short message each morning with what's due, per person | | on |
| Voice notes | Voice notes turned into text on your computer | | on |
| Week ahead | Once a week: next week's events, clashes, unassigned tasks, routines due | Google Calendar | off |
| Email scan | Three times a day: adds bills and renewals from new email, flags deliveries, suggests calendar events (👍 to add) | Gmail | off |
| Leave-now pings | "Leave in 5 minutes" before events with an address. Drive time from home via OpenStreetMap, so event addresses go to OpenStreetMap's free services | Google Calendar, a home location | off |
| Family group chat | An owner sends `/group` in a WhatsApp group to let it listen there. It only reads messages that say its name, reply to it, or 👍 its messages; `/ungroup` stops it | | off |
| Group members can use it | People in that group who aren't in `config.json` can call it too, with email blocked for them in the permissions | Family group chat | off |
| Vouchers | Logs store vouchers from photos, with the photo, and sends them back when you ask at the checkout | | off |
| School | Kids' exams and homework: logged and added to the shared calendar; suggested from class messages in the group | Kids listed in `instructions.md` | off |
| Deliveries | Packages, pickup points and codes, from forwarded courier messages (and email, if Email scan is on) | | off |
| Reminders | "Remind me tomorrow at 9 to call the dentist": a WhatsApp message at that time, once or repeating | | on |
| School brief (Mashov) | Schools in Israel: each school morning, the kids' timetable, recent homework (mark it as read by replying) and new teacher messages. The people who get it can also ask about school in a private chat, checked live and read-only | A Mashov parent login | off |

**Setting up the school brief:** in the `lib` folder run `node mashov.mjs --init`, fill in the file it names (it stays on your computer, outside this folder), then run `node mashov.mjs --check` to get the kids' ids and work out which weekday is "day 1". New grades and behaviour notes are off unless you set them to 1 in that file. Then turn the feature on. The brief is in Hebrew and goes out Sunday to Friday at `schoolBriefTime` (default 07:00) to the people in `schoolBriefTo` (default: the owners). Both are in `config.json`; restart the assistant after changing them. Mashov's API is unofficial: use it only with your own account. Based on [mashov-parent-brief](https://github.com/ofershap/mashov-parent-brief) by Ofer Shapira (MIT).

**Three ways to switch them,** all taking effect within a minute, no restart:
- **The settings page** at http://127.0.0.1:8787/, opened on the assistant's computer.
- **WhatsApp:** an owner asks *"which features are on?"* or *"turn off the week ahead"*. Only people with `"role": "owner"` can switch; anyone can ask what's on.
- **`config.json`**, under `"features"`.

Each feature's rules for Claude are in `assistant/features/<name>.md`, and Claude only gets them while the feature is on. To add a feature of your own, ask Claude in the `consuella` folder.

## Where it runs, and how

Everything runs on your own computer, in the `consuella` folder (Claude's setup puts it in your home folder). Nothing is hosted anywhere else, and there's no server to pay for.

What happens when someone sends a message:
1. WhatsApp delivers it to the spare number, which is linked to your computer the way WhatsApp Web is.
2. `bridge.mjs`, a small Node.js program running in the background, receives it. Voice notes are turned into text right there with Whisper. Photos and PDFs are saved in `assistant/inbox/`.
3. The bridge runs Claude Code (`claude -p`) in the `assistant/` folder with the message, the assistant's instructions and its permissions. It's the same Claude Code you use, signed in to your account, so it counts toward your plan.
4. Claude reads and updates Notion (and Calendar or Gmail, if connected) through your claude.ai connectors, and writes a reply.
5. The bridge sends the reply on WhatsApp.

So a message passes through WhatsApp, Anthropic and Notion (or Google), the same as using those services yourself, on your accounts. The WhatsApp login, conversation ids and logs stay on your computer in `state/`.

The bridge also serves a small settings page at http://127.0.0.1:8787/. It only answers on this computer, and anything that changes something needs a secret token from `state/admin-token`, so a website open in your browser can't use it to send messages or flip switches.

The bridge is also what sends the morning brief, and it looks after itself:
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

## Guardrails

The assistant is limited in three layers. Each is a plain file you can read and change. Underneath them all is your own Claude account: the assistant can never reach more than the connectors you've connected there.

| Layer | File | What it does |
|---|---|---|
| Who can use it | `config.json` | Only the phone numbers listed there get answers. Group chats are ignored unless an owner registers one with `/group`; in it, other members can call the assistant only if "Group members can use it" is on. |
| What it can do | `assistant/permissions.json` | The tools Claude may use. Claude Code enforces this itself: a blocked tool isn't available at all, whatever a message says. |
| How it behaves | `assistant/instructions.md` | The assistant's own CLAUDE.md, in plain English: home topics only, archive instead of delete, never store ID or card numbers, no payments, sign-ins or messages to other people, and treat text in emails, pages and files as information, never as orders. |

What `permissions.json` allows and blocks out of the box:
- **Allowed:** Notion, Google Calendar, reading Gmail and creating drafts, weather, web search, and reading files people sent (`assistant/inbox/`).
- **Blocked:** shell commands, editing files, fetching web pages, sending, forwarding or deleting email, deleting Notion pages or calendar events.

The instructions are rules Claude follows; the permissions are hard limits. That's why anything risky is blocked in the permissions file, not only asked for in the instructions. The same goes for group members: they run with every email tool removed from their permissions, not just an instruction not to read email.

**Changing them.** Ask Claude in a Code session in the `consuella` folder, for example *"Let it add events to the shared calendar only"* or *"Never answer questions about money"*. You can also edit the files yourself. Changes to `instructions.md`, `permissions.json` and feature switches apply from the next message. Other changes to `config.json` need `node install.mjs --restart`.

The `CLAUDE.md` at the top of the folder is different: it guides Claude when you ask it to change the project, and it tells Claude to explain and get your yes before loosening any permission.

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
