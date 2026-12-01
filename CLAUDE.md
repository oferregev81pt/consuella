# Consuella: notes for Claude

This folder is a WhatsApp household assistant. The person you're talking to usually owns this copy and wants to change how their assistant works. They may not be technical: keep explanations short, make the change, restart, and tell them how to try it on WhatsApp.

## How it fits together

- `bridge.mjs`: the one background process. It receives WhatsApp messages, runs `claude -p` in `assistant/` for each one, replies, and sends the morning brief.
- `assistant/instructions.md`: the assistant's behaviour, in plain English, including the Notion database IDs. Most changes ("reply more formally", "handle X like this") go here. Its template is `assistant/instructions.example.md`.
- `assistant/permissions.json`: which tools the assistant may use. Add a tool here only when a new feature needs it, and keep the deny list.
- `assistant/mcp.json` and `weather-mcp.mjs`: the local weather tool. A new local tool follows the same pattern.
- `config.json`: people, phone numbers, time zone, brief time, language, weather location. Its template is `config.example.json`.
- `sweep.mjs`: the morning brief. `buildPrompt` decides what it checks.
- `lib/`: config loading, the Claude runner, strings (`i18n.mjs`), weather, voice notes, the QR page.
- `install.mjs`: setup and the background service.

## Common changes

- **New kind of thing to track:** create a Notion database with the Notion connector, add it to the table in `assistant/instructions.md` with rules for handling it, and add it to `buildPrompt` in `sweep.mjs` if it belongs in the brief.
- **Brief time or who gets what:** `config.json` (`briefTime`, each person's `brief`).
- **New person:** add them to `config.json` and to the people section of `assistant/instructions.md`.

## After any change

1. `node --check` every `.mjs` file you edited, and make sure `config.json` and `assistant/permissions.json` are still valid JSON.
2. Restart the assistant: `node install.mjs --restart`.
3. Check http://127.0.0.1:8787/health (the port is `httpPort` in `config.json`) shows `"whatsapp": "connected"`, and look at the end of `state/bridge.log` for errors.
4. To test the brief without sending it: `node sweep.mjs --dry-run`.

## Don't

- Commit or push `config.json`, `assistant/instructions.md`, `state/` or `assistant/inbox/`. They hold the household's private data, and they're in `.gitignore`.
- Loosen `assistant/permissions.json` (shell, file editing, sending email, deleting) without saying exactly what it would allow and getting a yes.
- Touch `state/auth/`: it's the WhatsApp login. To link again, use `node install.mjs --relink`.
