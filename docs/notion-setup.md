# Setting up the Home Brain in Notion

The assistant keeps the household's to-dos, routines, warranties, renewals, contacts, shopping list and meal plan in seven Notion databases. You create them once, then put their IDs in `assistant/instructions.md`.

## Option A: let Claude build it (easiest)

1. In [claude.ai](https://claude.ai), connect the **Notion** connector (Settings → Connectors).
2. Start a new chat and paste the prompt below. Change the two names first.
3. Claude creates a "Home Brain" page with the seven databases and replies with their data source IDs (`collection://…`). Copy them into the table in `assistant/instructions.md`.

```text
In my Notion, create a page called "Home Brain" with these seven databases inside it.
People in the household: Alex and Sam (use these names in the Owner / Added by / Planned by selects).

1. Tasks: Task name (title), Status (status: Not started, In progress, Done, Archived), Due (date),
   Category (select: Errand, Family, Health, Household, Admin, Other), Assignee (person), Notes (text).
2. Routines: Routine (title), Area (select: Home, Car, Health, Garden, Pets, Other), Every (number),
   Unit (select: days, weeks, months, years), Last done (date), Remind days before (number),
   Owner (select: Alex, Sam, Both), Active (checkbox), Notes (text).
3. Assets & Warranties: Item (title), Type (select: Appliance, Electronics, Furniture, Vehicle, Other),
   Brand / model (text), Bought on (date), Store (text), Price (number), Warranty until (date),
   Service phone (phone), Receipt (files), Location (text), Notes (text).
4. Renewals: Name (title), Kind (select: Insurance, ID document, Licence, Subscription, Membership, Other),
   For (select: Alex, Sam, Family), Expires (date), Remind days before (number), Auto-renews (checkbox),
   Provider (text), Cost (number), Notes (text).
5. Contacts & Info: Name (title), Kind (select: Tradesperson, Doctor, School, Service, Other),
   What for (text), Phone (phone), Email (email), Website (url), Last used (date),
   Rating (select: ⭐, ⭐⭐, ⭐⭐⭐, ⭐⭐⭐⭐, ⭐⭐⭐⭐⭐), Notes (text).
6. Shopping List: Item (title), Status (select: To buy, Bought, Archived), Qty (text),
   Category (select: Groceries, Household, Pharmacy, Baby & Kids, Other), Added by (select: Alex, Sam, Both), Notes (text).
7. Meal Plan: Dish (title), Date (date), Meal (select: Dinner, Lunch, Breakfast, Other),
   Ingredients (text), Notes (text), Planned by (select: Alex, Sam, Both).

Optionally add to Routines a "Next due" formula: dateAdd(Last done, Every, Unit).
When done, list each database's name with its data source ID (collection://...).
```

Share the page with the other person in Notion so the Assignee field can pick them.

## Option B: build it by hand

Create the same seven databases with the properties listed above. **Property names must match exactly** (the assistant and the morning brief refer to them by name). Select options can be anything you like, but the Status values in Tasks and Shopping List, and the Unit values in Routines, are used by the rules in `assistant/instructions.md`.

To find a database's data source ID, ask Claude Code in this folder: `What's the data source ID of my Notion "Tasks" database?`, or open the database in Notion, copy its link, and ask Claude to fetch it.

## Changing the schema

Rename a property or add a database? Update the table in `assistant/instructions.md` to match, and check the brief rules in `sweep.mjs` if you renamed anything in Tasks, Routines, Assets & Warranties or Renewals.

## Calendars and email

These are optional. Connect **Google Calendar** and **Gmail** in claude.ai, then:
- Put calendar IDs in `config.json` (`sharedCalendars` and each person's `calendars`) so the morning brief reads them.
- Describe them in the Calendar section of `assistant/instructions.md`.

A personal calendar's ID is usually the account's email address. A shared calendar's ID is under Google Calendar → Settings → the calendar → *Integrate calendar*.

If you don't use them, delete the Calendar and Email bullets from `assistant/instructions.md`.

## Tables that features add

Three optional features keep their own table on the same Home Brain page: **Vouchers**, **School** and **Deliveries**. You don't need to create them. The first time a feature that's switched on needs its table, the assistant looks for it by name and, if it isn't there, creates it with the fields listed in `assistant/features/<feature>.md`.
