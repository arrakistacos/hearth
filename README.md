# Hearth

A household finance planner built as a **node graph**, a bit like Blender's node editor. Budget sheets, expense logs, goals, trips, properties and businesses are nodes. Links carry data and money between them. A dashboard rolls everything up and raises a flag when a budget is overspent or a goal falls off track.

It's a static site with no build step, so it runs on GitHub Pages. Firebase handles the logins and live sync between the two of you.

## What's in the graph

| Node | What it does |
|---|---|
| **Category List** | A shared list of expense, asset, debt, income or account categories. Lists can extend other lists. |
| **Budget Sheet** | One person, or the joint household. Holds income, monthly budget lines (each per month, year, paycheck, week…), balances, cards and profile. It takes spending from expense logs and sends money out on its orange **Allocate $** socket. |
| **Expense Log** | Transactions. The line item matches a budget line, and the category fills in from that line. |
| **Google Sheet Feed** | Reads one tab of the Google Sheet that Gemini updates (privately through your Google sign-in, or by link). All fetched rows are listed a month at a time; you can change a row's line item or category, or skip it. Your edits are pinned to a fingerprint of the row (date + store + amount), so refetching never undoes them or creates duplicates. Wire a Category List into it for the category dropdown. |
| **Filter / Sum By** | Picks out transactions (by owner, category, text, period) and groups them into a table. |
| **Goal** | A target, an amount saved and a due date. Money flowing in shows whether it's on track or how much it needs per month. Status: **Draft** (proposal in work, no flags), **Open** (seeking funding, checked for on-track), **Completed** (funded & secured), **Closed** (abandoned) — Completed/Closed goals flag any money still flowing in. |
| **Trip** | A budget split into line items, with funding, actual spending and points offset. |
| **Property** | Value, mortgage, carrying costs and rent. Flags a rental that loses money, negative equity, or overdue maintenance. |
| **Business** | Income and expense by month against a net target per month. Flags when it's under water. |
| **Points & Miles, Checklist, Note, Value, Date, Math, Formula** | Small helper nodes. |
| **Dashboard** | Everything wired into it rolls up into the dashboard view. |

**Money flows are links.** Drag from a sheet's *Allocate $* socket to a goal's *Funding* socket (or use *Allocate to…* in the sheet's Inspector), then pick **which account pays** — any asset or debt on that sheet — plus the amount, period and a label (e.g. `$560 / paycheck · Travel savings`). Each account's balance row shows how much it's committed per month; funding from a debt is noted. The sheet's free cash goes down by that amount and the goal's funding goes up. Shared bills work the same way: each person's *Allocate $* goes into the Joint sheet's *Transfers in*.

**Rules** live on the dashboard and check every budget sheet. Examples: *cut eating out 10%*, *cap Clothing at $100/mo*, *planned savings rate ≥ 30%*, *goals & trips on track*, *net worth ≥ $X*. Tick **Apply** on a "cut" rule to actually lower those budgets everywhere.

**Dashboard widgets are functions.** Click ƒ on any widget to see and edit its JavaScript expression, with a live preview. For example:

```js
h.categories.map(c => ({ label: c.name, value: c.spent, target: c.budget }))
sum(ledger.filter(r => r.month === month && r.category === 'Food'), 'amount')
goals.map(g => ({ label: g.title, value: g.progress, text: g.statusText, state: g.status }))
```

## Paying a property's costs from a budget sheet

A property's **Recurring costs** table lists what it costs beyond the mortgage fields: lawn care, utilities, pest control, a one-time roof inspection. Each row has Amount, Per, Starts/Ends and a Category. These costs count toward the property's carrying cost and cash flow, and drain it on the timeline.

Below that, **Who pays what** lists every cost, including the mortgage, HOA, and taxes and insurance when they aren't escrowed:

- **＋ Pay from a budget sheet…** on a cost creates an allocation from that sheet to the property, tied to the cost.
- **Paid from:** choose the account the payment comes out of (Checking, a credit card…).
- **How much:** **The full cost** follows the cost if you change it later, including one-time costs in their month. **A set amount** pays part of it. **The rest of the cost** pays whatever the other payers leave.
- **Splitting a cost between accounts:** the picker lists every account (*Orlando · Checking*, *Orlando · Savings*…). Adding a second account to a cost asks how much it pays, and the first account switches to *the rest of the cost*, so the two always add up to the full cost.
- **Status:** each cost shows *covered*, *short $X* (also flagged), or *not assigned*.
- **Existing links:** allocations not yet tied to a cost show under *Not tied to a cost*, where you can choose what they pay for. You can also set **Pays for** in the link popover.

**Cash flow** adds up everything paying into the property (rent or payouts, plus budget payments) minus everything it costs. The bottom of *Who pays what* shows that sum and whether all costs are covered. If a property manager collects the rent, set **Who collects the rent → Someone else**. The rent then stays out of the cash flow, which reads $0 ✓ when budgets pay every cost. Wire the property's **Rent /mo** output to the manager node instead of Cash flow.

On the budget sheet, the payment is an ordinary allocation (*pays for Lawn care*), so it comes out of free cash and out of the chosen account on the timeline. Remove any matching budget line there so it isn't counted twice.

## Sessions

After you sign in, **Sessions** lists your graphs. Each one has its own nodes, links, dashboard, notes, history and receipt photos, and you both see the same list.

- **Open** a session, or **Copy** one to experiment without touching the original. The copy includes everything, receipt photos too.
- **Rename** or **Delete** a session. Delete removes it for both of you and can't be undone. You can't delete the session you're in or your only session.
- **＋ New session** starts an empty one and then offers *Blank graph*, *Load demo household* or *Import my Excel workbook*.
- **Switching:** the session name in the top bar (also *Workspace → Sessions…*) opens the list from inside the app.
- **Skipping the list:** tick *Open my last session straight away on this device* to skip the list at sign-in.

Your existing data is the first session, *Our household*. Sessions are stored as separate spaces (`/spaces/{id}`) under the same Firestore rule, with the list in `/spaces/_index`, so the rules don't need changing. Pan and zoom are remembered per session on each device.

## Custom node — build your own

**Add → Custom** gives a blank money node you shape yourself. **Property manager**, **Side income** and **Reimbursements** are the same node with lines already filled in, and everything in them can be changed.

- **Money in & out:** one row per line, each with In/Out, an amount, Per, and optional Starts/Ends months. A *one time* line happens in its Starts month.
- **Formulas:** an amount starting with `=` is a formula. It can use:
  - other lines by name (`=rent * 0.09`, `=(sales - supplies) * 0.25`; lines can be in any order);
  - values linked into *Use in formulas* (`a`, `b`, `c`… in link order, or by the source node's name);
  - `node("Lake cabin").cashflow`, `month`, and the dashboard helpers.
- **Actuals:** add statement rows (month, line, amount), or link a feed into *Actuals feed*. Feed rows match a line by line item, category or description. An actual replaces that month's estimate, and formulas built on it follow, so the fee tracks the rent actually collected.
- **Send money:** links from *Send money* can carry a set amount, or **whatever is left** each month (Share % splits it between several such links). The link label shows the current amount.
- **Holds now / Target:** a starting balance and an optional target and month, used by the timeline.

**Property manager:** link its *Send money* (whatever is left) to the property's **Funding**, so the payout covers the mortgage. Or link it to a budget sheet with *Into: Checking* if the mortgage drafts from there. A property paid by a Custom node uses that payout as its rent instead of its own Rent field, so nothing is counted twice.

## Timeline: money over time

Press **T** (or click **Timeline** at the bottom of the graph) to open a drawer that plays nodes forward month by month as **financial batteries**. It works for budget sheets, properties, businesses, goals, trips, and any node with a Funding socket.

- **What each lane holds:** a starting balance (checking + savings for a budget sheet, *saved so far* for a goal), what flows in (income, rent, allocations) and what drains it (budget, mortgage, HOA, the trip itself).
- **Candles:** one per month. The body runs from the opening balance to the closing balance; the wick reaches up by money in and down by money out. Hollow = charged, filled = drained.
- **Status:** ✓ healthy · ▼ draining or behind pace · ✕ short (below zero or below your *keep at least*, or a goal/trip that misses its date) · ○ nothing linked to pay for it. Goals show a target line and a ◆ where they reach it.
- **What it would take:** when a lane runs short it says how much extra per month keeps it whole. Open ⚙ → *Add support from…* to allocate that from a budget sheet's account.
- **Several links between the same two nodes:** a budget sheet can send more than one allocation to the same sheet, goal or property, each with its own amount, timing, paid-from account and **Into** account. Use **＋ Allocate to…** again (it says *another link*) or drag another wire between the same sockets. Parallel wires bow apart so each keeps its label.
- **Allocations over time:** any allocation can have a **Starts** and **Ends** month (⚙, the link popover, or the Allocations table). Choose *one time* to make it a single transfer in its start month. Transfers into a budget sheet also say which account they land in (**Into**); the link label reads *Checking → Joint checking*.
- **Which lanes show:** *Pinned & selected* shows pinned nodes plus whatever is selected on the graph; *Everything* shows all of them. Pin a node from ⚙, the lane's **Pin** button or right-click → *Add to timeline*; pins are shared between you. Pinned nodes get a small battery badge on the graph.
- **Per-lane window:** each lane can track its own months. Drag a lane's edges or set them in ⚙; double-click an edge to reset. ⚙ also sets the starting balance, *keep at least*, extra upkeep, and one-off events (repairs, bonuses, tax refunds).
- **Strip** view packs every lane into one row of coloured months, for "what's happy and what's starving" at a glance.

- **One account at a time:** for a budget sheet, ⚙ → *Show* can follow a single account (checking, savings, a credit card or a loan) instead of the whole sheet. Money is routed by:
  - **Deposits to** (income) and **Account** (budget lines) on the sheet. An expense is paid from that account, so a credit card adds to its debt. A saving line moves money from the main account into its account.
  - **Into** on each incoming transfer (link popover, ⚙, or *Coming in* in the inspector).
  - Anything that doesn't name an account uses the sheet's **Main account** (Checking by default).
  - Accounts with a **Rate** earn or charge interest. Debts are paid down by their **Pmt/mo**, and the lane shows a payoff date.

Past months use actual spending where you have it; future months use the plan.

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
| T, or Timeline at the bottom | Open or close the timeline drawer: money over time for budget sheets, properties, goals and trips. |
| ⇄ tool | Show only the links of the selected nodes |
| ∿ tool | Curved / straight / stepped links |
| Ctrl D / C / V, X, Ctrl Z | Duplicate / copy / paste, delete, undo |
| 1 / 2 / 3 / N | Graph / Dashboard / Receipts / side panel |

**On a phone or tablet:** drag empty space to pan, pinch to zoom, drag nodes and sockets with a finger (a touch snaps to the nearest socket), double-tap a node to open it, double-tap empty space or long-press for the add / context menu.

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

**After editing any file**, run `python3 tools/stamp.py` before committing. It stamps a version on every script and stylesheet in `index.html`, so browsers and phones load the new code right away instead of a cached copy.
