import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  RESOURCE_MIME_TYPE,
  registerAppResource,
  registerAppTool,
} from '@modelcontextprotocol/ext-apps/server';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import type {
  AccountScope,
  BetasharesDistributionEvent,
  BetasharesOrderEvent,
  BetasharesPortfolioSummary,
  DashboardSnapshot,
  DashboardTab,
  DateRangePreset,
  LaunchPayload,
} from '../shared/types.js';
import { buildDashboardSnapshot, queryTransactionsDrilldown } from './analytics.js';
import { AsxQuoteClient } from './asxQuotes.js';
import { parseBetasharesEmail } from './betasharesParser.js';
import { buildBetasharesPortfolioSummary } from './betasharesPortfolio.js';
import { BetasharesStore } from './betasharesStore.js';
import { ensureDataDir } from './dataDir.js';
import { TriageStore } from './triageStore.js';
import { UpMcpClient } from './upClient.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const APP_URI = 'ui://up-dashboard/app.html';

const RESOURCE_UI_META = {
  ui: {
    prefersBorder: false,
  },
};

const RANGE_SCHEMA = z.enum(['30d', '3m', '6m', '12m']);
const TAB_SCHEMA = z.enum(['overview', 'bills', 'leaks', 'investments', 'savings']);
const INFLOW_KIND_SCHEMA = z.enum(['wages', 'interest', 'other']);
const CADENCE_SCHEMA = z.enum(['weekly', 'fortnightly', 'monthly', 'quarterly', 'annual']);
const TRIAGE_STATUS_SCHEMA = z.enum(['default', 'essential', 'avoidable', 'cancelled', 'snoozed']);

function fmtAud(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const dollars = Math.abs(cents) / 100;
  return `${sign}$${dollars.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatSnapshotSummary(snapshot: DashboardSnapshot): string {
  const { meta, kpis, balances, bills, leaks, categories, investments, income, savings } = snapshot;
  const scopeLabel =
    meta.accountScope === 'all'
      ? 'All Up Accounts'
      : meta.accountScope === 'joint'
        ? '2Up Joint'
        : meta.accountScope === 'personal'
          ? 'Personal Spending'
          : meta.accountScope;

  const invNote = meta.excludeInvestments ? ' (excl. investments)' : ' (incl. investments)';
  const compSuffix =
    kpis.momChangePct !== null
      ? `, ${kpis.momChangePct >= 0 ? '+' : ''}${kpis.momChangePct}% ${kpis.momComparisonLabel || 'vs prior period'}`
      : '';

  const lines: string[] = [
    `Up Pulse (${scopeLabel}, last ${meta.range}: ${meta.rangeStart} to ${meta.rangeEnd}${invNote})`,
    `- Spend: ${fmtAud(kpis.totalSpendCents)} across ${kpis.spendTransactionCount} txns (${fmtAud(kpis.avgDailyBurnCents)}/day${compSuffix})`,
    `- Incoming: ${fmtAud(income.totalIncomingCents)} (Wages ${fmtAud(income.wagesCents)} · Interest ${fmtAud(income.interestCents)} · Other ${fmtAud(income.otherIncomingCents)}) | Net ${fmtAud(kpis.netCashflowCents)}`,
    `- Savings & Balances: ${fmtAud(balances.transactionalTotalCents)} transactional + ${fmtAud(savings.totalSaversCents)} across ${savings.totalSaverCount} savers${savings.homeLoans.length > 0 ? ` | Home Loan ${fmtAud(savings.homeLoanTotalCents)} (Net Cash ${fmtAud(savings.netCashPositionCents)})` : ''}`,
    `- Upcoming Bills (30d): ${fmtAud(bills.summary.due30dCents)} across ${bills.summary.activeCount} recurring bills (${fmtAud(bills.summary.monthlyCommittedCents)}/mo committed${bills.summary.priceCreepCount > 0 ? `, ${bills.summary.priceCreepCount} price creep alert(s)` : ''})`,
    `- Avoidable Spend Opportunity: ~${fmtAud(leaks.summary.avoidableMonthlyCents)}/mo (${fmtAud(leaks.summary.avoidableAnnualCents)}/yr, Leak Score ${leaks.summary.leakScore}/100, ${leaks.summary.totalCandidateCount} candidates)`,
  ];

  if (investments.totalInvestedCents > 0 || investments.totalInvestmentSaverBalanceCents > 0) {
    lines.push(
      `- Investments Deployed: ${fmtAud(investments.totalInvestedCents)} (${investments.contributionCount} contributions, net ${fmtAud(investments.netDeployedCents)}, ${fmtAud(investments.monthlyPaceCents)}/mo pace; Investment Savers: ${fmtAud(investments.totalInvestmentSaverBalanceCents)})`,
    );
  }

  if (investments.betashares) {
    const bs = investments.betashares;
    const gainPctStr =
      bs.totals.unrealisedGainPct !== null
        ? ` (${bs.totals.unrealisedGainPct >= 0 ? '+' : ''}${bs.totals.unrealisedGainPct}%)`
        : '';
    lines.push(
      `- Betashares Live Portfolios (${bs.portfolios.length}): Market Value ${fmtAud(bs.totals.marketValueCents)} | Cost Basis ${fmtAud(bs.totals.costBasisCents)} | Unrealised ${fmtAud(bs.totals.unrealisedGainCents)}${gainPctStr} | Distributions ${fmtAud(bs.totals.distributionsCents)}`,
    );
  }

  const topCats = categories.slice(0, 4);
  if (topCats.length > 0) {
    lines.push(
      `- Top Categories: ${topCats.map((c) => `${c.name} ${fmtAud(c.spendCents)} (${c.sharePct}%)`).join(', ')}`,
    );
  }

  return lines.join('\n');
}

async function readAppHtml(): Promise<string> {
  const overridePath = process.env.UP_DASHBOARD_APP_HTML?.trim();
  const targetPath = overridePath || path.resolve(__dirname, '../ui/index.html');
  return fs.readFile(targetPath, 'utf8');
}

export function createUpDashboardServer(options?: {
  dataDirOverride?: string;
  upClient?: UpMcpClient;
  asxQuoteClient?: AsxQuoteClient;
}): {
  server: McpServer;
  dataDir: string;
  upClient: UpMcpClient;
  triageStore: TriageStore;
  betasharesStore: BetasharesStore;
  asxQuoteClient: AsxQuoteClient;
} {
  const { dataDir, triageStatePath, betasharesStatePath } = ensureDataDir(options?.dataDirOverride);
  const upClient = options?.upClient ?? new UpMcpClient();
  const triageStore = new TriageStore(triageStatePath);
  const betasharesStore = new BetasharesStore(betasharesStatePath);
  const asxQuoteClient = options?.asxQuoteClient ?? new AsxQuoteClient();

  async function loadBetasharesSummary(forceRefresh = false): Promise<BetasharesPortfolioSummary | null> {
    const storeData = await betasharesStore.load();
    if (storeData.orders.length === 0 && storeData.distributions.length === 0) {
      return null;
    }
    const tickers = Array.from(
      new Set([
        ...storeData.orders.map((o) => o.ticker),
        ...storeData.distributions.map((d) => d.ticker),
      ]),
    );
    const quotes = await asxQuoteClient.fetchQuotes(tickers, forceRefresh);
    return buildBetasharesPortfolioSummary({
      storeData,
      quotes,
      quotesFetchedAt: new Date().toISOString(),
    });
  }

  const server = new McpServer(
    {
      name: 'up-dashboard',
      version: '1.0.0',
    },
    {
      capabilities: {
        tools: {},
        resources: {},
      },
    },
  );

  registerAppResource(
    server,
    'Up Pulse Dashboard',
    APP_URI,
    {
      description:
        'Interactive Up Bank dashboard for spending trends, upcoming recurring bills radar, and avoidable expense leak hunter.',
      mimeType: RESOURCE_MIME_TYPE,
      _meta: RESOURCE_UI_META,
    },
    async () => {
      const html = await readAppHtml();
      return {
        contents: [
          {
            uri: APP_URI,
            mimeType: RESOURCE_MIME_TYPE,
            text: html,
            _meta: RESOURCE_UI_META,
          },
        ],
      };
    },
  );

  registerAppTool(
    server,
    'open_up_dashboard',
    {
      title: 'Up Pulse',
      description:
        'Open the interactive Up Pulse financial dashboard showing live Up Bank spending trends, upcoming recurring bills radar, and avoidable expense leak detection with What-If savings simulation.',
      inputSchema: {
        accountScope: z
          .string()
          .optional()
          .describe("Account scope: 'all' (default), 'joint', 'personal', or a specific Up account UUID."),
        range: RANGE_SCHEMA.optional().describe("Date window: '30d' (default), '3m', '6m', or '12m'."),
        initialTab: TAB_SCHEMA.optional().describe(
          "Initial dashboard view: 'overview' (default), 'bills', 'leaks', 'investments', or 'savings'.",
        ),
        excludeInvestments: z
          .boolean()
          .optional()
          .describe('Exclude Investments category from living-spend metrics (default true).'),
      },
      _meta: {
        ui: {
          resourceUri: APP_URI,
        },
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'aux_pane', title: 'Up Pulse' },
            { type: 'global', title: 'Up Pulse' },
          ],
        },
      },
    },
    async (args) => {
      const accountScope: AccountScope = args?.accountScope?.trim() || 'all';
      const range: DateRangePreset = args?.range ?? '30d';
      const initialTab: DashboardTab = args?.initialTab ?? 'overview';
      const excludeInvestments = args?.excludeInvestments ?? true;

      try {
        const [{ dataset, cacheHit }, triageState, betashares] = await Promise.all([
          upClient.getDataset(false),
          triageStore.load(),
          loadBetasharesSummary(false),
        ]);
        const snapshot = buildDashboardSnapshot({
          dataset,
          cacheHit,
          accountScope,
          range,
          excludeInvestments,
          triageState,
          betashares,
        });

        const launchPayload: LaunchPayload = {
          initialAccountScope: accountScope,
          initialRange: range,
          initialTab,
          initialExcludeInvestments: excludeInvestments,
          fetchedAt: snapshot.meta.fetchedAt,
          currency: snapshot.meta.currency,
          headline: {
            totalSpendCents: snapshot.kpis.totalSpendCents,
            upcomingBills30dCents: snapshot.bills.summary.due30dCents,
            avoidableAnnualCents: snapshot.leaks.summary.avoidableAnnualCents,
            transactionalBalanceCents: snapshot.balances.transactionalTotalCents,
            saverBalanceCents: snapshot.balances.saverTotalCents,
            totalInvestedCents: snapshot.investments.totalInvestedCents,
          },
        };

        return {
          content: [{ type: 'text', text: formatSnapshotSummary(snapshot) }],
          structuredContent: launchPayload as unknown as Record<string, unknown>,
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to load Up Bank data.';
        const launchPayload: LaunchPayload = {
          initialAccountScope: accountScope,
          initialRange: range,
          initialTab,
          initialExcludeInvestments: excludeInvestments,
          fetchedAt: new Date().toISOString(),
          currency: 'AUD',
          error: message,
        };
        return {
          content: [{ type: 'text', text: `Opened Up Pulse, but live Up Bank fetch failed: ${message}` }],
          structuredContent: launchPayload as unknown as Record<string, unknown>,
        };
      }
    },
  );

  registerAppTool(
    server,
    'get_dashboard_snapshot',
    {
      title: 'Get Up Pulse Snapshot',
      description:
        'App-only tool returning the complete live Up Bank analytics snapshot: KPIs, timeseries, categories, merchants, upcoming bills, avoidable spend leaks, investments, balances, and user triage state.',
      inputSchema: {
        accountScope: z.string().optional(),
        range: RANGE_SCHEMA.optional(),
        excludeInvestments: z.boolean().optional(),
        forceRefresh: z.boolean().optional(),
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    async (args) => {
      const accountScope: AccountScope = args?.accountScope?.trim() || 'all';
      const range: DateRangePreset = args?.range ?? '30d';
      const excludeInvestments = args?.excludeInvestments ?? true;
      const forceRefresh = args?.forceRefresh === true;

      try {
        const [{ dataset, cacheHit }, triageState, betashares] = await Promise.all([
          upClient.getDataset(forceRefresh),
          triageStore.load(),
          loadBetasharesSummary(forceRefresh),
        ]);
        const snapshot = buildDashboardSnapshot({
          dataset,
          cacheHit,
          accountScope,
          range,
          excludeInvestments,
          triageState,
          betashares,
        });

        return {
          content: [{ type: 'text', text: formatSnapshotSummary(snapshot) }],
          structuredContent: snapshot as unknown as Record<string, unknown>,
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to load Up Bank snapshot.';
        return {
          isError: true,
          content: [{ type: 'text', text: message }],
          structuredContent: { error: message },
        };
      }
    },
  );

  registerAppTool(
    server,
    'get_transactions_drilldown',
    {
      title: 'Get Transactions Drilldown',
      description:
        'App-only tool returning real Up Bank transactions filtered by account scope, date range, category, parent category, merchant, month, investment filter, or search query.',
      inputSchema: {
        accountScope: z.string().optional(),
        accountId: z.string().optional(),
        range: RANGE_SCHEMA.optional(),
        categoryId: z.string().optional(),
        parentCategoryId: z.string().optional(),
        merchantName: z.string().optional(),
        month: z.string().optional(),
        search: z.string().optional(),
        onlySpending: z.boolean().optional(),
        onlyInflows: z.boolean().optional(),
        inflowKind: INFLOW_KIND_SCHEMA.optional(),
        excludeInvestments: z.boolean().optional(),
        onlyInvestments: z.boolean().optional(),
        limit: z.number().int().min(1).max(500).optional(),
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    async (args) => {
      try {
        const { dataset } = await upClient.getDataset(false);
        const result = queryTransactionsDrilldown({
          dataset,
          input: args ?? {},
        });
        return {
          content: [
            {
              type: 'text',
              text: `${result.totalMatching} transactions (${result.filterSummary}): spend ${fmtAud(result.totalSpendCents)}, inflow ${fmtAud(result.totalInflowCents)}.`,
            },
          ],
          structuredContent: result as unknown as Record<string, unknown>,
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to query transactions.';
        return {
          isError: true,
          content: [{ type: 'text', text: message }],
          structuredContent: { error: message },
        };
      }
    },
  );

  registerAppTool(
    server,
    'save_triage_state',
    {
      title: 'Save Triage State',
      description:
        'App-only tool to persist user bill/leak triage classifications (essential, avoidable, cancelled, snoozed) and custom bill reminders to local plugin storage.',
      inputSchema: {
        itemId: z.string().optional(),
        status: TRIAGE_STATUS_SCHEMA.optional(),
        note: z.string().max(400).optional(),
        upsertCustomBill: z
          .object({
            id: z.string().min(1),
            displayName: z.string().min(1).max(120),
            amountCents: z.number().int().positive(),
            cadence: CADENCE_SCHEMA,
            nextDueAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
            categoryName: z.string().max(80).optional(),
            note: z.string().max(400).optional(),
          })
          .optional(),
        deleteCustomBillId: z.string().optional(),
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    async (args) => {
      try {
        const nextState = await triageStore.applyMutation(args ?? {});
        return {
          content: [
            {
              type: 'text',
              text: `Saved triage state (${Object.keys(nextState.overrides).length} overrides, ${nextState.customBills.length} custom bills).`,
            },
          ],
          structuredContent: nextState as unknown as Record<string, unknown>,
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to save triage state.';
        return {
          isError: true,
          content: [{ type: 'text', text: message }],
          structuredContent: { error: message },
        };
      }
    },
  );

  registerAppTool(
    server,
    'get_up_spending_insights',
    {
      title: 'Get Up Spending Insights',
      description:
        'Summarize live Up Bank spending trends, upcoming recurring bills, and avoidable expense leaks as structured text without opening the UI.',
      inputSchema: {
        accountScope: z.string().optional().describe("Account scope: 'all', 'joint', 'personal', or account UUID."),
        range: RANGE_SCHEMA.optional().describe("Date window: '30d', '3m', '6m', or '12m'."),
        excludeInvestments: z
          .boolean()
          .optional()
          .describe('Exclude Investments category from living-spend metrics (default true).'),
      },
      _meta: {
        ui: {
          visibility: ['model'],
        },
      },
    },
    async (args) => {
      try {
        const accountScope: AccountScope = args?.accountScope?.trim() || 'all';
        const range: DateRangePreset = args?.range ?? '30d';
        const excludeInvestments = args?.excludeInvestments ?? true;
        const [{ dataset, cacheHit }, triageState, betashares] = await Promise.all([
          upClient.getDataset(false),
          triageStore.load(),
          loadBetasharesSummary(false),
        ]);
        const snapshot = buildDashboardSnapshot({
          dataset,
          cacheHit,
          accountScope,
          range,
          excludeInvestments,
          triageState,
          betashares,
        });

        const topBills = snapshot.bills.items
          .filter((b) => b.triageStatus !== 'cancelled' && b.daysUntilDue <= 30)
          .slice(0, 6);
        const topLeaks = snapshot.leaks.candidates
          .filter((l) => l.triageStatus !== 'essential' && l.triageStatus !== 'cancelled')
          .slice(0, 6);

        const sections = [formatSnapshotSummary(snapshot)];
        if (topBills.length > 0) {
          sections.push(
            '\nNext 30d Recurring Bills:\n' +
              topBills
                .map(
                  (b) =>
                    `- ${b.nextDueAt} (${b.daysUntilDue}d): ${b.displayName} ${fmtAud(b.expectedAmountCents)} (${b.cadence}${b.priceTrend === 'up' ? `, UP +${b.priceChangePct}%` : ''})`,
                )
                .join('\n'),
          );
        }
        if (topLeaks.length > 0) {
          sections.push(
            '\nTop Avoidable Expense Candidates:\n' +
              topLeaks
                .map(
                  (l) =>
                    `- [${l.kind}] ${l.title}: ${fmtAud(l.monthlyCostCents)}/mo (${fmtAud(l.annualCostCents)}/yr) — ${l.reason}`,
                )
                .join('\n'),
          );
        }

        return {
          content: [{ type: 'text', text: sections.join('\n') }],
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to compute Up Bank insights.';
        return {
          isError: true,
          content: [{ type: 'text', text: message }],
        };
      }
    },
  );

  const ACCOUNT_TYPE_SCHEMA = z.enum(['trust', 'kids', 'personal']);
  const ORDER_SIDE_SCHEMA = z.enum(['buy', 'sell']);
  const ORDER_KIND_SCHEMA = z.enum(['recurring', 'drp', 'market', 'limit', 'transfer']);

  registerAppTool(
    server,
    'import_betashares_events',
    {
      title: 'Import Betashares Events',
      description:
        'Parse and persist Betashares Direct filled order and distribution notification emails (or pre-parsed events) into local plugin storage with deduplication.',
      inputSchema: {
        rawEmails: z
          .array(
            z.object({
              messageId: z.string().optional(),
              from: z.string().optional(),
              subject: z.string().optional(),
              date: z.string().optional(),
              bodyText: z.string(),
            }),
          )
          .optional()
          .describe('Plain-text Betashares Direct notification emails to parse and import.'),
        orders: z
          .array(
            z.object({
              id: z.string().min(1),
              messageId: z.string().optional(),
              accountKey: z.string().min(1),
              accountName: z.string().min(1),
              accountType: ACCOUNT_TYPE_SCHEMA,
              side: ORDER_SIDE_SCHEMA,
              orderKind: ORDER_KIND_SCHEMA,
              ticker: z.string().min(1),
              etfName: z.string().min(1),
              filledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
              averagePriceAud: z.number().positive(),
              quantity: z.number().positive(),
              totalCents: z.number().int().positive(),
            }),
          )
          .optional()
          .describe('Optional pre-parsed Betashares order events.'),
        distributions: z
          .array(
            z.object({
              id: z.string().min(1),
              messageId: z.string().optional(),
              accountKey: z.string().min(1),
              accountName: z.string().min(1),
              accountType: ACCOUNT_TYPE_SCHEMA,
              ticker: z.string().min(1),
              etfName: z.string().optional(),
              paidDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
              distributionPerUnitAud: z.number().nonnegative(),
              unitsHeld: z.number().positive(),
              amountCents: z.number().int().positive(),
              reinvested: z.boolean(),
            }),
          )
          .optional()
          .describe('Optional pre-parsed Betashares distribution events.'),
        replaceAll: z
          .boolean()
          .optional()
          .describe('If true, replaces existing Betashares store contents instead of merging.'),
      },
      _meta: {
        ui: {
          visibility: ['model', 'app'],
        },
      },
    },
    async (args) => {
      try {
        const parsedOrders: BetasharesOrderEvent[] = [...(args?.orders ?? [])];
        const parsedDistributions: BetasharesDistributionEvent[] = [...(args?.distributions ?? [])];
        let unparsedCount = 0;

        for (const email of args?.rawEmails ?? []) {
          const parsed = parseBetasharesEmail(email);
          if (parsed.kind === 'unknown') {
            unparsedCount += 1;
          } else {
            parsedOrders.push(...parsed.orders);
            parsedDistributions.push(...parsed.distributions);
          }
        }

        const result = await betasharesStore.mergeEvents({
          orders: parsedOrders,
          distributions: parsedDistributions,
          replaceAll: args?.replaceAll === true,
          unparsedCount,
        });

        upClient.invalidateCache();

        return {
          content: [
            {
              type: 'text',
              text: `Imported Betashares events: +${result.addedOrders} orders, +${result.addedDistributions} distributions (${result.skippedDuplicates} duplicates skipped, ${result.unparsedCount} unparsed). Totals: ${result.totalOrders} orders, ${result.totalDistributions} distributions across ${result.portfolios.length} portfolio(s).`,
            },
          ],
          structuredContent: result as unknown as Record<string, unknown>,
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to import Betashares events.';
        return {
          isError: true,
          content: [{ type: 'text', text: message }],
          structuredContent: { error: message },
        };
      }
    },
  );

  registerAppTool(
    server,
    'get_betashares_sync_status',
    {
      title: 'Get Betashares Sync Status',
      description:
        'Return the current local Betashares sync metadata (lastSyncedAt, lastEmailDate, order/distribution counts, and portfolio summaries) for incremental email syncing.',
      inputSchema: {},
      _meta: {
        ui: {
          visibility: ['model', 'app'],
        },
      },
    },
    async () => {
      try {
        const status = await betasharesStore.getSyncStatus();
        const summary =
          status.orderCount === 0 && status.distributionCount === 0
            ? 'No Betashares events synced yet. Run a Gmail search for orders@notification.betashares.com.au and updates@account.betashares.com.au, then pass rawEmails to import_betashares_events.'
            : `Betashares sync status: ${status.orderCount} orders, ${status.distributionCount} distributions across ${status.portfolios.length} portfolio(s). Last email date: ${status.lastEmailDate ?? 'none'}. Last synced: ${status.lastSyncedAt ?? 'never'}.`;
        return {
          content: [{ type: 'text', text: summary }],
          structuredContent: status as unknown as Record<string, unknown>,
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to read Betashares sync status.';
        return {
          isError: true,
          content: [{ type: 'text', text: message }],
          structuredContent: { error: message },
        };
      }
    },
  );

  return { server, dataDir, upClient, triageStore, betasharesStore, asxQuoteClient };
}

async function main(): Promise<void> {
  const { server, dataDir } = createUpDashboardServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`[up-dashboard] Up Pulse MCP server running (dataDir=${dataDir})`);
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectRun) {
  main().catch((err) => {
    console.error('[up-dashboard] Fatal server error:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
