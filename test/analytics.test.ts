import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  buildDashboardSnapshot,
  normalizeMerchant,
  queryTransactionsDrilldown,
} from '../src/server/analytics.js';
import { TriageStore, emptyTriageState } from '../src/server/triageStore.js';
import {
  UP_MCP_URL,
  UpMcpClient,
  type RawUpAccount,
  type RawUpCategory,
  type RawUpSaver,
  type RawUpTransaction,
  type UpRawDataset,
} from '../src/server/upClient.js';

function makeTx(opts: {
  id: string;
  date: string;
  description: string;
  cents: number;
  accountId?: string;
  categoryId?: string | null;
  parentCategoryId?: string | null;
  transactionType?: string | null;
  transferAccountId?: string | null;
}): RawUpTransaction {
  return {
    id: opts.id,
    type: 'transactions',
    attributes: {
      status: 'SETTLED',
      rawText: opts.description,
      description: opts.description,
      message: null,
      isCategorizable: !opts.transferAccountId,
      amount: {
        currencyCode: 'AUD',
        value: (opts.cents / 100).toFixed(2),
        valueInBaseUnits: opts.cents,
      },
      settledAt: `${opts.date}T10:00:00+10:00`,
      createdAt: `${opts.date}T10:00:00+10:00`,
      transactionType: opts.transactionType ?? 'Purchase',
      deepLinkURL: null,
    },
    relationships: {
      account: { data: { type: 'accounts', id: opts.accountId ?? 'acc-personal' } },
      transferAccount: opts.transferAccountId
        ? { data: { type: 'accounts', id: opts.transferAccountId } }
        : { data: null },
      category: opts.categoryId ? { data: { type: 'categories', id: opts.categoryId } } : { data: null },
      parentCategory: opts.parentCategoryId
        ? { data: { type: 'categories', id: opts.parentCategoryId } }
        : { data: null },
      tags: { data: [] },
    },
  };
}

function makeFixtureDataset(): UpRawDataset {
  const accounts: RawUpAccount[] = [
    {
      id: 'acc-personal',
      type: 'accounts',
      attributes: {
        displayName: 'Spending',
        accountType: 'TRANSACTIONAL',
        ownershipType: 'INDIVIDUAL',
        balance: { currencyCode: 'AUD', value: '500.00', valueInBaseUnits: 50000 },
        createdAt: '2022-01-01T00:00:00+10:00',
      },
    },
    {
      id: 'acc-joint',
      type: 'accounts',
      attributes: {
        displayName: '2Up Spending',
        accountType: 'TRANSACTIONAL',
        ownershipType: 'JOINT',
        balance: { currencyCode: 'AUD', value: '1200.00', valueInBaseUnits: 120000 },
        createdAt: '2022-01-01T00:00:00+10:00',
      },
    },
  ];

  const savers: RawUpSaver[] = [
    {
      id: 'sav-bills',
      type: 'savers',
      attributes: {
        saverType: 'SAVER',
        ownershipType: 'JOINT',
        balance: { currencyCode: 'AUD', value: '2500.00', valueInBaseUnits: 250000 },
        createdAt: '2022-01-01T00:00:00+10:00',
        saverInfo: { name: 'Bills & Essentials', locked: false },
      },
      relationships: { account: { data: { type: 'accounts', id: 'acc-sav-bills' } } },
    },
  ];

  const categories: RawUpCategory[] = [
    { id: 'good-life', type: 'categories', attributes: { name: 'Good Life' } },
    { id: 'home', type: 'categories', attributes: { name: 'Home' } },
    {
      id: 'tv-and-music',
      type: 'categories',
      attributes: { name: 'TV, Music & Streaming' },
      relationships: { parent: { data: { id: 'good-life', type: 'categories' } } },
    },
    {
      id: 'takeaway',
      type: 'categories',
      attributes: { name: 'Takeaway' },
      relationships: { parent: { data: { id: 'good-life', type: 'categories' } } },
    },
    {
      id: 'utilities',
      type: 'categories',
      attributes: { name: 'Utilities' },
      relationships: { parent: { data: { id: 'home', type: 'categories' } } },
    },
    {
      id: 'restaurants-and-cafes',
      type: 'categories',
      attributes: { name: 'Restaurants & Cafes' },
      relationships: { parent: { data: { id: 'good-life', type: 'categories' } } },
    },
  ];

  const transactions: RawUpTransaction[] = [
    // Internal transfer (MUST be excluded from spending & inflow)
    makeTx({
      id: 'tx-transfer-1',
      date: '2026-11-28',
      description: 'Transfer to Bills & Essentials',
      cents: -150000,
      transactionType: 'Transfer',
      transferAccountId: 'acc-sav-bills',
    }),
    // Salary inflow
    makeTx({
      id: 'tx-salary-1',
      date: '2026-11-20',
      description: 'Acme Corp Payroll',
      cents: 650000,
      transactionType: 'Direct Credit',
    }),
    // Monthly Netflix with price creep (+20%: $18.99 -> $18.99 -> $22.99)
    makeTx({ id: 'nf-1', date: '2026-09-10', description: 'Netflix.com', cents: -1899, categoryId: 'tv-and-music', parentCategoryId: 'good-life' }),
    makeTx({ id: 'nf-2', date: '2026-10-10', description: 'Netflix.com', cents: -1899, categoryId: 'tv-and-music', parentCategoryId: 'good-life' }),
    makeTx({ id: 'nf-3', date: '2026-11-10', description: 'Netflix.com', cents: -2299, categoryId: 'tv-and-music', parentCategoryId: 'good-life' }),
    // Overlapping streaming: Disney+ monthly
    makeTx({ id: 'dp-1', date: '2026-09-14', description: 'Disney Plus', cents: -1799, categoryId: 'tv-and-music', parentCategoryId: 'good-life' }),
    makeTx({ id: 'dp-2', date: '2026-10-14', description: 'Disney Plus', cents: -1799, categoryId: 'tv-and-music', parentCategoryId: 'good-life' }),
    makeTx({ id: 'dp-3', date: '2026-11-14', description: 'Disney Plus', cents: -1799, categoryId: 'tv-and-music', parentCategoryId: 'good-life' }),
    // Essential monthly utility bill (Joint account)
    makeTx({ id: 'ut-1', date: '2026-09-05', description: 'Origin Energy', cents: -18000, accountId: 'acc-joint', categoryId: 'utilities', parentCategoryId: 'home', transactionType: 'Direct Debit' }),
    makeTx({ id: 'ut-2', date: '2026-10-05', description: 'Origin Energy', cents: -18500, accountId: 'acc-joint', categoryId: 'utilities', parentCategoryId: 'home', transactionType: 'Direct Debit' }),
    makeTx({ id: 'ut-3', date: '2026-11-05', description: 'Origin Energy', cents: -18200, accountId: 'acc-joint', categoryId: 'utilities', parentCategoryId: 'home', transactionType: 'Direct Debit' }),
    // Convenience drain: Takeaway (4x in last 30d = $130)
    makeTx({ id: 'tk-1', date: '2026-11-05', description: 'UBER *EATS SYDNEY', cents: -3200, categoryId: 'takeaway', parentCategoryId: 'good-life' }),
    makeTx({ id: 'tk-2', date: '2026-11-12', description: 'UBER *EATS MELBOURNE', cents: -2800, categoryId: 'takeaway', parentCategoryId: 'good-life' }),
    makeTx({ id: 'tk-3', date: '2026-11-19', description: 'UBER *EATS', cents: -4100, categoryId: 'takeaway', parentCategoryId: 'good-life' }),
    makeTx({ id: 'tk-4', date: '2026-11-26', description: 'SQ *Guzman Y Gomez', cents: -2900, categoryId: 'takeaway', parentCategoryId: 'good-life' }),
    // Micro-spend coffee runs (<= $25, irregular amounts -> NOT flagged as bills)
    makeTx({ id: 'cf-1', date: '2026-11-03', description: 'SQ *Local Coffee Roasters', cents: -650, categoryId: 'restaurants-and-cafes', parentCategoryId: 'good-life' }),
    makeTx({ id: 'cf-2', date: '2026-11-11', description: 'SQ *Local Coffee Roasters', cents: -1450, categoryId: 'restaurants-and-cafes', parentCategoryId: 'good-life' }),
    makeTx({ id: 'cf-3', date: '2026-11-18', description: 'SQ *Local Coffee Roasters', cents: -580, categoryId: 'restaurants-and-cafes', parentCategoryId: 'good-life' }),
    makeTx({ id: 'cf-4', date: '2026-11-25', description: 'SQ *Local Coffee Roasters', cents: -1920, categoryId: 'restaurants-and-cafes', parentCategoryId: 'good-life' }),
    // Merchant spike (prior 30d = $40, current 30d = $140 => +250%)
    makeTx({ id: 'sp-prev', date: '2026-10-15', description: 'JB Hi-Fi', cents: -4000, categoryId: 'good-life', parentCategoryId: 'good-life' }),
    makeTx({ id: 'sp-cur', date: '2026-11-22', description: 'JB Hi-Fi', cents: -14000, categoryId: 'good-life', parentCategoryId: 'good-life' }),
  ];

  return {
    fetchedAt: '2026-12-01T00:00:00.000Z',
    accounts,
    savers,
    categories,
    transactions,
    historyStartIso: '2026-01-01T00:00:00.000Z',
  };
}

describe('Up Pulse Analytics Engine', () => {
  it('normalizes merchant descriptors cleanly while keeping Uber Eats distinct from Uber', () => {
    assert.equal(normalizeMerchant('SQ *Guzman Y Gomez NSW 2000'), 'guzman y gomez');
    assert.equal(normalizeMerchant('UBER *EATS SYDNEY'), 'uber eats');
    assert.equal(normalizeMerchant('UBER *TRIP HELP.UBER.COM'), 'uber');
    assert.equal(normalizeMerchant('Direct Debit Origin Energy Pty Ltd'), 'origin energy');
  });

  it('excludes internal transfers, detects recurring bills, price creep, overlaps, drains, and spikes', () => {
    const dataset = makeFixtureDataset();
    const snapshot = buildDashboardSnapshot({
      dataset,
      cacheHit: false,
      accountScope: 'all',
      range: '30d',
      triageState: emptyTriageState(),
      todayYmd: '2026-12-01',
    });

    // Internal transfer of $1,500 must NOT be counted in totalSpendCents
    assert.equal(snapshot.kpis.totalSpendCents, 2299 + 1799 + 18200 + 3200 + 2800 + 4100 + 2900 + 650 + 1450 + 580 + 1920 + 14000);
    assert.equal(snapshot.kpis.totalInflowCents, 650000);
    assert.equal(snapshot.timeseries.length, 30);

    // Recurring bills detected: Netflix, Disney+, Origin Energy (NOT irregular Local Coffee Roasters)
    const billNames = snapshot.bills.items.map((b) => b.displayName);
    assert.ok(billNames.includes('Netflix.com'), 'Netflix detected');
    assert.ok(billNames.includes('Disney Plus'), 'Disney Plus detected');
    assert.ok(billNames.includes('Origin Energy'), 'Origin Energy detected');
    assert.ok(!billNames.some((n) => n.includes('Coffee')), 'Irregular cafe must not be flagged as recurring bill');

    const netflix = snapshot.bills.items.find((b) => b.displayName === 'Netflix.com')!;
    assert.equal(netflix.cadence, 'monthly');
    assert.equal(netflix.priceTrend, 'up');
    assert.equal(netflix.nextDueAt, '2026-12-10');
    assert.equal(netflix.daysUntilDue, 9);

    // Leaks detected: price_creep, subscription, category_overlap (streaming), convenience_drain (takeaway), merchant_spike (JB Hi-Fi)
    const leakKinds = new Set(snapshot.leaks.candidates.map((c) => c.kind));
    assert.ok(leakKinds.has('price_creep'), 'detects Netflix price creep');
    assert.ok(leakKinds.has('subscription'), 'detects discretionary subscriptions');
    assert.ok(leakKinds.has('category_overlap'), 'detects overlapping video streaming');
    assert.ok(leakKinds.has('convenience_drain'), 'detects takeaway convenience drain');
    assert.ok(leakKinds.has('merchant_spike'), 'detects JB Hi-Fi spend spike');

    // Micro-spend <= $25 captures coffee runs + streaming charges under $25
    assert.ok(snapshot.leaks.microSpend.count >= 4);
    assert.ok(snapshot.leaks.summary.avoidableAnnualCents > 0);
  });

  it('filters scopes cleanly (joint vs personal) and supports drilldown queries', () => {
    const dataset = makeFixtureDataset();
    const jointSnap = buildDashboardSnapshot({
      dataset,
      cacheHit: false,
      accountScope: 'joint',
      range: '30d',
      triageState: emptyTriageState(),
      todayYmd: '2026-12-01',
    });
    assert.equal(jointSnap.kpis.totalSpendCents, 18200);
    assert.equal(jointSnap.bills.items.length, 1);
    assert.equal(jointSnap.bills.items[0].displayName, 'Origin Energy');

    const drill = queryTransactionsDrilldown({
      dataset,
      input: { accountScope: 'all', range: '30d', merchantName: 'uber eats' },
      todayYmd: '2026-12-01',
    });
    assert.equal(drill.totalMatching, 3);
    assert.equal(drill.totalSpendCents, 3200 + 2800 + 4100);
  });

  it('persists triage overrides and custom bills atomically in TriageStore', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'up-dashboard-triage-'));
    const store = new TriageStore(path.join(tmpDir, 'state.json'));

    await store.applyMutation({
      itemId: 'bill:netflix com',
      status: 'cancelled',
      note: 'Cancelled after price hike',
    });
    await store.applyMutation({
      upsertCustomBill: {
        id: 'rego-1',
        displayName: 'Car Rego',
        amountCents: 92000,
        cadence: 'annual',
        nextDueAt: '2026-12-18',
      },
    });

    const reloaded = await store.load();
    assert.equal(reloaded.overrides['bill:netflix com']?.status, 'cancelled');
    assert.equal(reloaded.customBills.length, 1);
    assert.equal(reloaded.customBills[0].displayName, 'Car Rego');

    // Cancelled bill should be excluded from 30d upcoming totals while custom bill is included
    const snap = buildDashboardSnapshot({
      dataset: makeFixtureDataset(),
      cacheHit: false,
      accountScope: 'all',
      range: '30d',
      triageState: reloaded,
      todayYmd: '2026-12-01',
    });
    assert.ok(snap.bills.items.some((b) => b.displayName === 'Car Rego' && b.isCustom));
    assert.equal(snap.bills.summary.due30dCents, 1799 + 18200 + 92000);

    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('refreshes expired OAuth tokens on 401 and safely preserves sibling keys in tokens file', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'up-dashboard-oauth-'));
    const tokensPath = path.join(tmpDir, 'mcp_oauth_tokens.json');
    await fs.writeFile(
      tokensPath,
      JSON.stringify({
        'https://other.example/mcp': { token: { access_token: 'keep-me' } },
        [UP_MCP_URL]: {
          client_id: 'cid-1',
          token_url: 'https://auth.up.test/token',
          token: {
            access_token: 'old-expired-token',
            refresh_token: 'refresh-xyz',
            token_type: 'Bearer',
            expiry: new Date(Date.now() + 600_000).toISOString(),
          },
        },
      }),
      'utf8',
    );

    let mcpCalls = 0;
    let refreshCalls = 0;
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === 'https://auth.up.test/token') {
        refreshCalls += 1;
        return new Response(
          JSON.stringify({
            access_token: 'fresh-access-token',
            refresh_token: 'fresh-refresh-token',
            expires_in: 3600,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      mcpCalls += 1;
      const auth = (init?.headers as Record<string, string>)?.Authorization;
      if (auth === 'Bearer old-expired-token') {
        return new Response('Unauthorized', { status: 401 });
      }
      assert.equal(auth, 'Bearer fresh-access-token');
      const req = JSON.parse(String(init?.body)) as { id: number; method: string };
      if (req.method === 'initialize') {
        return new Response(
          JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { serverInfo: { name: 'up-mock' } } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: req.id,
          result: { content: [{ type: 'text', text: JSON.stringify({ ok: true }) }] },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const client = new UpMcpClient({ tokensFilePath: tokensPath, fetchImpl: mockFetch });
    const res = await client.callTool<{ ok: boolean }>('ping', {});
    assert.equal(res.ok, true);
    assert.equal(refreshCalls, 1);
    assert.ok(mcpCalls >= 2);

    const persisted = JSON.parse(await fs.readFile(tokensPath, 'utf8'));
    assert.equal(persisted['https://other.example/mcp'].token.access_token, 'keep-me');
    assert.equal(persisted[UP_MCP_URL].token.access_token, 'fresh-access-token');
    assert.equal(persisted[UP_MCP_URL].token.refresh_token, 'fresh-refresh-token');

    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('isolates investments by default (excludeInvestments=true), computes full investments section, and toggles cleanly with excludeInvestments=false', () => {
    const base = makeFixtureDataset();
    base.categories.push(
      { id: 'personal', type: 'categories', attributes: { name: 'Personal' } },
      {
        id: 'investments',
        type: 'categories',
        attributes: { name: 'Investments' },
        relationships: { parent: { data: { id: 'personal', type: 'categories' } } },
      },
    );
    base.savers.push({
      id: 'sav-invest',
      type: 'savers',
      attributes: {
        saverType: 'SAVER',
        ownershipType: 'INDIVIDUAL',
        balance: { currencyCode: 'AUD', value: '500.00', valueInBaseUnits: 50000 },
        createdAt: '2024-01-01T00:00:00+10:00',
        saverInfo: { name: '📈 Investment', locked: false },
      },
      relationships: { account: { data: { type: 'accounts', id: 'acc-sav-invest' } } },
    });
    // Add recurring monthly Acme ETF contributions + 1 investment return/funding inflow
    base.transactions.push(
      makeTx({ id: 'inv-1', date: '2026-09-15', description: 'Acme ETF (Growth)', cents: -50000, categoryId: 'investments', parentCategoryId: 'personal' }),
      makeTx({ id: 'inv-2', date: '2026-10-15', description: 'Acme ETF (Growth)', cents: -50000, categoryId: 'investments', parentCategoryId: 'personal' }),
      makeTx({ id: 'inv-3', date: '2026-11-15', description: 'Acme ETF (Growth)', cents: -50000, categoryId: 'investments', parentCategoryId: 'personal' }),
      makeTx({ id: 'inv-4', date: '2026-11-20', description: 'Acme ETF (Core)', cents: -200000, categoryId: 'investments', parentCategoryId: 'personal' }),
      makeTx({ id: 'inv-ret', date: '2026-11-19', description: 'External Funding', cents: 100000, categoryId: 'investments', parentCategoryId: 'personal', transactionType: 'Payment Received' }),
    );

    const excludedSnap = buildDashboardSnapshot({
      dataset: base,
      cacheHit: false,
      accountScope: 'all',
      range: '30d',
      excludeInvestments: true,
      triageState: emptyTriageState(),
      todayYmd: '2026-12-01',
    });

    const includedSnap = buildDashboardSnapshot({
      dataset: base,
      cacheHit: false,
      accountScope: 'all',
      range: '30d',
      excludeInvestments: false,
      triageState: emptyTriageState(),
      todayYmd: '2026-12-01',
    });

    // Living spend excludes the $2,500 in Acme ETF contributions when excludeInvestments=true
    assert.equal(excludedSnap.meta.excludeInvestments, true);
    assert.equal(includedSnap.meta.excludeInvestments, false);
    assert.equal(includedSnap.kpis.totalSpendCents - excludedSnap.kpis.totalSpendCents, 250000);
    assert.ok(!excludedSnap.categories.some((c) => c.children.some((ch) => ch.id === 'investments')));
    assert.ok(includedSnap.categories.some((c) => c.children.some((ch) => ch.id === 'investments')));
    assert.ok(!excludedSnap.bills.items.some((b) => b.displayName.includes('Acme ETF')));
    assert.ok(!excludedSnap.leaks.candidates.some((l) => l.title.includes('Acme ETF')));

    // Dedicated investments wealth section is always populated identically regardless of toggle
    for (const snap of [excludedSnap, includedSnap]) {
      assert.equal(snap.investments.totalInvestedCents, 250000);
      assert.equal(snap.investments.returnedCents, 100000);
      assert.equal(snap.investments.netDeployedCents, 150000);
      assert.equal(snap.investments.contributionCount, 2);
      assert.equal(snap.investments.avgContributionCents, 125000);
      assert.equal(snap.investments.largestContributionCents, 200000);
      assert.equal(snap.investments.lastContributionDate, '2026-11-20');
      assert.equal(snap.investments.investmentSavers.length, 1);
      assert.equal(snap.investments.totalInvestmentSaverBalanceCents, 50000);
      assert.equal(snap.investments.platforms.length, 2);
      assert.equal(snap.investments.platforms[0].merchantName, 'Acme ETF (Core)');
      assert.equal(snap.investments.platforms[0].sharePct, 80);
      assert.equal(snap.investments.recentContributions.length, 3);
      const lastBucket = snap.investments.timeseries[snap.investments.timeseries.length - 1];
      assert.equal(lastBucket.cumulativeDeployedCents, 250000);
    }

    // Drilldown: default excludes investments; onlyInvestments returns only investment transactions
    const spendDrill = queryTransactionsDrilldown({
      dataset: base,
      input: { accountScope: 'all', range: '30d' },
      todayYmd: '2026-12-01',
    });
    assert.ok(!spendDrill.transactions.some((t) => t.categoryId === 'investments'));

    const invDrill = queryTransactionsDrilldown({
      dataset: base,
      input: { accountScope: 'all', range: '30d', onlyInvestments: true },
      todayYmd: '2026-12-01',
    });
    assert.equal(invDrill.totalMatching, 3);
    assert.ok(invDrill.transactions.every((t) => t.categoryId === 'investments'));
    assert.equal(invDrill.totalSpendCents, 250000);
    assert.equal(invDrill.totalInflowCents, 100000);
  });

  it('computes symmetric 2nd-half vs 1st-half delta for 12m range instead of exploding against partial prior history', () => {
    const base = makeFixtureDataset();
    base.historyStartIso = '2025-11-26T00:00:00.000Z'; // 370 days before 2026-12-01 (only 5 days before rangeStart!)
    base.transactions = [
      // Tiny 5-day tail right before 12m rangeStart (2025-12-02) that previously caused +14116% explosion
      makeTx({ id: 'tail-1', date: '2025-11-28', description: 'Coffee Tail', cents: -500, categoryId: 'restaurants-and-cafes', parentCategoryId: 'good-life' }),
      // First half of 12m window (Dec 2025 - May 2026): $2,000 total
      makeTx({ id: 'h1-1', date: '2026-01-15', description: 'Woolworths', cents: -100000, categoryId: 'good-life', parentCategoryId: 'good-life' }),
      makeTx({ id: 'h1-2', date: '2026-04-15', description: 'Woolworths', cents: -100000, categoryId: 'good-life', parentCategoryId: 'good-life' }),
      // Second half of 12m window (Jun 2026 - Nov 2026): $2,200 total (+10%)
      makeTx({ id: 'h2-1', date: '2026-07-15', description: 'Woolworths', cents: -110000, categoryId: 'good-life', parentCategoryId: 'good-life' }),
      makeTx({ id: 'h2-2', date: '2026-10-15', description: 'Woolworths', cents: -110000, categoryId: 'good-life', parentCategoryId: 'good-life' }),
    ];

    const snap12m = buildDashboardSnapshot({
      dataset: base,
      cacheHit: false,
      accountScope: 'all',
      range: '12m',
      triageState: emptyTriageState(),
      todayYmd: '2026-12-01',
    });

    assert.equal(snap12m.kpis.totalSpendCents, 420000);
    assert.equal(snap12m.kpis.momComparisonLabel, '2nd half vs 1st half');
    assert.equal(snap12m.kpis.momChangePct, 10);
  });

  it('includes Saver-originated investment payments and bills without double-counting internal transfers or redraws', () => {
    const base = makeFixtureDataset();
    base.accounts.push(
      {
        id: 'acc-sav-invest',
        type: 'accounts',
        attributes: {
          displayName: '📈 Investment',
          accountType: 'SAVER',
          ownershipType: 'INDIVIDUAL',
          balance: { currencyCode: 'AUD', value: '500.00', valueInBaseUnits: 50000 },
          createdAt: '2024-01-01T00:00:00+10:00',
        },
      },
      {
        id: 'acc-sav-bills',
        type: 'accounts',
        attributes: {
          displayName: 'Bills & Essentials',
          accountType: 'SAVER',
          ownershipType: 'JOINT',
          balance: { currencyCode: 'AUD', value: '2500.00', valueInBaseUnits: 250000 },
          createdAt: '2022-01-01T00:00:00+10:00',
        },
      },
    );
    base.categories.push(
      { id: 'personal', type: 'categories', attributes: { name: 'Personal' } },
      {
        id: 'investments',
        type: 'categories',
        attributes: { name: 'Investments' },
        relationships: { parent: { data: { id: 'personal', type: 'categories' } } },
      },
      {
        id: 'car-insurance-and-maintenance',
        type: 'categories',
        attributes: { name: 'Car Insurance, Rego & Maintenance' },
        relationships: { parent: { data: { id: 'home', type: 'categories' } } },
      },
    );

    // Both legs of an internal transfer between Spending and 📈 Investment Saver (MUST be excluded)
    base.transactions.push(
      makeTx({
        id: 'int-leg-out',
        date: '2026-11-27',
        description: 'Transfer to Investment',
        cents: -10000,
        accountId: 'acc-personal',
        transactionType: 'Transfer',
        transferAccountId: 'acc-sav-invest',
      }),
      makeTx({
        id: 'int-leg-in',
        date: '2026-11-27',
        description: 'Transfer from Spending',
        cents: 10000,
        accountId: 'acc-sav-invest',
        transactionType: 'Transfer',
        transferAccountId: 'acc-personal',
      }),
      // Home loan redraw into a closed saver (transferAccount: null, transactionType: Redraw -> MUST be excluded)
      makeTx({
        id: 'redraw-closed',
        date: '2026-11-25',
        description: 'Redraw to Water',
        cents: -10000,
        accountId: 'acc-personal',
        transactionType: 'Redraw',
        transferAccountId: null,
      }),
      // External investment payment directly from 📈 Investment Saver (MUST be included in investments, excluded from living spend)
      makeTx({
        id: 'saver-inv-broker',
        date: '2026-11-27',
        description: 'Acme Digital Assets',
        cents: -10000,
        accountId: 'acc-sav-invest',
        categoryId: 'investments',
        parentCategoryId: 'personal',
        transactionType: 'Payment',
        transferAccountId: null,
      }),
      // External recurring bill paid directly out of Bills & Essentials Saver (MUST be included in living spend & bills)
      makeTx({
        id: 'saver-bill-1',
        date: '2026-09-20',
        description: 'Example Car Insurance',
        cents: -12500,
        accountId: 'acc-sav-bills',
        categoryId: 'car-insurance-and-maintenance',
        parentCategoryId: 'home',
        transactionType: 'Direct Debit',
        transferAccountId: null,
      }),
      makeTx({
        id: 'saver-bill-2',
        date: '2026-10-20',
        description: 'Example Car Insurance',
        cents: -12500,
        accountId: 'acc-sav-bills',
        categoryId: 'car-insurance-and-maintenance',
        parentCategoryId: 'home',
        transactionType: 'Direct Debit',
        transferAccountId: null,
      }),
      makeTx({
        id: 'saver-bill-3',
        date: '2026-11-20',
        description: 'Example Car Insurance',
        cents: -12500,
        accountId: 'acc-sav-bills',
        categoryId: 'car-insurance-and-maintenance',
        parentCategoryId: 'home',
        transactionType: 'Direct Debit',
        transferAccountId: null,
      }),
    );

    const baselineSnap = buildDashboardSnapshot({
      dataset: makeFixtureDataset(),
      cacheHit: false,
      accountScope: 'all',
      range: '30d',
      excludeInvestments: true,
      triageState: emptyTriageState(),
      todayYmd: '2026-12-01',
    });

    const snap = buildDashboardSnapshot({
      dataset: base,
      cacheHit: false,
      accountScope: 'all',
      range: '30d',
      excludeInvestments: true,
      triageState: emptyTriageState(),
      todayYmd: '2026-12-01',
    });

    // Only the $125 Example Car Insurance Saver bill should add to living spend (NOT internal transfers, redraw, or investment)
    assert.equal(snap.kpis.totalSpendCents - baselineSnap.kpis.totalSpendCents, 12500);
    // Inflow must NOT be inflated by internal Saver transfer leg
    assert.equal(snap.kpis.totalInflowCents, baselineSnap.kpis.totalInflowCents);

    // Saver-originated insurance bill detected as recurring monthly bill with Saver account name resolved
    const insBill = snap.bills.items.find((b) => b.displayName === 'Example Car Insurance');
    assert.ok(insBill, 'Saver-originated insurance bill detected');
    assert.equal(insBill.accountName, 'Bills & Essentials');
    assert.equal(insBill.cadence, 'monthly');

    // Saver-originated investment captured with exact Saver accountName
    assert.equal(snap.investments.totalInvestedCents, 10000);
    assert.equal(snap.investments.platforms.length, 1);
    assert.equal(snap.investments.platforms[0].merchantName, 'Acme Digital Assets');
    assert.deepEqual(snap.investments.platforms[0].accountNames, ['📈 Investment']);
    assert.equal(snap.investments.recentContributions[0].id, 'saver-inv-broker');
    assert.equal(snap.investments.recentContributions[0].accountName, '📈 Investment');
  });

  it('classifies Wages, Interest Accrued, and Other Incoming with exact additive math and builds full Savers + Home Loan offset analytics', () => {
    const base = makeFixtureDataset();
    // Add Savers (including an empty Saver and a Saver only present in accounts) + Home Loan
    base.accounts.push(
      {
        id: 'acc-sav-bills',
        type: 'accounts',
        attributes: {
          displayName: '🧾 Bills & Essentials',
          accountType: 'SAVER',
          ownershipType: 'JOINT',
          balance: { currencyCode: 'AUD', value: '2500.00', valueInBaseUnits: 250000 },
          createdAt: '2022-01-01T00:00:00+10:00',
        },
      },
      {
        id: 'acc-sav-emergency',
        type: 'accounts',
        attributes: {
          displayName: '🛡️ Emergency Saver',
          accountType: 'SAVER',
          ownershipType: 'INDIVIDUAL',
          balance: { currencyCode: 'AUD', value: '18000.00', valueInBaseUnits: 1800000 },
          createdAt: '2022-01-01T00:00:00+10:00',
        },
      },
      {
        id: 'acc-sav-empty',
        type: 'accounts',
        attributes: {
          displayName: '✈️ Holiday Fund',
          accountType: 'SAVER',
          ownershipType: 'JOINT',
          balance: { currencyCode: 'AUD', value: '0.00', valueInBaseUnits: 0 },
          createdAt: '2023-01-01T00:00:00+10:00',
        },
      },
      {
        id: 'acc-home-loan',
        type: 'accounts',
        attributes: {
          displayName: '🏠 Home loan',
          accountType: 'HOME_LOAN',
          ownershipType: 'JOINT',
          balance: { currencyCode: 'AUD', value: '-15000.00', valueInBaseUnits: -1500000 },
          createdAt: '2022-01-01T00:00:00+10:00',
        },
      },
    );
    base.savers.push({
      id: 'sav-emergency',
      type: 'savers',
      attributes: {
        saverType: 'SAVER',
        ownershipType: 'INDIVIDUAL',
        balance: { currencyCode: 'AUD', value: '18000.00', valueInBaseUnits: 1800000 },
        createdAt: '2022-01-01T00:00:00+10:00',
        saverInfo: {
          name: 'Emergency Saver',
          goalAmount: { currencyCode: 'AUD', value: '20000.00', valueInBaseUnits: 2000000 },
          locked: false,
        },
      },
      relationships: { account: { data: { type: 'accounts', id: 'acc-sav-emergency' } } },
    });

    base.transactions.push(
      // Recurring fortnightly Direct Credit employer WITHOUT payroll keywords (3x => generic payroll detector)
      makeTx({ id: 'emp-1', date: '2026-10-15', description: 'Employer Co Pty Ltd', cents: 320000, transactionType: 'Direct Credit' }),
      makeTx({ id: 'emp-2', date: '2026-10-29', description: 'Employer Co Pty Ltd', cents: 320000, transactionType: 'Direct Credit' }),
      makeTx({ id: 'emp-3', date: '2026-11-12', description: 'Employer Co Pty Ltd', cents: 320000, transactionType: 'Direct Credit' }),
      makeTx({ id: 'emp-4', date: '2026-11-26', description: 'Employer Co Pty Ltd', cents: 320000, transactionType: 'Direct Credit' }),
      // Interest earned across 2 Savers in Nov + Oct
      makeTx({ id: 'int-1', date: '2026-11-01', description: 'Interest', cents: 6250, accountId: 'acc-sav-emergency', transactionType: 'Interest' }),
      makeTx({ id: 'int-2', date: '2026-11-01', description: 'Interest', cents: 890, accountId: 'acc-sav-bills', transactionType: 'Interest' }),
      makeTx({ id: 'int-3', date: '2026-11-30', description: 'Interest', cents: 6410, accountId: 'acc-sav-emergency', transactionType: 'Interest' }),
      // Other incoming: ATO tax refund + merchant refund + peer transfer
      makeTx({ id: 'oth-1', date: '2026-11-18', description: 'ATO Tax Refund', cents: 45000, transactionType: 'Direct Credit' }),
      makeTx({ id: 'oth-2', date: '2026-11-22', description: 'Example Store Refund', cents: 4900, transactionType: 'Refund' }),
      // Home Loan repayment transfer (internal transfer, visible when drilling directly into acc-home-loan)
      makeTx({
        id: 'hl-repay-1',
        date: '2026-11-15',
        description: 'Transfer from 2Up Spending',
        cents: 120000,
        accountId: 'acc-home-loan',
        transactionType: 'Transfer',
        transferAccountId: 'acc-joint',
      }),
    );

    const snap = buildDashboardSnapshot({
      dataset: base,
      cacheHit: false,
      accountScope: 'all',
      range: '30d',
      excludeInvestments: true,
      triageState: emptyTriageState(),
      todayYmd: '2026-12-01',
    });

    // Exact additive invariant: wages + interest + other === totalIncoming === kpis.totalInflowCents
    assert.equal(
      snap.income.wagesCents + snap.income.interestCents + snap.income.otherIncomingCents,
      snap.income.totalIncomingCents,
    );
    assert.equal(snap.income.totalIncomingCents, snap.kpis.totalInflowCents);

    // Wages: Acme Corp Payroll ($6,500 from base fixture) + 2x Employer Co ($3,200 each in 30d window) = $12,900
    assert.equal(snap.income.wagesCents, 650000 + 320000 + 320000);
    assert.equal(snap.income.wagesCount, 3);
    const empSource = snap.income.wageSources.find((s) => s.displayName === 'Employer Co Pty Ltd');
    assert.ok(empSource, 'generic cadence-detected employer classified as wages');
    assert.equal(empSource.cadence, 'fortnightly');

    // Interest in 30d (rangeStart = 2026-11-02..2026-12-01): captures int-3 ($64.10)
    assert.equal(snap.income.interestCents, 6410);
    assert.equal(snap.income.interestCount, 1);
    assert.equal(snap.income.interestSaversCount, 1);
    assert.equal(snap.income.interestBySaver[0].accountName, '🛡️ Emergency Saver');
    assert.ok(snap.income.interestTimeseries.length >= 1);

    // Other incoming: ATO ($450) + Refund ($49) = $499
    assert.equal(snap.income.otherIncomingCents, 45000 + 4900);
    assert.equal(snap.income.otherCount, 2);

    // Full Savers + Home Loan section
    // All 3 Savers present (Bills & Essentials $2,500 + Emergency Saver $18,000 + Holiday Fund $0)
    assert.equal(snap.savings.totalSaverCount, 3);
    assert.equal(snap.savings.fundedSaverCount, 2);
    assert.equal(snap.savings.totalSaversCents, 2050000);
    assert.equal(snap.savings.personalSaversCents, 1800000);
    assert.equal(snap.savings.jointSaversCents, 250000);
    assert.equal(snap.savings.homeLoans.length, 1);
    assert.equal(snap.savings.homeLoans[0].displayName, '🏠 Home loan');
    assert.equal(snap.savings.homeLoans[0].balanceCents, -1500000);
    assert.equal(snap.savings.homeLoans[0].debtCents, 1500000);
    assert.equal(snap.savings.homeLoans[0].recentActivityCount, 1);
    // Offset pool = $20,500 savers + $1,700 transactional = $22,200 vs $15,000 debt => 100% covered, +$7,200 surplus
    assert.equal(snap.savings.offsetCoveragePct, 100);
    assert.equal(snap.savings.offsetSurplusCents, 2050000 + 170000 - 1500000);
    assert.equal(snap.savings.netCashPositionCents, 170000 + 2050000 - 1500000);
    const emergencySaver = snap.savings.savers.find((s) => s.accountId === 'acc-sav-emergency')!;
    assert.equal(emergencySaver.interestEarnedCents, 6410);
    assert.equal(emergencySaver.progressPct, 90);

    // Drilldowns: inflowKind & accountId
    const wagesDrill = queryTransactionsDrilldown({
      dataset: base,
      input: { accountScope: 'all', range: '30d', onlyInflows: true, inflowKind: 'wages' },
      todayYmd: '2026-12-01',
    });
    assert.equal(wagesDrill.totalInflowCents, snap.income.wagesCents);
    assert.equal(wagesDrill.totalMatching, 3);

    const interestDrill = queryTransactionsDrilldown({
      dataset: base,
      input: { accountScope: 'all', range: '30d', onlyInflows: true, inflowKind: 'interest' },
      todayYmd: '2026-12-01',
    });
    assert.equal(interestDrill.totalInflowCents, snap.income.interestCents);
    assert.equal(interestDrill.totalMatching, 1);

    const homeLoanDrill = queryTransactionsDrilldown({
      dataset: base,
      input: { accountId: 'acc-home-loan', range: '30d' },
      todayYmd: '2026-12-01',
    });
    assert.equal(homeLoanDrill.totalMatching, 1);
    assert.equal(homeLoanDrill.transactions[0].id, 'hl-repay-1');
  });
});
