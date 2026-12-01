import type {
  BetasharesAccountType,
  BetasharesDistributionEvent,
  BetasharesOrderEvent,
  BetasharesOrderKind,
  BetasharesOrderSide,
  RawBetasharesEmailInput,
} from '../shared/types.js';

export interface ParsedBetasharesEmail {
  kind: 'order' | 'distribution' | 'unknown';
  orders: BetasharesOrderEvent[];
  distributions: BetasharesDistributionEvent[];
}

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const KNOWN_NON_TICKERS = new Set([
  'AUD',
  'ASX',
  'ETF',
  'DRP',
  'PDF',
  'ABN',
  'ACN',
  'AFSL',
  'GST',
  'TOTAL',
  'VALUE',
  'UNITS',
  'PRICE',
  'ORDER',
  'PAID',
  'DATE',
  'LOGO',
  'HI',
  'DEAR',
  'SUMMARY',
  'AMOUNT',
  'ACCOUNT',
  'HOLDING',
  'INCOME',
]);

function normalizeText(raw: string): string {
  return (raw || '')
    .replace(/\uFEFF|\u200B|\u200C|\u200D/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');
}

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'default';
}

function toTitleCase(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/\b([a-z])([a-z']*)/g, (_m, first: string, rest: string) => `${first.toUpperCase()}${rest}`)
    .replace(/\b(Pty|Ltd|ATF|ETF)\b/gi, (word) => {
      const upper = word.toUpperCase();
      if (upper === 'PTY') return 'Pty';
      if (upper === 'LTD') return 'Ltd';
      return upper;
    });
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function parseFallbackDateHeader(dateHeader?: string): string {
  if (dateHeader) {
    const isoMatch = dateHeader.match(/^(\d{4}-\d{2}-\d{2})/);
    if (isoMatch) return isoMatch[1];
    const parsedMs = Date.parse(dateHeader);
    if (Number.isFinite(parsedMs)) {
      const dt = new Date(parsedMs);
      return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
    }
  }
  const now = new Date();
  return `${now.getUTCFullYear()}-${pad2(now.getUTCMonth() + 1)}-${pad2(now.getUTCDate())}`;
}

function parseNumber(raw: string): number | null {
  const cleaned = raw.replace(/[$,\s]/g, '');
  const val = Number(cleaned);
  return Number.isFinite(val) ? val : null;
}

export function parseBetasharesAccountHeader(bodyText: string): {
  accountKey: string;
  accountName: string;
  accountType: BetasharesAccountType;
} {
  const normalized = normalizeText(bodyText);
  // Capture only the leading header paragraph before blank lines / Icon / Betashares links
  const headerMatch = normalized.match(
    /this email is for the (?:trust|kids) account[\s\S]*?(?=\n\s*\n|\bicon\b|\bbetashares\b|\(|$)/i,
  );
  const collapsed = collapseWhitespace(headerMatch ? headerMatch[0] : normalized);

  // Trust account: "This email is for the trust account for The Trustee for <NAME>"
  const trustMatch = collapsed.match(
    /this email is for the trust account for(?:\s+the trustee for)?\s+(.+?)(?:\.|(?:\s+(?:icon|betashares|hi|hello|dear|your|summary|order|we)\b)|$)/i,
  );
  if (trustMatch && trustMatch[1]?.trim()) {
    const cleanName = toTitleCase(trustMatch[1].replace(/[.,;:]+$/, '').trim());
    return {
      accountKey: `trust:${slugify(cleanName)}`,
      accountName: cleanName,
      accountType: 'trust',
    };
  }

  // Kids account: "This email is for the kids account held on behalf of <NAME>"
  const kidsMatch = collapsed.match(
    /this email is for the kids account held on behalf of\s+(.+?)(?:\.|(?:\s+(?:icon|betashares|hi|hello|dear|your|summary|order|we)\b)|$)/i,
  );
  if (kidsMatch && kidsMatch[1]?.trim()) {
    const baseName = toTitleCase(kidsMatch[1].replace(/[.,;:]+$/, '').trim()).replace(/\s*\(kids\)$/i, '');
    const accountName = `${baseName} (Kids)`;
    return {
      accountKey: `kids:${slugify(baseName)}`,
      accountName,
      accountType: 'kids',
    };
  }

  return {
    accountKey: 'personal',
    accountName: 'Personal',
    accountType: 'personal',
  };
}

function parseFilledDate(collapsedBody: string, dateHeader?: string): string {
  // e.g. "filled at Tuesday, 15 April 2026" or "filled at 15 Apr 2026" or "filled on 15 April 2026"
  const verboseMatch = collapsedBody.match(
    /filled\s+(?:at|on)\s+(?:[a-z]+,\s*)?(\d{1,2})\s+([a-z]+)\s+(\d{4})/i,
  );
  if (verboseMatch) {
    const day = Number(verboseMatch[1]);
    const month = MONTH_MAP[verboseMatch[2].toLowerCase()];
    const year = Number(verboseMatch[3]);
    if (month && day >= 1 && day <= 31 && year >= 2000) {
      return `${year}-${pad2(month)}-${pad2(day)}`;
    }
  }

  // e.g. "filled at 15/04/2026"
  const dmyMatch = collapsedBody.match(/filled\s+(?:at|on)\s+(?:[a-z]+,\s*)?(\d{1,2})\/(\d{1,2})\/(\d{4})/i);
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]);
    const year = Number(dmyMatch[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 2000) {
      return `${year}-${pad2(month)}-${pad2(day)}`;
    }
  }

  return parseFallbackDateHeader(dateHeader);
}

function parsePaidDate(collapsedBody: string, dateHeader?: string): string {
  const dmyMatch = collapsedBody.match(
    /distributions?\s+paid\s+on\s+(\d{1,2})\/(\d{1,2})\/(\d{4})/i,
  );
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]);
    const year = Number(dmyMatch[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 2000) {
      return `${year}-${pad2(month)}-${pad2(day)}`;
    }
  }

  const verboseMatch = collapsedBody.match(
    /(?:paid|payment)\s+on\s+(?:[a-z]+,\s*)?(\d{1,2})\s+([a-z]+)\s+(\d{4})/i,
  );
  if (verboseMatch) {
    const day = Number(verboseMatch[1]);
    const month = MONTH_MAP[verboseMatch[2].toLowerCase()];
    const year = Number(verboseMatch[3]);
    if (month && day >= 1 && day <= 31 && year >= 2000) {
      return `${year}-${pad2(month)}-${pad2(day)}`;
    }
  }

  return parseFallbackDateHeader(dateHeader);
}

function isLikelyTicker(token: string): boolean {
  const t = token.trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]{1,5}$/.test(t)) return false;
  if (KNOWN_NON_TICKERS.has(t)) return false;
  return true;
}

function parseFilledOrder(input: RawBetasharesEmailInput): BetasharesOrderEvent | null {
  const normalized = normalizeText(input.bodyText);
  const collapsed = collapseWhitespace(normalized);
  const subject = collapseWhitespace(input.subject || '');
  const combined = `${subject} ${collapsed}`;

  const account = parseBetasharesAccountHeader(normalized);

  // Extract ticker & ETF name from "<TICKER> Logo\n<TICKER>\n<ETF Name>" block
  let ticker: string | null = null;
  let etfName: string | null = null;

  const logoBlockMatch = normalized.match(
    /\b([A-Z0-9]{2,6})\s+Logo\s*\n+\s*([A-Z0-9]{2,6})\s*\n+\s*([^\n]+)/i,
  );
  if (logoBlockMatch) {
    const candidateTicker = logoBlockMatch[2].toUpperCase();
    if (isLikelyTicker(candidateTicker)) {
      ticker = candidateTicker;
      const candidateName = logoBlockMatch[3].trim();
      if (
        candidateName &&
        !/^(order id|average price|quantity|total|value|filled|status)/i.test(candidateName)
      ) {
        etfName = candidateName;
      }
    }
  }

  // Fallback ticker from subject or body: "order for <TICKER> has been filled"
  if (!ticker) {
    const subjTickerMatch = combined.match(/order\s+for\s+([A-Z0-9]{2,6})\s+has\s+been\s+filled/i);
    if (subjTickerMatch && isLikelyTicker(subjTickerMatch[1])) {
      ticker = subjTickerMatch[1].toUpperCase();
    }
  }
  if (!ticker) {
    const altMatch = combined.match(/\b(?:buy|sell)\s+order\s+(?:for|of)\s+([A-Z0-9]{2,6})\b/i);
    if (altMatch && isLikelyTicker(altMatch[1])) {
      ticker = altMatch[1].toUpperCase();
    }
  }

  if (!ticker) return null;

  // Average price, Quantity, Total/Value
  const avgPriceMatch = collapsed.match(/Average\s+price[:\s]+(?:A|AU)?\$?\s*([\d,]+(?:\.\d+)?)/i);
  const qtyMatch = collapsed.match(/Quantity[:\s]+([\d,]+(?:\.\d+)?)/i);
  const totalMatch = collapsed.match(/\b(?:Total|Value)(?:\s+amount)?[:\s]+(?:A|AU)?\$?\s*([\d,]+(?:\.\d+)?)/i);

  const averagePriceAud = avgPriceMatch ? parseNumber(avgPriceMatch[1]) : null;
  const quantity = qtyMatch ? parseNumber(qtyMatch[1]) : null;
  const totalAud = totalMatch ? parseNumber(totalMatch[1]) : null;

  if (averagePriceAud === null || quantity === null || averagePriceAud <= 0 || quantity <= 0) {
    return null;
  }

  const totalCents =
    totalAud !== null && totalAud > 0
      ? Math.round(totalAud * 100)
      : Math.round(averagePriceAud * quantity * 100);

  const orderIdMatch = collapsed.match(/Order\s+ID[:\s#]+([A-Za-z0-9_-]+)/i);
  const filledDate = parseFilledDate(collapsed, input.date);
  const id =
    orderIdMatch?.[1]?.trim() ||
    input.messageId?.trim() ||
    `${account.accountKey}:${filledDate}:${ticker}:${totalCents}:${quantity}`;

  const side: BetasharesOrderSide = /\bsell\s+order\b|\bsold\b/i.test(combined) ? 'sell' : 'buy';

  let orderKind: BetasharesOrderKind = 'market';
  if (/\b(drp|distribution\s+reinvestment|dividend\s+reinvestment|reinvestment\s+order)\b/i.test(combined)) {
    orderKind = 'drp';
  } else if (/\b(recurring|auto-?invest)\b/i.test(combined)) {
    orderKind = 'recurring';
  } else if (/\blimit\s+order\b/i.test(combined)) {
    orderKind = 'limit';
  }

  return {
    id,
    messageId: input.messageId?.trim() || undefined,
    accountKey: account.accountKey,
    accountName: account.accountName,
    accountType: account.accountType,
    side,
    orderKind,
    ticker,
    etfName: etfName || `${ticker} ETF`,
    filledDate,
    averagePriceAud,
    quantity,
    totalCents,
  };
}

function parseDistributionRows(
  normalizedBody: string,
  account: { accountKey: string; accountName: string; accountType: BetasharesAccountType },
  paidDate: string,
  reinvested: boolean,
  messageId?: string,
): BetasharesDistributionEvent[] {
  const results: BetasharesDistributionEvent[] = [];
  const seenTickers = new Set<string>();

  const addRow = (
    tickerRaw: string,
    distPerUnit: number,
    unitsHeld: number,
    amountAud: number,
    etfName?: string,
  ) => {
    const ticker = tickerRaw.toUpperCase();
    if (!isLikelyTicker(ticker)) return;
    if (seenTickers.has(ticker)) return;
    if (unitsHeld <= 0 || amountAud <= 0 || distPerUnit < 0) return;

    seenTickers.add(ticker);
    const amountCents = Math.round(amountAud * 100);
    const id = messageId
      ? `${messageId}:${ticker}`
      : `${account.accountKey}:${paidDate}:${ticker}:${amountCents}`;

    results.push({
      id,
      messageId: messageId || undefined,
      accountKey: account.accountKey,
      accountName: account.accountName,
      accountType: account.accountType,
      ticker,
      etfName: etfName?.trim() || undefined,
      paidDate,
      distributionPerUnitAud: distPerUnit,
      unitsHeld,
      amountCents,
      reinvested,
    });
  };

  const lines = normalizedBody
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  // Pass 1: Single-line table rows: "A200  $1.4523  120.5  $175.00" (or "A200  Betashares Australia 200 ETF  $1.4523  120.5  $175.00")
  const inlineRegex =
    /^([A-Z][A-Z0-9]{1,5})(?:\s+([A-Za-z][^$]+?))?\s+(?:A|AU)?\$\s*([\d,]+(?:\.\d+)?)\s+([\d,]+(?:\.\d+)?)\s*(?:units?)?\s+(?:A|AU)?\$\s*([\d,]+(?:\.\d+)?)$/i;

  for (const line of lines) {
    const m = line.match(inlineRegex);
    if (!m) continue;
    const distPerUnit = parseNumber(m[3]);
    const unitsHeld = parseNumber(m[4]);
    const amountAud = parseNumber(m[5]);
    if (distPerUnit !== null && unitsHeld !== null && amountAud !== null) {
      addRow(m[1], distPerUnit, unitsHeld, amountAud, m[2]);
    }
  }

  // Pass 2: Stacked multi-line rows (typical HTML-to-text email rendering):
  //   A200
  //   [Optional ETF Name]
  //   $1.4523
  //   120.5000
  //   $175.00
  const moneyLine = /^(?:A|AU)?\$\s*([\d,]+(?:\.\d+)?)$/i;
  const qtyLine = /^([\d,]+(?:\.\d+)?)(?:\s+units?)?$/i;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!/^[A-Z][A-Z0-9]{1,5}$/.test(line) || !isLikelyTicker(line)) continue;
    if (seenTickers.has(line.toUpperCase())) continue;

    // Look ahead up to 2 lines for optional ETF name before the 3 numeric cells
    let cursor = i + 1;
    let etfName: string | undefined;
    if (cursor < lines.length && !moneyLine.test(lines[cursor]) && !qtyLine.test(lines[cursor])) {
      // Could be ETF name (skip if it's a header or section delimiter)
      if (!/^(distribution|units|amount|total|summary|ticker|security|code)/i.test(lines[cursor])) {
        etfName = lines[cursor];
        cursor += 1;
      }
    }

    if (cursor + 2 >= lines.length) continue;
    const m1 = lines[cursor].match(moneyLine);
    const m2 = lines[cursor + 1].match(qtyLine);
    const m3 = lines[cursor + 2].match(moneyLine);

    if (m1 && m2 && m3) {
      const distPerUnit = parseNumber(m1[1]);
      const unitsHeld = parseNumber(m2[1]);
      const amountAud = parseNumber(m3[1]);
      if (distPerUnit !== null && unitsHeld !== null && amountAud !== null) {
        addRow(line, distPerUnit, unitsHeld, amountAud, etfName);
        i = cursor + 2;
      }
    }
  }

  // Pass 3: Labelled single-ETF distribution emails (e.g., "Ticker: A200 ... Distribution per unit: $1.23 ... Units held: 50 ... Total distribution: $61.50")
  if (results.length === 0) {
    const collapsed = collapseWhitespace(normalizedBody);
    const tickerM = collapsed.match(/\b(?:Ticker|ETF|Security|ASX\s+code)[:\s]+([A-Z][A-Z0-9]{1,5})\b/i);
    const dpuM = collapsed.match(/Distribution\s+per\s+unit[:\s]+(?:A|AU)?\$?\s*([\d,]+(?:\.\d+)?)/i);
    const unitsM = collapsed.match(/Units\s+held[:\s]+([\d,]+(?:\.\d+)?)/i);
    const amtM = collapsed.match(/(?:Total\s+distribution|Distribution\s+amount|Total\s+paid|Amount)[:\s]+(?:A|AU)?\$?\s*([\d,]+(?:\.\d+)?)/i);
    if (tickerM && dpuM && unitsM && amtM) {
      const dpu = parseNumber(dpuM[1]);
      const units = parseNumber(unitsM[1]);
      const amt = parseNumber(amtM[1]);
      if (dpu !== null && units !== null && amt !== null) {
        addRow(tickerM[1], dpu, units, amt);
      }
    }
  }

  return results;
}

export function parseBetasharesEmail(input: RawBetasharesEmailInput): ParsedBetasharesEmail {
  const from = (input.from || '').toLowerCase();
  const subject = collapseWhitespace(input.subject || '');
  const normalized = normalizeText(input.bodyText || '');
  const collapsed = collapseWhitespace(normalized);

  const isOrderEmail =
    from.includes('orders@notification.betashares.com.au') ||
    /order\s+for\s+[a-z0-9]{2,6}\s+has\s+been\s+filled/i.test(`${subject} ${collapsed}`) ||
    (/order\s+id/i.test(collapsed) && /average\s+price/i.test(collapsed) && /quantity/i.test(collapsed));

  if (isOrderEmail) {
    const order = parseFilledOrder(input);
    if (order) {
      return { kind: 'order', orders: [order], distributions: [] };
    }
  }

  const isDistributionEmail =
    from.includes('updates@account.betashares.com.au') ||
    /received\s+income|summary\s+of\s+distributions?\s+paid/i.test(`${subject} ${collapsed}`);

  if (isDistributionEmail) {
    const account = parseBetasharesAccountHeader(normalized);
    const paidDate = parsePaidDate(collapsed, input.date);
    const reinvested = /scheduled\s+for\s+reinvestment|reinvested|distribution\s+reinvestment/i.test(
      collapsed,
    );
    const distributions = parseDistributionRows(
      normalized,
      account,
      paidDate,
      reinvested,
      input.messageId?.trim() || undefined,
    );
    if (distributions.length > 0) {
      return { kind: 'distribution', orders: [], distributions };
    }
  }

  return { kind: 'unknown', orders: [], distributions: [] };
}
