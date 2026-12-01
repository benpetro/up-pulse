import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type {
  BetasharesSyncStatus,
  ImportBetasharesEventsResult,
} from '../src/shared/types.js';
import { AsxQuoteClient } from '../src/server/asxQuotes.js';
import { parseBetasharesEmail } from '../src/server/betasharesParser.js';
import { parseBetasharesCsv } from '../src/server/betasharesCsvParser.js';
import { buildBetasharesPortfolioSummary } from '../src/server/betasharesPortfolio.js';
import { BetasharesStore } from '../src/server/betasharesStore.js';
import { createUpDashboardServer } from '../src/server/index.js';
import { buildGmailSyncQuery } from '../scripts/sync-betashares.js';

const TRUST_BUY_EMAIL_1 = {
  messageId: 'msg-trust-order-001',
  from: 'orders@notification.betashares.com.au',
  subject: 'Your recurring buy order for A200 has been filled',
  date: 'Tue, 14 Apr 2026 02:15:00 +0000',
  bodyText: [
    'This email is for the trust account for',
    'The Trustee for ACME FAMILY TRUST',
    '',
    'Icon',
    '',
    'Betashares ( https://l.notification.betashares.com.au/ls/click?upn=example )',
    '',
    'Hi Jordan,',
    'Your recurring buy order for A200 was filled at Tuesday, 14 April 2026.',
    '',
    'A200 Logo',
    'A200',
    'Betashares Australia 200 ETF',
    '',
    'Order ID: ORD-SYNTH-1001',
    'Average price: $130.00',
    'Quantity: 50',
    'Total: $6,500.00',
  ].join('\r\n'),
};

const TRUST_BUY_EMAIL_2 = {
  messageId: 'msg-trust-order-002',
  from: 'orders@notification.betashares.com.au',
  subject: 'Your buy order for A200 has been filled',
  date: 'Thu, 14 May 2026 02:15:00 +0000',
  bodyText: [
    'This email is for the trust account for The Trustee for ACME FAMILY TRUST.',
    'Your market buy order for A200 was filled at Thursday, 14 May 2026.',
    'A200 Logo',
    'A200',
    'Betashares Australia 200 ETF',
    'Order ID: ORD-SYNTH-1002',
    'Average price: $140.00',
    'Quantity: 50',
    'Total: $7,000.00',
  ].join('\n'),
};

const TRUST_SELL_EMAIL = {
  messageId: 'msg-trust-order-003',
  from: 'orders@notification.betashares.com.au',
  subject: 'Your sell order for A200 has been filled',
  date: 'Mon, 15 Jun 2026 02:15:00 +0000',
  bodyText: [
    'This email is for the trust account for The Trustee for ACME FAMILY TRUST.',
    'Your sell order for A200 was filled at Monday, 15 June 2026.',
    'A200 Logo',
    'A200',
    'Betashares Australia 200 ETF',
    'Order ID: ORD-SYNTH-1003',
    'Average price: $145.00',
    'Quantity: 20',
    'Total: $2,900.00',
  ].join('\n'),
};

const TRUST_DIST_EMAIL = {
  messageId: 'msg-trust-dist-001',
  from: 'updates@account.betashares.com.au',
  subject: 'You have received income in your Betashares Direct account',
  date: 'Thu, 16 Jul 2026 04:00:00 +0000',
  bodyText: [
    'This email is for the trust account for The Trustee for ACME FAMILY TRUST.',
    '',
    'Summary of distributions paid on 16/07/2026',
    'Your distributions are scheduled for reinvestment under DRP.',
    '',
    'A200',
    'Betashares Australia 200 ETF',
    '$1.5000',
    '85.5000',
    '$128.25',
    '',
    'BGBL',
    'Betashares Global Shares ETF',
    '$0.8000',
    '100',
    '$80.00',
  ].join('\r\n'),
};

const TRUST_POST_CHECKPOINT_BUY = {
  messageId: 'msg-trust-order-004',
  from: 'orders@notification.betashares.com.au',
  subject: 'Your recurring buy order for A200 has been filled',
  date: 'Wed, 12 Aug 2026 02:15:00 +0000',
  bodyText: [
    'This email is for the trust account for The Trustee for ACME FAMILY TRUST.',
    'Your recurring buy order for A200 was filled at Wednesday, 12 August 2026.',
    'A200 Logo',
    'A200',
    'Betashares Australia 200 ETF',
    'Order ID: ORD-SYNTH-1004',
    'Average price: $150.00',
    'Quantity: 10',
    'Value: $1,500.00',
  ].join('\n'),
};

const KIDS_BUY_EMAIL = {
  messageId: 'msg-kids-order-001',
  from: 'orders@notification.betashares.com.au',
  subject: 'Your recurring buy order for BGBL has been filled',
  date: 'Fri, 15 May 2026 02:15:00 +0000',
  bodyText: [
    'This email is for the kids account held on behalf of',
    'ALEX MORGAN.',
    '',
    'Your recurring buy order for BGBL was filled at Friday, 15 May 2026.',
    'BGBL Logo',
    'BGBL',
    'Betashares Global Shares ETF',
    'Order ID: ORD-SYNTH-2001',
    'Average price: $68.50',
    'Quantity: 20',
    'Total: $1,370.00',
  ].join('\r\n'),
};

const PERSONAL_DRP_EMAIL = {
  messageId: 'msg-personal-order-001',
  from: 'orders@notification.betashares.com.au',
  subject: 'Your DRP order for DHHF has been filled',
  date: 'Mon, 20 Jul 2026 02:15:00 +0000',
  bodyText: [
    'Hi Jordan,',
    'Your distribution reinvestment order for DHHF was filled at Monday, 20 July 2026.',
    'DHHF Logo',
    'DHHF',
    'Betashares Diversified All Growth ETF',
    'Order ID: ORD-SYNTH-3001',
    'Average price: $36.20',
    'Quantity: 4.5',
    'Total: $162.90',
  ].join('\n'),
};

const INLINE_DIST_EMAIL = {
  messageId: 'msg-kids-dist-001',
  from: 'updates@account.betashares.com.au',
  subject: 'You received income in your account',
  date: 'Thu, 16 Jul 2026 04:00:00 +0000',
  bodyText: [
    'This email is for the kids account held on behalf of ALEX MORGAN.',
    'Summary of distributions paid on 16/07/2026',
    'BGBL  $0.75  20  $15.00',
  ].join('\n'),
};

describe('Betashares Parser, Store, Quotes & Valuation Engine', () => {
  it('parses trust, kids, and personal filled order emails with CRLF & wrapped lines', () => {
    const trustRes = parseBetasharesEmail(TRUST_BUY_EMAIL_1);
    assert.equal(trustRes.kind, 'order');
    assert.equal(trustRes.orders.length, 1);
    const o1 = trustRes.orders[0];
    assert.equal(o1.id, 'ORD-SYNTH-1001');
    assert.equal(o1.accountType, 'trust');
    assert.equal(o1.accountName, 'Acme Family Trust');
    assert.equal(o1.side, 'buy');
    assert.equal(o1.orderKind, 'recurring');
    assert.equal(o1.ticker, 'A200');
    assert.equal(o1.etfName, 'Betashares Australia 200 ETF');
    assert.equal(o1.filledDate, '2026-04-14');
    assert.equal(o1.averagePriceAud, 130);
    assert.equal(o1.quantity, 50);
    assert.equal(o1.totalCents, 650000);

    const kidsRes = parseBetasharesEmail(KIDS_BUY_EMAIL);
    assert.equal(kidsRes.kind, 'order');
    assert.equal(kidsRes.orders[0].accountType, 'kids');
    assert.equal(kidsRes.orders[0].accountName, 'Alex Morgan (Kids)');
    assert.equal(kidsRes.orders[0].ticker, 'BGBL');
    assert.equal(kidsRes.orders[0].totalCents, 137000);

    const personalRes = parseBetasharesEmail(PERSONAL_DRP_EMAIL);
    assert.equal(personalRes.kind, 'order');
    assert.equal(personalRes.orders[0].accountType, 'personal');
    assert.equal(personalRes.orders[0].accountName, 'Personal');
    assert.equal(personalRes.orders[0].orderKind, 'drp');
    assert.equal(personalRes.orders[0].quantity, 4.5);

    const sellRes = parseBetasharesEmail(TRUST_SELL_EMAIL);
    assert.equal(sellRes.orders[0].side, 'sell');
  });

  it('parses stacked multi-row and inline distribution emails with paidDate and reinvestment flag', () => {
    const stacked = parseBetasharesEmail(TRUST_DIST_EMAIL);
    assert.equal(stacked.kind, 'distribution');
    assert.equal(stacked.distributions.length, 2);
    assert.equal(stacked.distributions[0].accountName, 'Acme Family Trust');
    assert.equal(stacked.distributions[0].paidDate, '2026-07-16');
    assert.equal(stacked.distributions[0].reinvested, true);
    assert.equal(stacked.distributions[0].ticker, 'A200');
    assert.equal(stacked.distributions[0].unitsHeld, 85.5);
    assert.equal(stacked.distributions[0].amountCents, 12825);
    assert.equal(stacked.distributions[1].ticker, 'BGBL');
    assert.equal(stacked.distributions[1].amountCents, 8000);

    const inline = parseBetasharesEmail(INLINE_DIST_EMAIL);
    assert.equal(inline.kind, 'distribution');
    assert.equal(inline.distributions.length, 1);
    assert.equal(inline.distributions[0].accountName, 'Alex Morgan (Kids)');
    assert.equal(inline.distributions[0].reinvested, false);
    assert.equal(inline.distributions[0].amountCents, 1500);
  });

  it('computes weighted-avg cost basis, DRP/checkpoint unit reconciliation, live ASX quotes, and offline fallback', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'up-pulse-bs-val-'));
    const store = new BetasharesStore(path.join(tmpDir, 'betashares.json'));

    const allEmails = [
      TRUST_BUY_EMAIL_1,
      TRUST_BUY_EMAIL_2,
      TRUST_SELL_EMAIL,
      TRUST_DIST_EMAIL,
      TRUST_POST_CHECKPOINT_BUY,
      KIDS_BUY_EMAIL,
      PERSONAL_DRP_EMAIL,
      INLINE_DIST_EMAIL,
    ];

    const orders = allEmails.flatMap((e) => parseBetasharesEmail(e).orders);
    const distributions = allEmails.flatMap((e) => parseBetasharesEmail(e).distributions);

    const firstImport = await store.mergeEvents({ orders, distributions });
    assert.equal(firstImport.addedOrders, 6);
    assert.equal(firstImport.addedDistributions, 3);
    assert.equal(firstImport.skippedDuplicates, 0);

    // Re-importing identical events must deduplicate 100%
    const dupImport = await store.mergeEvents({ orders, distributions });
    assert.equal(dupImport.addedOrders, 0);
    assert.equal(dupImport.addedDistributions, 0);
    assert.equal(dupImport.skippedDuplicates, 9);

    // Mock Yahoo Finance ASX quote client (A200 & BGBL succeed, DHHF fails -> last_order fallback)
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('A200.AX')) {
        return new Response(
          JSON.stringify({
            chart: {
              result: [
                {
                  meta: {
                    regularMarketPrice: 155.0,
                    chartPreviousClose: 152.0,
                    longName: 'Betashares Australia 200 ETF',
                  },
                },
              ],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('BGBL.AX')) {
        return new Response(
          JSON.stringify({
            chart: {
              result: [
                {
                  meta: {
                    regularMarketPrice: 72.0,
                    chartPreviousClose: 70.0,
                    longName: 'Betashares Global Shares ETF',
                  },
                },
              ],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('Service Unavailable', { status: 503 });
    };

    const quoteClient = new AsxQuoteClient({ fetchImpl: mockFetch });
    const quotes = await quoteClient.fetchQuotes(['A200', 'BGBL', 'DHHF']);
    assert.equal(quotes.size, 2);

    const storeData = await store.load();
    const summary = buildBetasharesPortfolioSummary({ storeData, quotes });
    assert.ok(summary);
    assert.equal(summary.portfolios.length, 3);
    assert.equal(summary.liveQuoteCount, 2);
    assert.equal(summary.totalTickerCount, 3);

    // Inspect Trust portfolio A200:
    // Buys: 50 @ $130 ($6,500) + 50 @ $140 ($7,000) -> 100 units @ avg $135 ($13,500)
    // Sell: 20 units -> 80 units remaining, cost basis = $10,800 (1,080,000 cents)
    // Checkpoint on 2026-07-16: unitsHeld = 85.5 (> 80 order units)
    // Post-checkpoint buy on 2026-08-12: +10 units @ $150 ($1,500) -> cost basis = $12,300 (1,230,000 cents)
    // Effective reconciled units = 85.5 + 10 = 95.5 (vs raw orderUnits = 90)
    const trustPortfolio = summary.portfolios.find((p) => p.accountType === 'trust')!;
    const a200 = trustPortfolio.holdings.find((h) => h.ticker === 'A200')!;
    assert.equal(a200.orderUnits, 90);
    assert.equal(a200.checkpointUnits, 85.5);
    assert.equal(a200.checkpointDate, '2026-07-16');
    assert.equal(a200.units, 95.5);
    assert.equal(a200.unitsAdjustedFromCheckpoint, true);
    assert.equal(a200.costBasisCents, 1230000);
    assert.equal(a200.priceSource, 'yahoo_asx');
    assert.equal(a200.livePriceAud, 155);
    assert.equal(a200.marketValueCents, Math.round(95.5 * 155 * 100));
    assert.equal(a200.dayChangeCents, Math.round(95.5 * 3 * 100));
    assert.equal(a200.distributionsCents, 12825);
    assert.equal(a200.totalReturnCents, a200.unrealisedGainCents + 12825);

    // Inspect Personal portfolio DHHF offline fallback
    const personalPortfolio = summary.portfolios.find((p) => p.accountType === 'personal')!;
    const dhhf = personalPortfolio.holdings.find((h) => h.ticker === 'DHHF')!;
    assert.equal(dhhf.priceSource, 'last_order');
    assert.equal(dhhf.livePriceAud, 36.2);
    assert.equal(dhhf.dayChangePct, null);
    assert.equal(dhhf.marketValueCents, 16290);

    // Allocation percentages sum to ~100%
    const totalAlloc = summary.consolidatedHoldings.reduce((s, h) => s + h.allocationPct, 0);
    assert.ok(Math.abs(totalAlloc - 100) <= 0.2, `allocations sum to ~100% (got ${totalAlloc})`);

    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('registers and executes import_betashares_events and get_betashares_sync_status MCP tools end-to-end', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'up-pulse-bs-mcp-'));
    const { server } = createUpDashboardServer({ dataDirOverride: tmpDir });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'bs-mcp-test', version: '1.0.0' }, {});
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const tools = await client.listTools();
      const names = new Set(tools.tools.map((t) => t.name));
      assert.ok(names.has('import_betashares_events'));
      assert.ok(names.has('get_betashares_sync_status'));

      const initialRes = await client.callTool({ name: 'get_betashares_sync_status', arguments: {} });
      const initial = initialRes.structuredContent as unknown as BetasharesSyncStatus;
      assert.equal(initial.orderCount, 0);
      assert.equal(initial.distributionCount, 0);

      const importRes = await client.callTool({
        name: 'import_betashares_events',
        arguments: {
          rawEmails: [
            TRUST_BUY_EMAIL_1,
            KIDS_BUY_EMAIL,
            TRUST_DIST_EMAIL,
            { messageId: 'msg-noise', subject: 'Welcome newsletter', bodyText: 'Hello from marketing' },
          ],
        },
      });
      const imported = importRes.structuredContent as unknown as ImportBetasharesEventsResult;
      assert.equal(imported.addedOrders, 2);
      assert.equal(imported.addedDistributions, 2);
      assert.equal(imported.unparsedCount, 1);
      assert.equal(imported.totalOrders, 2);
      assert.equal(imported.totalDistributions, 2);
      assert.equal(imported.portfolios.length, 2);

      const afterRes = await client.callTool({ name: 'get_betashares_sync_status', arguments: {} });
      const after = afterRes.structuredContent as unknown as BetasharesSyncStatus;
      assert.equal(after.orderCount, 2);
      assert.equal(after.distributionCount, 2);
      assert.equal(after.lastEmailDate, '2026-07-16');
    } finally {
      await client.close();
      await server.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('builds full and incremental Gmail sync queries with 2-day overlap and since override', () => {
    const empty = buildGmailSyncQuery({ lastEmailDate: null });
    assert.equal(empty.mode, 'full');
    assert.equal(empty.cutoffYmd, null);
    assert.ok(!empty.query.includes('after:'));

    const inc = buildGmailSyncQuery({ lastEmailDate: '2026-11-24' });
    assert.equal(inc.mode, 'incremental');
    assert.equal(inc.cutoffYmd, '2026-11-22');
    assert.ok(inc.query.includes('after:2026/11/22'));

    const forcedFull = buildGmailSyncQuery({ full: true, lastEmailDate: '2026-11-24' });
    assert.equal(forcedFull.mode, 'full');
    assert.equal(forcedFull.cutoffYmd, null);
    assert.ok(!forcedFull.query.includes('after:'));

    const sinceOverride = buildGmailSyncQuery({ sinceYmd: '2026-10-01', lastEmailDate: '2026-11-24' });
    assert.equal(sinceOverride.mode, 'incremental');
    assert.equal(sinceOverride.cutoffYmd, '2026-10-01');
    assert.ok(sinceOverride.query.includes('after:2026/10/01'));
  });

  it('parses official Betashares CSV exports, hides transferred-out accounts, and enforces account watermarks', async () => {
    const personalCsv = [
      'Effective Date,Activity Type,Gross,Symbol,Brokerage,Price,Quantity,Details',
      '22/08/2025,Securities transfer out,,A200:AU,,$140.00,-10.500000,""',
      '16/07/2025,Distribution reinvestment,-$70.00,A200:AU,,$140.00,0.500000,""',
      '16/07/2025,Distribution,$70.00,A200:AU,,,,""',
      '01/07/2025,Buy,-$1300.00,A200:AU,,$130.00,10.000000,""',
      '01/07/2025,Deposit,$1300.00,,,,,""',
    ].join('\n');

    const trustCsv = [
      'Effective Date,Activity Type,Gross,Symbol,Brokerage,Price,Quantity,Details',
      '15/10/2025,Buy,-$700.00,A200:AU,,$140.00,5.000000,""',
      '22/08/2025,Securities transfer in,,A200:AU,,$140.00,10.500000,""',
    ].join('\n');

    const personalParsed = parseBetasharesCsv({
      csvText: personalCsv,
      accountName: 'Personal',
      accountType: 'personal',
      accountKey: 'personal',
    });
    const trustParsed = parseBetasharesCsv({
      csvText: trustCsv,
      accountName: 'Acme Family Trust',
      accountType: 'trust',
      accountKey: 'trust:acme-family-trust',
    });

    assert.equal(personalParsed.orders.length, 3);
    assert.equal(personalParsed.distributions.length, 1);
    assert.equal(personalParsed.distributions[0].reinvested, true);
    assert.equal(personalParsed.skippedRows, 1); // Deposit skipped

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'up-pulse-bs-csv-'));
    try {
      const store = new BetasharesStore(path.join(tmpDir, 'betashares.json'));
      // Seed an unrelated Kids account + stale Personal order that should be replaced
      const kidsParsed = parseBetasharesEmail(KIDS_BUY_EMAIL);
      await store.mergeEvents({
        orders: [
          ...kidsParsed.orders,
          {
            ...personalParsed.orders[0],
            id: 'old-gmail-personal',
            orderKind: 'market',
            side: 'buy',
            filledDate: '2025-05-01',
          },
        ],
        distributions: [],
      });

      await store.mergeEvents({
        orders: personalParsed.orders,
        distributions: personalParsed.distributions,
        replaceAccountKeys: [personalParsed.accountKey],
        accountWatermarks: { [personalParsed.accountKey]: '2026-12-01' },
      });
      await store.mergeEvents({
        orders: trustParsed.orders,
        distributions: trustParsed.distributions,
        replaceAccountKeys: [trustParsed.accountKey],
        accountWatermarks: { [trustParsed.accountKey]: trustParsed.latestDate ?? '2025-10-15' },
      });

      // Stale pre-watermark Gmail email for Personal must be skipped, while Kids remains intact
      const replayRes = await store.mergeEvents({
        orders: [
          {
            ...personalParsed.orders[0],
            id: 'stale-gmail-personal',
            messageId: 'msg-stale-1',
            side: 'buy',
            filledDate: '2025-08-01',
          },
        ],
        distributions: [],
        respectWatermarks: true,
      });
      assert.equal(replayRes.addedOrders, 0);
      assert.equal(replayRes.skippedDuplicates, 1);

      const loaded = await store.load();
      const quotes = await new AsxQuoteClient({
        fetchImpl: async (url) => {
          const u = String(url);
          const price = u.includes('A200.AX') ? 150 : 85;
          return new Response(
            JSON.stringify({ chart: { result: [{ meta: { regularMarketPrice: price, chartPreviousClose: price - 1 } }] } }),
            { status: 200 },
          );
        },
      }).fetchQuotes(['A200', 'BGBL']);

      const summary = buildBetasharesPortfolioSummary({ storeData: loaded, quotes });
      assert.ok(summary);
      // Personal transferred out to $0 -> hidden; only Acme Family Trust + Alex (Kids) remain
      assert.equal(summary.portfolios.length, 2);
      assert.ok(!summary.portfolios.some((p) => p.accountKey === 'personal'));
      const trust = summary.portfolios.find((p) => p.accountKey === 'trust:acme-family-trust');
      assert.ok(trust);
      assert.equal(trust.holdings[0].units, 15.5);
      assert.equal(trust.holdings[0].costBasisCents, 217000); // $1,470 + $700
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
