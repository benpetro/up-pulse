# Up Pulse (`up-dashboard`)

An Antigravity MCP App plugin for **Up Bank** that connects directly to your live Up MCP session (`https://mcp.up.com.au/mcp`) to visualize spending trends, track upcoming recurring bills, hunt for avoidable expense leaks, and isolate investment wealth building.

## Features

- **Pulse Overview**: Live cashflow KPIs, **Incoming Cashflow** breakdown (Wages & Salary, Interest Accrued across Savers, and Other Incoming), daily/weekly/monthly spend timeseries, parent & sub-category breakdowns, top merchants, weekday vs weekend split, transactional/saver liquidity summary, and a default **Exclude investments** toggle.
- **Bills Radar**: Automatic recurring bill & subscription detection across 12 months of Up Bank history (weekly, fortnightly, monthly, quarterly, annual — including bills paid directly out of Savers), 30-day upcoming due timeline, price-creep alerts, bill buffer coverage ratio, and custom bill reminders.
- **Leak Hunter + What-If Simulator**: Detects discretionary subscriptions, price creep, convenience/takeaway/coffee drains, spending spikes, overlapping services, and sub-$25 micro-spend totals — with an interactive read-only **What-If Savings Simulator**, collapsible 3-step guide, and persistent triage (`essential`, `avoidable`, `dismissed`) stored locally in `${PLUGIN_DATA}/state.json`.
- **Investments & Betashares Live Portfolios**: Dedicated wealth-focused tab tracking Up Bank capital deployed, investment rate (% of inflows), linked Investment Savers, cumulative capital growth chart, platform/destination breakdown, searchable contributions ledger, plus optional **Betashares Direct Live Portfolios & ASX Valuations** (parsed from Betashares Direct order/distribution emails into `${PLUGIN_DATA}/betashares.json`, reconciled against distribution unit checkpoints, and priced with live ASX Yahoo Finance quotes with offline fallback).
- **Savings & Home Loan**: Complete directory of all Up Savers (filterable by funded, 2Up Joint, Personal, Bill Buffers, Empty; searchable and sortable by balance, interest, goal %, or name), Home Loan offset coverage & net cash position spotlight, monthly Interest Accrued trend chart, and click-to-inspect account transaction history.
- **Transaction Drill-Down**: Click any chart bucket, category, merchant, bill, leak, or investment platform to inspect the underlying Up Bank transactions.

## Installation (Antigravity)

1. Connect the official **Up Bank MCP** (`https://mcp.up.com.au/mcp`) in Antigravity MCP settings and complete the OAuth + Up app OTP sign-in.
2. Clone and build this repository:

   ```bash
   git clone https://github.com/benpetro/up-pulse.git
   cd up-pulse
   npm install
   npm run build
   ```

3. Symlink the repo into your Antigravity plugins directory:

   ```bash
   ln -s "$(pwd)" ~/.gemini/config/plugins/up-dashboard
   ```

4. Reload or open **Up Pulse** from the Antigravity sidebar or side pane `+` menu.

## Authentication & Keeping Data Fresh

- **Up Bank (Automatic / Live)**: Reads the existing Antigravity Up Bank OAuth session from `~/.gemini/antigravity/mcp_oauth_tokens.json` (key `https://mcp.up.com.au/mcp`) with automatic refresh-token renewal (optional fallback: `UP_API_TOKEN`). New Up Bank transactions and live ASX ETF quotes (`*.AX`) update automatically whenever you open or refresh **Up Pulse**.
- **Betashares Direct (On-Demand / Scheduled Gmail Sync)**: Because Betashares Direct has no public retail API, new trade confirmations and distributions are synced from Gmail using the bundled `sync-betashares` skill or `npm run sync:betashares`:

  ```bash
  npm run sync:betashares           # Incremental sync (after lastEmailDate - 2 days)
  npm run sync:betashares -- --full # Full historical backfill
  npm run sync:betashares -- --dry-run
  npm run import:betashares-csv -- --file /path/to/export.csv --account-name "My Trust" --account-type trust
  ```

  Supported sync flags: `--full`, `--replace`, `--since YYYY-MM-DD`, `--account <email>`, `--data-dir <path>`, `--dry-run`. Pair with Antigravity `/schedule` or `/automation` for hands-free recurring syncs. Official CSV imports replace that account cleanly (including securities transfers) and set a watermark so subsequent Gmail syncs never re-add pre-CSV emails.

## Development & Testing

```bash
npm install
npm run typecheck
npm run build
npm test                 # Offline unit tests
UP_LIVE_TEST=1 npm test  # Include live Up Bank MCP integration smoke test
```
