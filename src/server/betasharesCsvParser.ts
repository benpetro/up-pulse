import type {
  BetasharesAccountType,
  BetasharesDistributionEvent,
  BetasharesOrderEvent,
} from '../shared/types.js';

export interface ParseBetasharesCsvParams {
  csvText: string;
  accountName: string;
  accountType: BetasharesAccountType;
  accountKey?: string;
}

export interface ParseBetasharesCsvResult {
  accountKey: string;
  accountName: string;
  accountType: BetasharesAccountType;
  orders: BetasharesOrderEvent[];
  distributions: BetasharesDistributionEvent[];
  latestDate: string | null;
  skippedRows: number;
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function buildBetasharesAccountKey(
  accountName: string,
  accountType: BetasharesAccountType,
  explicitKey?: string,
): string {
  if (explicitKey?.trim()) return explicitKey.trim();
  if (accountType === 'personal') return 'personal';
  if (accountType === 'kids') {
    const base = accountName.replace(/\s*\(kids\)$/i, '').trim();
    return `kids:${slugify(base)}`;
  }
  return `trust:${slugify(accountName)}`;
}

function parseCsvRows(csvText: string): string[][] {
  const clean = csvText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell.length > 0)) rows.push(row);
  }
  return rows;
}

function parseDmyDate(dmy: string): string | null {
  const m = dmy.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  const d = m[1].padStart(2, '0');
  const mo = m[2].padStart(2, '0');
  return `${m[3]}-${mo}-${d}`;
}

function parseMoney(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[$,\s]/g, '');
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function parseNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/,/g, '').trim();
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function daysBetweenYmd(a: string, b: string): number {
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  return Math.abs(Date.UTC(ay, am - 1, ad) - Date.UTC(by, bm - 1, bd)) / 86_400_000;
}

/**
 * Parses an official Betashares Direct CSV transaction export into normalized
 * order and distribution events for a single portfolio account.
 */
export function parseBetasharesCsv(params: ParseBetasharesCsvParams): ParseBetasharesCsvResult {
  const accountKey = buildBetasharesAccountKey(
    params.accountName,
    params.accountType,
    params.accountKey,
  );
  const rows = parseCsvRows(params.csvText);
  if (rows.length < 2) {
    return {
      accountKey,
      accountName: params.accountName,
      accountType: params.accountType,
      orders: [],
      distributions: [],
      latestDate: null,
      skippedRows: 0,
    };
  }

  const headers = rows[0].map((h) => h.toLowerCase());
  const colIdx = (name: string): number => headers.findIndex((h) => h === name);

  const dateCol = colIdx('effective date');
  const typeCol = colIdx('activity type');
  const grossCol = colIdx('gross');
  const symbolCol = colIdx('symbol');
  const priceCol = colIdx('price');
  const qtyCol = colIdx('quantity');

  const orders: BetasharesOrderEvent[] = [];
  const rawDistributions: BetasharesDistributionEvent[] = [];
  const drpDatesByTicker = new Map<string, string[]>();
  let latestDate: string | null = null;
  let skippedRows = 0;

  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i];
    const effectiveDate = dateCol >= 0 ? parseDmyDate(row[dateCol] ?? '') : null;
    const activityType = (typeCol >= 0 ? row[typeCol] : '')?.trim() ?? '';
    const rawSymbol = (symbolCol >= 0 ? row[symbolCol] : '')?.trim() ?? '';
    const ticker = rawSymbol.replace(/:AU$/i, '').trim().toUpperCase();
    const gross = grossCol >= 0 ? parseMoney(row[grossCol]) : null;
    const price = priceCol >= 0 ? parseMoney(row[priceCol]) : null;
    const qty = qtyCol >= 0 ? parseNumber(row[qtyCol]) : null;

    if (effectiveDate && (!latestDate || effectiveDate > latestDate)) {
      latestDate = effectiveDate;
    }

    if (!effectiveDate || !ticker) {
      skippedRows += 1;
      continue;
    }

    const lowerType = activityType.toLowerCase();
    if (
      lowerType === 'buy' ||
      lowerType === 'sell' ||
      lowerType === 'distribution reinvestment' ||
      lowerType === 'securities transfer in' ||
      lowerType === 'securities transfer out'
    ) {
      const quantity = qty !== null ? Math.abs(qty) : 0;
      const avgPrice = price !== null ? Math.abs(price) : 0;
      if (quantity <= 0 || avgPrice <= 0) {
        skippedRows += 1;
        continue;
      }
      const totalCents =
        gross !== null && Math.abs(gross) > 0
          ? Math.round(Math.abs(gross) * 100)
          : Math.round(quantity * avgPrice * 100);
      if (totalCents <= 0) {
        skippedRows += 1;
        continue;
      }

      const side =
        lowerType === 'sell' || lowerType === 'securities transfer out' ? 'sell' : 'buy';
      const orderKind =
        lowerType === 'distribution reinvestment'
          ? 'drp'
          : lowerType.startsWith('securities transfer')
            ? 'transfer'
            : 'market';

      if (orderKind === 'drp') {
        const arr = drpDatesByTicker.get(ticker) ?? [];
        arr.push(effectiveDate);
        drpDatesByTicker.set(ticker, arr);
      }

      orders.push({
        id: `csv:${accountKey}:${i}:${effectiveDate}:${ticker}:${orderKind}:${side}`,
        accountKey,
        accountName: params.accountName,
        accountType: params.accountType,
        side,
        orderKind,
        ticker,
        etfName: `${ticker} ETF`,
        filledDate: effectiveDate,
        averagePriceAud: avgPrice,
        quantity,
        totalCents,
      });
    } else if (lowerType === 'distribution') {
      const amountCents = gross !== null ? Math.round(Math.abs(gross) * 100) : 0;
      if (amountCents <= 0) {
        skippedRows += 1;
        continue;
      }
      rawDistributions.push({
        id: `csv:${accountKey}:${i}:${effectiveDate}:${ticker}:dist`,
        accountKey,
        accountName: params.accountName,
        accountType: params.accountType,
        ticker,
        paidDate: effectiveDate,
        distributionPerUnitAud: 0,
        unitsHeld: 0,
        amountCents,
        reinvested: false,
      });
    } else {
      skippedRows += 1;
    }
  }

  const distributions = rawDistributions.map((d) => {
    const drpDates = drpDatesByTicker.get(d.ticker) ?? [];
    const reinvested = drpDates.some((dt) => daysBetweenYmd(dt, d.paidDate) <= 7);
    return { ...d, reinvested };
  });

  return {
    accountKey,
    accountName: params.accountName,
    accountType: params.accountType,
    orders,
    distributions,
    latestDate,
    skippedRows,
  };
}
