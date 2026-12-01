# Hearth

A household finance planner built as a **node graph**, a bit like Blender's node editor. Budget sheets, expense logs, goals, trips, properties and businesses are nodes. Links carry data and money between them. A dashboard rolls everything up and raises a flag when a budget is overspent or a goal falls off track.

It's a static site with no build step, so it runs on GitHub Pages. Firebase handles the logins and live sync between the two of you.

## What's in the graph

| Node | What it does |
|---|---|
| **Category List** | A shared list of expense, asset, debt, income or account categories. Lists can extend other lists. |
| **Budget Sheet** | One person, or the joint household. Holds income, monthly budget lines (each per month, year, paycheck, week…), balances, cards and profile. It takes spending from expense logs and sends money out on its orange **Allocate $** socket. |
| **Expense Log** | Transactions. The line item matches a budget line, and the category fills in from that line. |
| **Google Sheet Feed** | Reads the expense tab that Gemini updates, from a published CSV link or through the Sheets API with your Google login. |
| **Filter / Sum By** | Picks out transactions (by owner, category, text, period) and groups them into a table. |
| **Goal** | A target, an amount saved and a due date. Money flowing in shows whether it's on track or how much it needs per month. |
| **Trip** | A budget split into line items, with funding, actual spending and points offset. |
| **Property** | Value, mortgage, carrying costs and rent. Flags a rental that loses money, negative equity, or overdue maintenance. |
| **Business** | Income and expense by month against a net target per month. Flags when it's under water. |
| **Points & Miles, Checklist, Note, Value, Date, Math, Formula** | Small helper nodes. |
| **Dashboard** | Everything wired into it rolls up into the dashboard view. |

**Money flows are links.** Drag from a sheet's *Allocate $* socket to a goal's *Funding* socket, then double-click the $ label to set the amount, the period and a label (e.g. `$560 / paycheck · Mexico`). The sheet's free cash goes down by that amount and the goal's funding goes up. Shared bills work the same way: each person's *Allocate $* goes into the Joint sheet's *Transfers in*.

**Rules** live on the dashboard and check every budget sheet. Examples: *cut eating out 10%*, *cap Clothing at $100/mo*, *planned savings rate ≥ 30%*, *goals & trips on track*, *net worth ≥ $X*. Tick **Apply** on a "cut" rule to actually lower those budgets everywhere.

**Dashboard widgets are functions.** Click ƒ on any widget to see and edit its JavaScript expression, with a live preview. For example:

```js
h.categories.map(c => ({ label: c.name, value: c.spent, target: c.budget }))
sum(ledger.filter(r => r.month === month && r.category === 'Food'), 'amount')
goals.map(g => ({ label: g.title, value: g.progress, text: g.statusText, state: g.status }))
```

## Receipts

The **Receipts** tab (press 3) is a manual way to log a purchase. It sits next to the Google Sheet pipeline and doesn't replace it.

- **＋ Add receipt**: take or pick a photo. Long receipts can be several photos. The app reads the store, date, total and items **on your device** (Tesseract, hosted in `vendor/tesseract/`), so the photo is never sent to an outside service. Check what it read, then pick **whose budget** (an Expense Log node) and the **budget line item**. The total is added to that log as one row marked 🧾. If the same date and amount is already in that log or a Sheet feed, you get a warning so it isn't counted twice.
- **Might return**: tick it on any item you're unsure about and set the store's return window. The window defaults to 30 days, or to whatever you used last time for that store. Five days before the window closes, the item shows under **Return reminders**, gets a flag on the dashboard and a badge on the tab, and a toast appears once a day when you open the app. Mark it **Returned** (its price comes off the expense row) or **Keep**.
- **Search** finds any receipt where every word you type appears in the store, the items, the notes or the scanned text, e.g. `yogurt`, `target 54.20`.
- **Kept for a year**: a receipt and its scan are deleted automatically once they're more than a year old. One dated Nov 30, 2026 is kept through Nov 30, 2027. The expense row it created stays in the log.

Scans are stored in Firestore under `spaces/<space>/receiptScans`, compressed to under ~850 KB a page, and only fetched when you open a receipt. They're covered by the same rules as everything else, so the free Spark plan is enough and you don't need Firebase Storage. Backups include the receipt details but not the photos.

## Editor controls (Blender-ish)

| | |
|---|---|
| Shift A, or double-click empty space | Add node (searchable) |
| Drag socket → socket | Link. Dragging off a linked input detaches it. Dropping a link on empty space opens the add menu, already linked. |
| Ctrl + right-drag, or the ✂ tool | Knife: cut links |
| Double-click a link | Insert a reroute dot |
| H / Ctrl H / M | Collapse / hide unused sockets / mute |
| Ctrl J / Alt P | Put in a frame / remove from frame. Collapsing a frame folds its links into one. |
| ⇥ tool | Fold every link into the Dashboard, so they show as short labelled stubs instead of long wires |
| E, or ✷ Explode (▾ for options) | Switch between your compact layout and an exploded view: **Spread** keeps your layout with more room (moves still save), **Flow** re-arranges by data flow left→right to untangle links (view only). Either way your partner's view and the saved layout are untouched. |
| ⇄ tool | Show only the links of the selected nodes |
| ∿ tool | Curved / straight / stepped links |
| Ctrl D / C / V, X, Ctrl Z | Duplicate / copy / paste, delete, undo |
| 1 / 2 / 3 / N | Graph / Dashboard / Receipts / side panel |

The side panel has the **Inspector** (edit the selected node), **Notes** and **History**. Notes can be pinned, attached to a node, and assigned to the other person for review. History records every change with who made it.

## Running it

### Local mode (no setup)

Serve the folder (`python3 -m http.server`) or open the GitHub Pages URL. With `firebase: null` in `config.js`, data stays in that browser. Open a second tab as the other person to watch live sync between tabs.

### Shared mode (logins + live sync), about 15 minutes

1. Create a free project at <https://console.firebase.google.com> and add a **Web app**. Copy its config object.
2. **Authentication → Sign-in method**: enable **Google**. Email/Password also works, but the email must be verified. **Settings → Authorized domains**: add `<you>.github.io`.
3. **Firestore Database → Create** (Standard edition, production mode, database ID `(default)`). Paste `firestore.rules` into the Rules tab, put your two real emails in it *there* (keep the placeholders in the repo copy), and publish.
4. Optional, for reading the Gemini-updated sheet without publishing it: in the Google Cloud console for the same project, enable the **Google Sheets API**. Under **OAuth consent screen**, add both of you as test users.
5. Edit `config.js`: paste the Firebase config, and list each person as a SHA-256 fingerprint of their sign-in email (`emailSha256`) with a color. Get a fingerprint by opening the site, pressing F12 and running `await hearth.hash('you@gmail.com')`; signing in with an unlisted account also shows it. Display names come from your Google profiles. Commit and push.
6. Sign in, then **Workspace → Import Excel workbook** and pick `Overall_Outlook.xlsx`.

The Firebase web config is not a secret, so it's fine for it to be public. Access is enforced by the rules in the Firebase console. **No personal data is in this repo** — no financial data, no names, no email addresses (only their fingerprints). The workbook is read inside your browser and saved to your private Firestore; the importer finds your tabs by their table layout, not by name.

### Editing at the same time

Every node, table row, link and comment is written separately, as a field-level patch. If one of you edits Groceries while the other edits Gas on the same sheet, both edits survive. If you both change the *same* cell, the last write wins. Each of you sees the other's selection outlined in their color, and every change is stamped with who made it.

### Keeping the Gemini pipeline

Leave the receipt/statement → Gemini → Google Sheet automation as it is. In the **Google Sheet Feed** node, either:

- paste a **Publish to web → CSV** link for the expense tab (simplest; anyone who has the link can read that tab), or
- choose **Sheets API**, paste the spreadsheet URL and a range like `Your Expenses!B5:H`, and sign in with Google.

Then wire the feed into the person's sheet *instead of* the imported snapshot log, so rows aren't counted twice. Feeds refresh when the app opens (at most every 6 h), or with **Fetch now**.

## Files

```
index.html          app shell
config.js           Firebase config + who's in the household
firestore.rules     access rules (paste into Firebase console)
css/app.css         dark / light themes
js/model.js         node types: sockets, inspector layout, compute()
js/engine.js        graph evaluation, rules, household roll-up, expression helpers
js/graph.js         the node editor (pan/zoom, links, frames, folding, knife, minimap)
js/inspector.js     side-panel editor (rows are patched one by one)
js/dashboard.js     widgets, rules editor
js/charts.js        small SVG charts with tooltips
js/notes.js         notes / review requests / history
js/receipts.js      receipt text parsing, return reminders, search, 1-year retention
js/receiptsView.js  the Receipts tab: add / edit / search / return reminders
js/store.js         optimistic store, undo, local backend
js/firebase.js      Firebase auth + Firestore sync + presence
js/importer.js      Overall_Outlook.xlsx → graph; CSV / Sheets feeds
js/demo.js          fictional demo household
vendor/xlsx.full.min.js   SheetJS (loaded only when importing)
vendor/tesseract/   Tesseract.js OCR + English data (loaded only when reading a receipt)
```

Backups: **Workspace → Export backup** downloads everything as JSON. **Restore backup** loads it back.
