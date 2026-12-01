---
name: up-dashboard
description: >-
  Open the interactive Up Pulse MCP App to visualize live Up Bank spending
  trends, upcoming recurring bills radar, and avoidable expense leaks with
  What-If savings simulation.
---

# Up Pulse (Up Bank Dashboard)

Use the `up-dashboard` MCP tool `open_up_dashboard` whenever the user asks to:
- Open or view their Up Bank spending dashboard, cashflow, or category breakdown
- Inspect upcoming recurring bills, subscription schedules, or bill coverage against transactional/saver balances
- Hunt for avoidable expenses, subscription price creep, convenience spend drains, or run What-If savings scenarios

## Usage

Call `open_up_dashboard` with optional parameters:
- `accountScope`: `'all'` (default), `'joint'` (2Up Spending), `'personal'` (Individual Spending), or an account UUID
- `range`: `'30d'` (default), `'3m'`, `'6m'`, or `'12m'`
- `initialTab`: `'overview'` (default), `'bills'`, `'leaks'`, or `'investments'`
- `excludeInvestments`: `true` (default) to keep investments separate from living spend, or `false` to include them

The tool opens the interactive **Up Pulse** MCP App in the side pane (`aux_pane`) or left sidebar (`global`) and returns a concise live financial summary. For text-only Q&A without opening the dashboard, you may also call `get_up_spending_insights`.

## Syncing Betashares Direct Portfolios (Incremental Gmail Sync)

When the user asks to sync their Betashares Direct holdings, orders, or distributions (or clicks **Sync Gmail** in the Investments tab):

1. Call `get_betashares_sync_status` first to check `lastEmailDate`, `orderCount`, and `distributionCount`.
2. Search the user's Gmail for Betashares Direct notifications:
   - Base query: `(from:orders@notification.betashares.com.au OR from:updates@account.betashares.com.au)`
   - If `lastEmailDate` is present (e.g. `YYYY-MM-DD`), narrow incrementally with `after:<YYYY/MM/DD>` (subtracting 2 days as a safety buffer — deduplication is automatic).
3. Read the plain-text bodies of matching messages and pass them in batches to `import_betashares_events` using `rawEmails: [{ messageId, from, subject, date, bodyText }]`.
4. After importing, call `open_up_dashboard` with `initialTab: 'investments'` (or summarize the updated holdings and live ASX valuations).

