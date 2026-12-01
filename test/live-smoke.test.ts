import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type {
  DashboardSnapshot,
  LaunchPayload,
  TransactionsDrilldownResult,
  TriageState,
} from '../src/shared/types.js';
import { APP_URI, createUpDashboardServer } from '../src/server/index.js';
import { UpMcpClient } from '../src/server/upClient.js';

describe('Up Pulse Live Integration & MCP Protocol Smoke Test', { skip: process.env.UP_LIVE_TEST !== '1' }, () => {
  it('registers required tools/entrypoints/resource and returns real live Up Bank analytics', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'up-dashboard-smoke-'));
    // Keep history compact (120 days, up to 6 pages/acc) for a fast smoke test while still exercising real pagination
    const liveUpClient = new UpMcpClient({ historyDays: 120, maxPagesPerAccount: 6 });
    const { server } = createUpDashboardServer({
      dataDirOverride: tmpDir,
      upClient: liveUpClient,
    });

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'up-dashboard-test-client', version: '1.0.0' }, {});
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      // 1. Check tool metadata & Antigravity entrypoints
      const toolsList = await client.listTools();
      const byName = new Map(toolsList.tools.map((t) => [t.name, t]));
      assert.ok(byName.has('open_up_dashboard'), 'open_up_dashboard registered');
      assert.ok(byName.has('get_dashboard_snapshot'), 'get_dashboard_snapshot registered');
      assert.ok(byName.has('get_transactions_drilldown'), 'get_transactions_drilldown registered');
      assert.ok(byName.has('save_triage_state'), 'save_triage_state registered');

      const openMeta = byName.get('open_up_dashboard')?._meta as Record<string, unknown>;
      assert.equal((openMeta?.ui as Record<string, unknown>)?.resourceUri, APP_URI);
      const agyUi = openMeta?.['com.google.antigravity/ui'] as {
        entrypoints?: Array<{ type: string; title: string }>;
      };
      const entryTypes = (agyUi?.entrypoints ?? []).map((e) => e.type);
      assert.ok(entryTypes.includes('aux_pane'), 'declares aux_pane entrypoint');
      assert.ok(entryTypes.includes('global'), 'declares global entrypoint');

      // 2. Check UI resource registration
      const resources = await client.listResources();
      const appRes = resources.resources.find((r) => r.uri === APP_URI);
      assert.ok(appRes, 'ui://up-dashboard/app.html registered');
      assert.equal(appRes.mimeType, 'text/html;profile=mcp-app');

      // 3. Call open_up_dashboard with empty args {} (entrypoint contract)
      const launchRes = await client.callTool({ name: 'open_up_dashboard', arguments: {} });
      const launchBytes = Buffer.byteLength(JSON.stringify(launchRes), 'utf8');
      assert.ok(launchBytes < 100_000, `open_up_dashboard payload must stay well under 1 MiB (got ${launchBytes} bytes)`);
      const launch = launchRes.structuredContent as unknown as LaunchPayload;
      assert.equal(launch.error, undefined, `Live Up Bank fetch succeeded (error=${launch.error})`);
      assert.equal(launch.initialAccountScope, 'all');
      assert.equal(launch.initialRange, '30d');
      assert.ok(launch.headline, 'headline metrics populated');

      // 4. Call get_dashboard_snapshot (should hit warm cache)
      const snapRes = await client.callTool({
        name: 'get_dashboard_snapshot',
        arguments: { accountScope: 'all', range: '30d' },
      });
      const snap = snapRes.structuredContent as unknown as DashboardSnapshot;
      assert.equal(snap.meta.cacheHit, true, 'warm cache hit after open_up_dashboard');
      assert.equal(snap.meta.excludeInvestments, true, 'excludeInvestments defaults to true');
      assert.ok(snap.accounts.length >= 2, 'contains real transactional accounts');
      assert.ok(snap.meta.transactionCountAnalyzed > 0, 'analyzed real transactions');
      assert.ok(snap.timeseries.length === 30, '30 daily buckets for 30d range');
      assert.ok(snap.kpis.totalSpendCents > 0, 'real spend > 0');
      assert.ok(snap.investments, 'investments section present');
      assert.ok(snap.income, 'income summary present');
      assert.equal(
        snap.income.wagesCents + snap.income.interestCents + snap.income.otherIncomingCents,
        snap.income.totalIncomingCents,
        'income breakdown sums exactly to totalIncomingCents',
      );
      assert.ok(snap.savings, 'savings section present');
      assert.ok(snap.savings.savers.length > 0, 'all Savers populated');

      // Verify 12m delta is sane (never +14116% partial-history artifact)
      const snap12mRes = await client.callTool({
        name: 'get_dashboard_snapshot',
        arguments: { accountScope: 'all', range: '12m', excludeInvestments: true },
      });
      const snap12m = snap12mRes.structuredContent as unknown as DashboardSnapshot;
      assert.equal(snap12m.kpis.momComparisonLabel, '2nd half vs 1st half');
      if (snap12m.kpis.momChangePct !== null) {
        assert.ok(
          Math.abs(snap12m.kpis.momChangePct) < 500,
          `12m momChangePct must be reasonable (got ${snap12m.kpis.momChangePct}%)`,
        );
      }

      // 5. Call get_transactions_drilldown (spending + onlyInvestments)
      const drillRes = await client.callTool({
        name: 'get_transactions_drilldown',
        arguments: { accountScope: 'all', range: '30d', limit: 10 },
      });
      const drill = drillRes.structuredContent as unknown as TransactionsDrilldownResult;
      assert.ok(drill.transactions.length > 0, 'returns real transactions');
      assert.ok(drill.transactions.length <= 10, 'respects limit');

      const invDrillRes = await client.callTool({
        name: 'get_transactions_drilldown',
        arguments: { accountScope: 'all', range: '12m', onlyInvestments: true, limit: 200 },
      });
      const invDrill = invDrillRes.structuredContent as unknown as TransactionsDrilldownResult;
      assert.ok(invDrill.transactions.every((t) => t.categoryId === 'investments'));

      // Verify investment contributions & Saver accountName resolution generically
      for (const contrib of snap.investments.recentContributions) {
        assert.ok(contrib.amountCents > 0, 'contribution amountCents > 0');
        assert.match(contrib.date, /^\d{4}-\d{2}-\d{2}$/, 'valid YYYY-MM-DD date');
        assert.notEqual(contrib.accountName, 'Up Account', 'accountName resolved accurately');
      }
      assert.ok(
        invDrill.transactions.every((t) => t.categoryId === 'investments' && t.accountName !== 'Up Account'),
        'onlyInvestments drilldown resolves account names cleanly',
      );

      // 6. Call save_triage_state and verify persistence
      const triageRes = await client.callTool({
        name: 'save_triage_state',
        arguments: { itemId: 'bill:test-item', status: 'essential', note: 'smoke check' },
      });
      const triage = triageRes.structuredContent as unknown as TriageState;
      assert.equal(triage.overrides['bill:test-item']?.status, 'essential');
    } finally {
      await client.close();
      await server.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
