---
name: sync-betashares
description: >-
  Backfill or incrementally sync Betashares Direct order fills and
  distributions from Gmail into Up Pulse. Use when asked to sync Betashares,
  backfill investment history, refresh holdings after new trades or dividends,
  handle the Up Pulse Sync Gmail button, or run scheduled portfolio syncs.
---

# Sync Betashares (`sync-betashares`)

Syncs Betashares Direct trade confirmations and distribution emails from Gmail into Up Pulse's local `${PLUGIN_DATA}/betashares.json` store.

## Steps

1. Confirm the `gmail` CLI is available (`gmail --version`). If missing, run the `gmail` skill setup script first.
2. Run the sync script from the plugin root (`~/.gemini/config/plugins/up-dashboard`):
   - **Incremental sync (default)** — fetches emails from `lastEmailDate - 2 days` with automatic deduplication:
     ```bash
     node --import tsx ~/.gemini/config/plugins/up-dashboard/scripts/sync-betashares.ts
     ```
   - **Full backfill** — pass `--full` on first setup or when rebuilding history (add `--replace` only to overwrite existing store data):
     ```bash
     node --import tsx ~/.gemini/config/plugins/up-dashboard/scripts/sync-betashares.ts --full
     ```
   - **Specific Gmail account**: add `--account <email>`.
3. Call `import_betashares_events` with `{ "orders": [], "distributions": [] }` (or `get_betashares_sync_status`) so the live MCP server reloads and invalidates any cached snapshot.
4. Report added orders, added distributions, portfolio totals, and any `failedFetchCount > 0`. If the user wants to inspect the updated portfolios, call `open_up_dashboard` with `initialTab: 'investments'`.

## Automation

Incremental syncs typically finish in ~2 seconds and deduplicate by `Order ID`, message ID, and per-account CSV watermarks, making them safe to pair with `/schedule` or `/automation` for hands-free daily or weekly portfolio updates.

## Authoritative CSV Import (Transfers / Historical Fixes)

If you transferred holdings between Betashares accounts or want exact historical cost basis from official Betashares Direct CSV exports, run:

```bash
node --import tsx ~/.gemini/config/plugins/up-dashboard/scripts/import-betashares-csv.ts \
  --file /path/to/betashares-transactions.csv \
  --account-name "<Account Name>" \
  --account-type <trust|kids|personal>
```

Each CSV import replaces that account's events cleanly and sets an account watermark so future Gmail syncs only append newer post-CSV emails.
