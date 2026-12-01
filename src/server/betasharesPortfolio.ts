import type {
  BetasharesAccountPortfolio,
  BetasharesAccountType,
  BetasharesDistributionEvent,
  BetasharesHolding,
  BetasharesOrderEvent,
  BetasharesPortfolioSummary,
  BetasharesStoreData,
} from '../shared/types.js';
import type { AsxQuote } from './asxQuotes.js';

function roundPct(val: number): number {
  return Math.round(val * 100) / 100;
}

function roundUnits(val: number): number {
  return Math.round(val * 1_000_000) / 1_000_000;
}

function roundPrice(val: number): number {
  return Math.round(val * 10_000) / 10_000;
}

function computeHoldingForTicker(params: {
  ticker: string;
  orders: BetasharesOrderEvent[];
  distributions: BetasharesDistributionEvent[];
  quote?: AsxQuote;
}): BetasharesHolding | null {
  const { ticker, orders, distributions, quote } = params;
  const sortedOrders = [...orders].sort(
    (a, b) => a.filledDate.localeCompare(b.filledDate) || a.id.localeCompare(b.id),
  );
  const sortedDists = [...distributions].sort(
    (a, b) => a.paidDate.localeCompare(b.paidDate) || a.id.localeCompare(b.id),
  );

  // Weighted average cost basis across buys & sells
  let orderUnits = 0;
  let runningCostCents = 0;
  let latestOrderPriceAud = 0;
  let latestOrderDate: string | null = null;
  let etfName = quote?.longName || `${ticker} ETF`;

  for (const order of sortedOrders) {
    if (order.etfName && order.etfName !== `${ticker} ETF`) {
      etfName = order.etfName;
    }
    latestOrderPriceAud = order.averagePriceAud;
    latestOrderDate = order.filledDate;

    if (order.side === 'buy') {
      orderUnits += order.quantity;
      runningCostCents += order.totalCents;
    } else {
      const avgUnitCostCents = orderUnits > 0 ? runningCostCents / orderUnits : 0;
      const soldQty = Math.min(order.quantity, orderUnits);
      orderUnits = Math.max(0, orderUnits - soldQty);
      runningCostCents = Math.max(0, runningCostCents - avgUnitCostCents * soldQty);
    }
  }

  for (const dist of sortedDists) {
    if (dist.etfName && etfName === `${ticker} ETF`) {
      etfName = dist.etfName;
    }
  }
  if (quote?.longName && etfName === `${ticker} ETF`) {
    etfName = quote.longName;
  }

  // Unit Checkpoint Reconciliation using the latest distribution's unitsHeld
  const latestCheckpoint = [...sortedDists]
    .reverse()
    .find((d) => typeof d.unitsHeld === 'number' && d.unitsHeld > 0);

  let checkpointUnits: number | null = null;
  let checkpointDate: string | null = null;
  let effectiveUnits = orderUnits;
  let unitsAdjustedFromCheckpoint = false;

  if (latestCheckpoint) {
    checkpointUnits = roundUnits(latestCheckpoint.unitsHeld);
    checkpointDate = latestCheckpoint.paidDate;

    let postCheckpointOrderUnits = 0;
    let hasExitOnOrAfterCheckpoint = false;
    for (const order of sortedOrders) {
      if (order.filledDate > checkpointDate) {
        postCheckpointOrderUnits += order.side === 'buy' ? order.quantity : -order.quantity;
      }
      if (order.side === 'sell' && order.filledDate >= checkpointDate) {
        hasExitOnOrAfterCheckpoint = true;
      }
    }
    const reconciledUnits = Math.max(0, checkpointUnits + postCheckpointOrderUnits);
    const closedOut = orderUnits <= 0.0001 && hasExitOnOrAfterCheckpoint;
    if (!closedOut && reconciledUnits - orderUnits > 0.0005) {
      effectiveUnits = reconciledUnits;
      unitsAdjustedFromCheckpoint = true;
    }
  }

  effectiveUnits = roundUnits(effectiveUnits);
  const roundedOrderUnits = roundUnits(orderUnits);

  const distributionsCents = sortedDists.reduce((sum, d) => sum + d.amountCents, 0);

  // Skip completely closed-out positions with zero units
  if (effectiveUnits <= 0.000001) {
    return null;
  }

  const costBasisCents = Math.round(runningCostCents);
  const avgCostAud =
    roundedOrderUnits > 0
      ? roundPrice((costBasisCents / 100) / roundedOrderUnits)
      : effectiveUnits > 0 && costBasisCents > 0
        ? roundPrice((costBasisCents / 100) / effectiveUnits)
        : 0;

  const livePriceAud = quote ? quote.priceAud : latestOrderPriceAud;
  const priceSource = quote ? 'yahoo_asx' : 'last_order';
  const prevCloseAud = quote ? quote.prevCloseAud : null;
  const dayChangePct = quote ? quote.dayChangePct : null;
  const dayChangeCents =
    quote && quote.prevCloseAud !== null
      ? Math.round((quote.priceAud - quote.prevCloseAud) * effectiveUnits * 100)
      : 0;

  const marketValueCents = Math.round(effectiveUnits * livePriceAud * 100);
  const unrealisedGainCents = marketValueCents - costBasisCents;
  const unrealisedGainPct =
    costBasisCents > 0 ? roundPct((unrealisedGainCents / costBasisCents) * 100) : null;
  const totalReturnCents = unrealisedGainCents + distributionsCents;
  const totalReturnPct =
    costBasisCents > 0 ? roundPct((totalReturnCents / costBasisCents) * 100) : null;

  return {
    ticker,
    etfName,
    units: effectiveUnits,
    orderUnits: roundedOrderUnits,
    checkpointUnits,
    checkpointDate,
    unitsAdjustedFromCheckpoint,
    avgCostAud,
    costBasisCents,
    livePriceAud,
    prevCloseAud,
    dayChangePct,
    dayChangeCents,
    priceSource,
    marketValueCents,
    unrealisedGainCents,
    unrealisedGainPct,
    distributionsCents,
    totalReturnCents,
    totalReturnPct,
    allocationPct: 0, // populated after portfolio total is known
    orderCount: sortedOrders.length,
    lastOrderDate: latestOrderDate,
  };
}

function finalizeAllocations(holdings: BetasharesHolding[]): BetasharesHolding[] {
  const totalMv = holdings.reduce((sum, h) => sum + h.marketValueCents, 0);
  return holdings
    .sort((a, b) => b.marketValueCents - a.marketValueCents || a.ticker.localeCompare(b.ticker))
    .map((h) => ({
      ...h,
      allocationPct: totalMv > 0 ? roundPct((h.marketValueCents / totalMv) * 100) : 0,
    }));
}

function aggregatePortfolioTotals(holdings: BetasharesHolding[], allDistributionsCents: number) {
  const marketValueCents = holdings.reduce((s, h) => s + h.marketValueCents, 0);
  const costBasisCents = holdings.reduce((s, h) => s + h.costBasisCents, 0);
  const dayChangeCents = holdings.reduce((s, h) => s + h.dayChangeCents, 0);
  const prevMarketValueCents = marketValueCents - dayChangeCents;
  const dayChangePct =
    prevMarketValueCents > 0 && holdings.some((h) => h.prevCloseAud !== null)
      ? roundPct((dayChangeCents / prevMarketValueCents) * 100)
      : null;
  const unrealisedGainCents = marketValueCents - costBasisCents;
  const unrealisedGainPct =
    costBasisCents > 0 ? roundPct((unrealisedGainCents / costBasisCents) * 100) : null;
  const distributionsCents = allDistributionsCents;
  const totalReturnCents = unrealisedGainCents + distributionsCents;
  const totalReturnPct =
    costBasisCents > 0 ? roundPct((totalReturnCents / costBasisCents) * 100) : null;

  return {
    marketValueCents,
    costBasisCents,
    unrealisedGainCents,
    unrealisedGainPct,
    dayChangeCents,
    dayChangePct,
    distributionsCents,
    totalReturnCents,
    totalReturnPct,
  };
}

export function buildBetasharesPortfolioSummary(params: {
  storeData: BetasharesStoreData;
  quotes: Map<string, AsxQuote>;
  quotesFetchedAt?: string;
}): BetasharesPortfolioSummary | null {
  const { storeData, quotes } = params;
  if (storeData.orders.length === 0 && storeData.distributions.length === 0) {
    return null;
  }

  const accountMap = new Map<
    string,
    {
      accountKey: string;
      accountName: string;
      accountType: BetasharesAccountType;
      orders: BetasharesOrderEvent[];
      distributions: BetasharesDistributionEvent[];
    }
  >();

  const ensureAccount = (accountKey: string, accountName: string, accountType: BetasharesAccountType) => {
    let acc = accountMap.get(accountKey);
    if (!acc) {
      acc = { accountKey, accountName, accountType, orders: [], distributions: [] };
      accountMap.set(accountKey, acc);
    }
    return acc;
  };

  for (const o of storeData.orders) {
    ensureAccount(o.accountKey, o.accountName, o.accountType).orders.push(o);
  }
  for (const d of storeData.distributions) {
    ensureAccount(d.accountKey, d.accountName, d.accountType).distributions.push(d);
  }

  const allTickers = new Set<string>();
  const portfolios: BetasharesAccountPortfolio[] = [];

  for (const acc of accountMap.values()) {
    const tickersInAccount = new Set<string>([
      ...acc.orders.map((o) => o.ticker),
      ...acc.distributions.map((d) => d.ticker),
    ]);

    const rawHoldings: BetasharesHolding[] = [];
    for (const ticker of tickersInAccount) {
      allTickers.add(ticker);
      const holding = computeHoldingForTicker({
        ticker,
        orders: acc.orders.filter((o) => o.ticker === ticker),
        distributions: acc.distributions.filter((d) => d.ticker === ticker),
        quote: quotes.get(ticker),
      });
      if (holding) rawHoldings.push(holding);
    }

    const holdings = finalizeAllocations(rawHoldings);
    if (holdings.length === 0) {
      continue;
    }
    const accDistCents = acc.distributions.reduce((s, d) => s + d.amountCents, 0);
    const totals = aggregatePortfolioTotals(holdings, accDistCents);

    portfolios.push({
      accountKey: acc.accountKey,
      accountName: acc.accountName,
      accountType: acc.accountType,
      ...totals,
      holdings,
      orderCount: acc.orders.length,
      distributionCount: acc.distributions.length,
    });
  }

  if (portfolios.length === 0) {
    return null;
  }

  portfolios.sort(
    (a, b) => b.marketValueCents - a.marketValueCents || a.accountName.localeCompare(b.accountName),
  );

  // Consolidate holdings across all portfolios by ticker
  const byTicker = new Map<string, BetasharesHolding[]>();
  for (const p of portfolios) {
    for (const h of p.holdings) {
      const arr = byTicker.get(h.ticker);
      if (arr) arr.push(h);
      else byTicker.set(h.ticker, [h]);
    }
  }

  const consolidatedRaw: BetasharesHolding[] = [];
  for (const [ticker, list] of byTicker.entries()) {
    const first = list[0];
    const units = roundUnits(list.reduce((s, h) => s + h.units, 0));
    const orderUnits = roundUnits(list.reduce((s, h) => s + h.orderUnits, 0));
    const costBasisCents = list.reduce((s, h) => s + h.costBasisCents, 0);
    const marketValueCents = list.reduce((s, h) => s + h.marketValueCents, 0);
    const dayChangeCents = list.reduce((s, h) => s + h.dayChangeCents, 0);
    const distributionsCents = list.reduce((s, h) => s + h.distributionsCents, 0);
    const unrealisedGainCents = marketValueCents - costBasisCents;
    const unrealisedGainPct =
      costBasisCents > 0 ? roundPct((unrealisedGainCents / costBasisCents) * 100) : null;
    const totalReturnCents = unrealisedGainCents + distributionsCents;
    const totalReturnPct =
      costBasisCents > 0 ? roundPct((totalReturnCents / costBasisCents) * 100) : null;
    const checkpointHoldings = list.filter((h) => h.checkpointUnits !== null);
    const checkpointUnits =
      checkpointHoldings.length > 0
        ? roundUnits(checkpointHoldings.reduce((s, h) => s + (h.checkpointUnits ?? 0), 0))
        : null;
    const checkpointDate =
      checkpointHoldings
        .map((h) => h.checkpointDate)
        .filter((d): d is string => Boolean(d))
        .sort()
        .pop() ?? null;
    const lastOrderDate =
      list
        .map((h) => h.lastOrderDate)
        .filter((d): d is string => Boolean(d))
        .sort()
        .pop() ?? null;

    consolidatedRaw.push({
      ticker,
      etfName: first.etfName,
      units,
      orderUnits,
      checkpointUnits,
      checkpointDate,
      unitsAdjustedFromCheckpoint: list.some((h) => h.unitsAdjustedFromCheckpoint),
      avgCostAud:
        orderUnits > 0
          ? roundPrice((costBasisCents / 100) / orderUnits)
          : units > 0 && costBasisCents > 0
            ? roundPrice((costBasisCents / 100) / units)
            : 0,
      costBasisCents,
      livePriceAud: first.livePriceAud,
      prevCloseAud: first.prevCloseAud,
      dayChangePct: first.dayChangePct,
      dayChangeCents,
      priceSource: first.priceSource,
      marketValueCents,
      unrealisedGainCents,
      unrealisedGainPct,
      distributionsCents,
      totalReturnCents,
      totalReturnPct,
      allocationPct: 0,
      orderCount: list.reduce((s, h) => s + h.orderCount, 0),
      lastOrderDate,
    });
  }

  const consolidatedHoldings = finalizeAllocations(consolidatedRaw);
  const totalDistCents = portfolios.reduce((s, p) => s + p.distributionsCents, 0);
  const totals = aggregatePortfolioTotals(consolidatedHoldings, totalDistCents);

  const liveQuoteCount = Array.from(allTickers).filter((t) => quotes.has(t)).length;

  return {
    lastSyncedAt: storeData.lastSyncedAt,
    lastEmailDate: storeData.lastEmailDate,
    quotesFetchedAt: params.quotesFetchedAt || new Date().toISOString(),
    liveQuoteCount,
    totalTickerCount: allTickers.size,
    totals,
    consolidatedHoldings,
    portfolios,
    recentOrders: [...storeData.orders]
      .sort((a, b) => b.filledDate.localeCompare(a.filledDate) || a.id.localeCompare(b.id))
      .slice(0, 60),
    recentDistributions: [...storeData.distributions]
      .sort((a, b) => b.paidDate.localeCompare(a.paidDate) || a.id.localeCompare(b.id))
      .slice(0, 60),
  };
}
