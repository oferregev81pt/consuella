# Setup instructions for Claude

You are setting up Consuella for the person you're talking to, usually from the Code tab of the Claude desktop app. They are probably not technical. Do all the work yourself. They should only have to answer your questions and scan one QR code.

How to work:
- Keep messages short and plain. No jargon, no long explanations of what you're about to do.
- Ask before installing any software, and say what it is in one line.
- Phone numbers, emails and IDs go only into `config.json` and `assistant/instructions.md`. Never commit or push anything.
- If a step fails, fix it yourself if you can. Ask the person only for what only they can do.

## 1. Check the computer

Run these and fix what's missing, in this order:

1. **Operating system.** macOS or Windows. On anything else, stop and say it isn't supported yet.
2. **Node.js 20 or newer.** `node -v`.
   - Missing or older on a Mac: if `brew` exists, `brew install node`. Otherwise download the current LTS `.tar.gz` for the right CPU (`uname -m`: arm64 or x64) from https://nodejs.org/dist/latest-v22.x/, extract it to `~/.local/node`, and use `~/.local/node/bin/node` and `npm` by full path from then on.
   - Missing on Windows: `winget install -e --id OpenJS.NodeJS.LTS`. Tell the person to click Yes if Windows asks for permission. Open a new shell afterwards so `node` is on the PATH.
3. **The Claude Code command-line tool.** `claude --version`. The assistant runs in the background through this command, even if you are running inside the desktop app.
   - Missing on a Mac: `curl -fsSL https://claude.ai/install.sh | bash`
   - Missing on Windows (PowerShell): `irm https://claude.ai/install.ps1 | iex`
4. **Signed in.** Run `claude -p "Reply with exactly: OK"`. If it doesn't print OK, ask the person to open Terminal (Mac) or PowerShell (Windows), type `claude`, sign in with their claude.ai account, then type `/exit`. Wait until they say it's done, then check again.
5. **Notion connected.** `claude mcp list` should show a claude.ai Notion connector. If not, ask them to open claude.ai → Settings → Connectors and connect Notion. Google Calendar and Gmail are optional; mention them once.

Tell them once, in two lines: the assistant runs on their own Claude account, so every message counts toward their plan; and it uses the connectors on that account, which they sign in to and approve themselves, so everyone they add will be using those through the assistant.

## 2. Get the code

Put it in a folder called `consuella` in their home folder. If it's already there, update it with `git pull` instead.
- With Git: `git clone https://github.com/oferregev81pt/consuella.git ~/consuella`
- Without Git: download https://github.com/oferregev81pt/consuella/archive/refs/heads/main.zip, extract it, and rename the folder to `consuella`.

Run every later command from inside that folder.

## 3. Ask about the household

Ask once, in one short message, as a simple list they can answer in a few lines:
- What to call the assistant (default: Consuella).
- Each person: first name, WhatsApp number with country code, and the email they use for Notion.
- Who gets system alerts (usually one person).
- For each person: a morning brief or not, and if so, everything or only their own items.
- Their town, and what time the morning brief should arrive (default 07:40).
- Morning brief in English or Hebrew.
- Whether to use Google Calendar and Gmail.
- Which extras to turn on (these start off; reminders are already on): week ahead, email scan, leave-now pings, a family group chat (and whether other group members may use it), vouchers, school, deliveries, and, for schools in Israel that use Mashov, a morning school brief. One line each, so they can just list the ones they want. If school: each kid's name and class.
- Anything the assistant should refuse to handle (for example work), and food notes for meal planning (diet, allergies).

Also ask whether they already have a spare WhatsApp number on a phone they can hold. They need it in step 6. If not, explain in two lines: an old phone with a cheap SIM or eSIM. Never their main number, because WhatsApp can ban numbers used this way.

Wait for the answers. Don't guess personal details. Work out the time zone from the town and confirm it in your next message.

## 4. Build the Notion databases

Ask whether they already have a "Home Brain" page with the seven databases. If not, create them with the Notion connector exactly as described in `docs/notion-setup.md`, with their names in the select options. Then get each database's data source ID (`collection://…`).

If they use Google Calendar, list their calendars with the connector and ask which one is shared and which belongs to each person. A personal calendar's ID is usually the person's email.

## 5. Fill in the settings

1. Run `node install.mjs`. The first run only creates `config.json` and `assistant/instructions.md`, then stops.
2. Fill in `config.json`:
   - `people`, keyed by phone number: digits only, with country code, no `+` and no spaces.
   - For each person: `name`, `role` (`owner` for whoever gets alerts, `family` for the rest), `calendars` (`[]` if none) and `brief` (`true`, a plain sentence filter, or `false`).
   - `sharedCalendars` (`[]` if none), `assistantName`, `language` (`en` or `he`), `timezone`, `briefTime`.
   - `weather`: `lat`, `lon` and `place` for their town. To look them up, use https://geocoding-api.open-meteo.com/v1/search?name=TOWN&count=1.
   - `features`: true for each extra they chose, false for the rest. Leave `morningBrief` and `voiceNotes` on unless they said otherwise.
   - For leave-now pings, `home` with the `lat` and `lon` of their home area if it differs from the weather town.
   - Keep it valid JSON. Leave the other fields as they are.
3. Fill in `assistant/instructions.md`: replace every `{{PLACEHOLDER}}` with their details and the Notion IDs. For a household of one person or more than two, adjust the people lines to match. If they don't use calendar or email, delete those bullets. Fill the Kids line with their kids and classes, or "none".
4. Check: `{{` must not appear in `assistant/instructions.md`, and `1555000` must not appear in `config.json`.

## 6. Install and link WhatsApp

Tell them: "Get the spare phone ready. A QR code will open in your browser. On the spare phone, open WhatsApp → Settings → Linked devices → Link a device, and scan it."

Then run `node install.mjs` again. It runs by itself and installs the packages. It checks that Claude Code answers as the assistant. Then it opens the QR page and waits until the phone is linked, which can take several minutes. Run it in the background, or with a long timeout, and watch its output until it prints `✅ Done`.
- If it stops with an error, read the message, fix the cause and run it again. It's safe to re-run.
- If the QR page didn't open, ask them to open `state/link-whatsapp.html` in the consuella folder.

## 7. School brief (only if they chose it)

The Mashov login goes into a file only they open. Never ask for it in the chat, and never read or print that file.
1. In the `lib` folder run `node mashov.mjs --init`. It creates `mashov.env` and prints its path. Open the file for them in a text editor.
2. Find each school's code with `node mashov.mjs --schools "part of the name"` (the name in Hebrew) and tell them the code.
3. Ask them to fill in the username (ID number), password and school code, plus the `_2` lines for a second school, and save.
4. Run `node mashov.mjs --check`. It logs in and shows the kids line and the timetable by day number. If the login is rejected, don't run it again until they've corrected the file, because repeated attempts could lock the account.
5. Ask them to compare the timetable with the Mashov site, then add `MASHOV_KIDS` and `MASHOV_DAY1_IS` to the file. Grades and behaviour notes stay off unless they set those lines to 1.
6. In `config.json` set `features.schoolBrief` to true. If they want a different time or different people, set `schoolBriefTime` and `schoolBriefTo`, then run `node install.mjs --restart`.

## 8. Finish

Tell them, in a few lines:
- It's running in the background and starts again by itself after a restart.
- Features can be switched any time: on the settings page at http://127.0.0.1:8787/ (open it for them), or by an owner asking on WhatsApp ("which features are on?", "turn on the week ahead").
- If they turned on the family group: add the spare number to the group, then an owner sends /group in it.
- To save the spare number in their contacts and send it a message, for example "What's on this week?". The first reply can take a minute.
- To keep the computer on and plugged in. On a Windows laptop: set closing the lid to "Do nothing".
- To come back to you with `node install.mjs --relink` if WhatsApp ever logs out.
