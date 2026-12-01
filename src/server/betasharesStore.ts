import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  BetasharesDistributionEvent,
  BetasharesOrderEvent,
  BetasharesStoreData,
  BetasharesSyncStatus,
  ImportBetasharesEventsResult,
} from '../shared/types.js';

export function emptyBetasharesStore(): BetasharesStoreData {
  return {
    version: 1,
    lastSyncedAt: null,
    lastEmailDate: null,
    orders: [],
    distributions: [],
  };
}

function computeLastEmailDate(
  orders: BetasharesOrderEvent[],
  distributions: BetasharesDistributionEvent[],
): string | null {
  let latest: string | null = null;
  for (const o of orders) {
    if (o.filledDate && (!latest || o.filledDate > latest)) latest = o.filledDate;
  }
  for (const d of distributions) {
    if (d.paidDate && (!latest || d.paidDate > latest)) latest = d.paidDate;
  }
  return latest;
}

function summarizePortfolios(
  orders: BetasharesOrderEvent[],
  distributions: BetasharesDistributionEvent[],
): BetasharesSyncStatus['portfolios'] {
  const map = new Map<
    string,
    {
      accountKey: string;
      accountName: string;
      accountType: BetasharesOrderEvent['accountType'];
      orderCount: number;
      distributionCount: number;
      tickers: Set<string>;
    }
  >();

  for (const o of orders) {
    let entry = map.get(o.accountKey);
    if (!entry) {
      entry = {
        accountKey: o.accountKey,
        accountName: o.accountName,
        accountType: o.accountType,
        orderCount: 0,
        distributionCount: 0,
        tickers: new Set(),
      };
      map.set(o.accountKey, entry);
    }
    entry.orderCount += 1;
    entry.tickers.add(o.ticker);
  }

  for (const d of distributions) {
    let entry = map.get(d.accountKey);
    if (!entry) {
      entry = {
        accountKey: d.accountKey,
        accountName: d.accountName,
        accountType: d.accountType,
        orderCount: 0,
        distributionCount: 0,
        tickers: new Set(),
      };
      map.set(d.accountKey, entry);
    }
    entry.distributionCount += 1;
    entry.tickers.add(d.ticker);
  }

  return Array.from(map.values())
    .sort((a, b) => a.accountName.localeCompare(b.accountName))
    .map((p) => ({
      accountKey: p.accountKey,
      accountName: p.accountName,
      accountType: p.accountType,
      orderCount: p.orderCount,
      distributionCount: p.distributionCount,
      tickers: Array.from(p.tickers).sort(),
    }));
}

function distributionSemanticKey(d: BetasharesDistributionEvent): string {
  return `${d.accountKey}:${d.paidDate}:${d.ticker}:${d.amountCents}`;
}

export class BetasharesStore {
  private readonly filePath: string;

  constructor(filePath: string) {
    this.filePath = filePath;
  }

  async load(): Promise<BetasharesStoreData> {
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<BetasharesStoreData>;
      const orders = Array.isArray(parsed.orders)
        ? parsed.orders.filter(
            (o): o is BetasharesOrderEvent =>
              Boolean(
                o &&
                  typeof o.id === 'string' &&
                  typeof o.accountKey === 'string' &&
                  typeof o.ticker === 'string' &&
                  typeof o.quantity === 'number' &&
                  typeof o.averagePriceAud === 'number',
              ),
          )
        : [];
      const distributions = Array.isArray(parsed.distributions)
        ? parsed.distributions.filter(
            (d): d is BetasharesDistributionEvent =>
              Boolean(
                d &&
                  typeof d.id === 'string' &&
                  typeof d.accountKey === 'string' &&
                  typeof d.ticker === 'string' &&
                  typeof d.amountCents === 'number',
              ),
          )
        : [];
      return {
        version: 1,
        lastSyncedAt: typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : null,
        lastEmailDate:
          typeof parsed.lastEmailDate === 'string'
            ? parsed.lastEmailDate
            : computeLastEmailDate(orders, distributions),
        orders,
        distributions,
      };
    } catch {
      return emptyBetasharesStore();
    }
  }

  async save(data: BetasharesStoreData): Promise<BetasharesStoreData> {
    const next: BetasharesStoreData = {
      version: 1,
      lastSyncedAt: data.lastSyncedAt,
      lastEmailDate: computeLastEmailDate(data.orders, data.distributions),
      orders: [...data.orders].sort(
        (a, b) => b.filledDate.localeCompare(a.filledDate) || a.id.localeCompare(b.id),
      ),
      distributions: [...data.distributions].sort(
        (a, b) => b.paidDate.localeCompare(a.paidDate) || a.id.localeCompare(b.id),
      ),
    };
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify(next, null, 2), { encoding: 'utf8', mode: 0o600 });
    await fs.rename(tmpPath, this.filePath);
    return next;
  }

  async mergeEvents(params: {
    orders: BetasharesOrderEvent[];
    distributions: BetasharesDistributionEvent[];
    replaceAll?: boolean;
    unparsedCount?: number;
  }): Promise<ImportBetasharesEventsResult> {
    const current = params.replaceAll ? emptyBetasharesStore() : await this.load();

    const orderIds = new Set<string>(current.orders.map((o) => o.id));
    const orderMsgIds = new Set<string>(
      current.orders.map((o) => o.messageId).filter((m): m is string => Boolean(m)),
    );
    const distIds = new Set<string>(current.distributions.map((d) => d.id));
    const distSemanticKeys = new Set<string>(current.distributions.map(distributionSemanticKey));

    let addedOrders = 0;
    let addedDistributions = 0;
    let skippedDuplicates = 0;

    for (const order of params.orders) {
      const normalizedOrder: BetasharesOrderEvent = {
        ...order,
        ticker: order.ticker.trim().toUpperCase(),
      };
      if (
        orderIds.has(normalizedOrder.id) ||
        (normalizedOrder.messageId && orderMsgIds.has(normalizedOrder.messageId))
      ) {
        skippedDuplicates += 1;
        continue;
      }
      orderIds.add(normalizedOrder.id);
      if (normalizedOrder.messageId) orderMsgIds.add(normalizedOrder.messageId);
      current.orders.push(normalizedOrder);
      addedOrders += 1;
    }

    for (const dist of params.distributions) {
      const normalizedDist: BetasharesDistributionEvent = {
        ...dist,
        ticker: dist.ticker.trim().toUpperCase(),
      };
      const semKey = distributionSemanticKey(normalizedDist);
      if (distIds.has(normalizedDist.id) || distSemanticKeys.has(semKey)) {
        skippedDuplicates += 1;
        continue;
      }
      distIds.add(normalizedDist.id);
      distSemanticKeys.add(semKey);
      current.distributions.push(normalizedDist);
      addedDistributions += 1;
    }

    const lastSyncedAt = new Date().toISOString();
    const saved = await this.save({
      ...current,
      lastSyncedAt,
    });

    return {
      addedOrders,
      addedDistributions,
      skippedDuplicates,
      unparsedCount: params.unparsedCount ?? 0,
      totalOrders: saved.orders.length,
      totalDistributions: saved.distributions.length,
      lastSyncedAt,
      lastEmailDate: saved.lastEmailDate,
      portfolios: summarizePortfolios(saved.orders, saved.distributions),
    };
  }

  async getSyncStatus(): Promise<BetasharesSyncStatus> {
    const data = await this.load();
    return {
      lastSyncedAt: data.lastSyncedAt,
      lastEmailDate: data.lastEmailDate,
      orderCount: data.orders.length,
      distributionCount: data.distributions.length,
      portfolios: summarizePortfolios(data.orders, data.distributions),
    };
  }
}
