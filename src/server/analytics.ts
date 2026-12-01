import type {
  AccountScope,
  AccountSummary,
  BetasharesPortfolioSummary,
  BillCadence,
  BillRadarDay,
  BillsAnalytics,
  CategoryBreakdownItem,
  DashboardSnapshot,
  DateRangePreset,
  EnrichedSaverSummary,
  HomeLoanAccountSummary,
  IncomeInterestBySaver,
  IncomeInterestTimeseriesBucket,
  IncomeOtherSource,
  IncomeSummary,
  IncomeWageSource,
  InflowKind,
  InvestmentContributionItem,
  InvestmentPlatformBreakdown,
  InvestmentsSection,
  InvestmentTimeseriesBucket,
  LeakCandidate,
  LeaksAnalytics,
  MerchantBreakdownItem,
  MicroSpendSummary,
  OverviewKpis,
  RecurringBillItem,
  SaverSummary,
  SavingsSection,
  SubCategoryBreakdownItem,
  TimeseriesBucket,
  TransactionRecord,
  TransactionsDrilldownInput,
  TransactionsDrilldownResult,
  TriageState,
  TriageStatus,
  WageCadence,
} from '../shared/types.js';
import type {
  RawUpAccount,
  RawUpCategory,
  RawUpSaver,
  RawUpTransaction,
  UpRawDataset,
} from './upClient.js';

const RANGE_DAYS: Record<DateRangePreset, number> = {
  '30d': 30,
  '3m': 90,
  '6m': 180,
  '12m': 365,
};

const PARENT_COLOR_HINTS: Record<string, string> = {
  'good-life': '#FF7A64',
  home: '#38BDF8',
  personal: '#A78BFA',
  transport: '#FBBF24',
  uncategorized: '#94A3B8',
};

const BILL_SAVER_REGEX =
  /bill|essential|rent|mortgage|utilit|insur|rego|tax|sub|council|rate|energy|power|water|internet|phone|rates|school|childcare|health/i;

const INVESTMENT_SAVER_REGEX = /invest/i;

export function isInvestmentTransaction(tx: TransactionRecord): boolean {
  return tx.categoryId === 'investments';
}

const PAYROLL_KEYWORD_REGEX =
  /\b(salary|wages?|payroll|pay\s*run|employment\s+hero|xero\s+pay|keypay|deputy)\b/i;

const NON_WAGE_INFLOW_REGEX =
  /refund|cashback|interest|dividend|distribution|vanguard|betashares|commsec|sharesight|\bato\b|australian taxation|medicare|centrelink|services australia|superannuation|^\$/i;

const PAYROLL_ELIGIBLE_TYPES = new Set([
  'Direct Credit',
  'Salary',
  'Osko Payment Received',
  'Payment Received',
]);

export function isInterestTransaction(tx: TransactionRecord): boolean {
  return tx.transactionType === 'Interest' || /^interest$/i.test((tx.description || '').trim());
}

function isExcludedFromWages(tx: TransactionRecord): boolean {
  if (isInterestTransaction(tx) || isInvestmentTransaction(tx)) return true;
  if (tx.transactionType === 'Refund') return true;
  const combined = `${tx.description || ''} ${tx.rawText || ''} ${tx.message || ''}`;
  return NON_WAGE_INFLOW_REGEX.test(combined);
}

function matchesPayrollKeywords(tx: TransactionRecord): boolean {
  const combined = `${tx.description || ''} ${tx.rawText || ''} ${tx.message || ''}`;
  return PAYROLL_KEYWORD_REGEX.test(combined);
}

function inferWageCadence(dates: string[]): WageCadence {
  if (dates.length < 2) return 'irregular';
  const uniqueDates = Array.from(new Set(dates)).sort();
  if (uniqueDates.length < 2) return 'irregular';
  const gaps: number[] = [];
  for (let i = 1; i < uniqueDates.length; i += 1) {
    const gap = diffDaysYmd(uniqueDates[i - 1], uniqueDates[i]);
    if (gap > 0) gaps.push(gap);
  }
  if (gaps.length === 0) return 'irregular';
  const medGap = median(gaps);
  if (medGap >= 5 && medGap <= 9.5) return 'weekly';
  if (medGap >= 11 && medGap <= 18) return 'fortnightly';
  if (medGap >= 24 && medGap <= 36) return 'monthly';
  return 'irregular';
}

function detectPayrollPayers(allScopedExternal: TransactionRecord[]): Map<string, WageCadence> {
  const inflows = allScopedExternal.filter((t) => t.amountCents > 0 && !isExcludedFromWages(t));
  if (inflows.length === 0) return new Map();

  const datesAll = allScopedExternal.map((t) => t.date).sort();
  const historySpanDays =
    datesAll.length >= 2 ? diffDaysYmd(datesAll[0], datesAll[datesAll.length - 1]) : 0;
  const minRecurringCount = historySpanDays < 45 ? 2 : 3;

  const byMerchant = new Map<string, TransactionRecord[]>();
  for (const tx of inflows) {
    const arr = byMerchant.get(tx.merchantKey);
    if (arr) arr.push(tx);
    else byMerchant.set(tx.merchantKey, [tx]);
  }

  const payers = new Map<string, WageCadence>();

  for (const [merchantKey, txs] of byMerchant.entries()) {
    const keywordHit = txs.some(matchesPayrollKeywords);
    if (keywordHit) {
      payers.set(merchantKey, inferWageCadence(txs.map((t) => t.date)));
      continue;
    }

    // Generic cadence-based payroll detection on Direct Credit / Salary inflows
    const directCredits = txs.filter(
      (t) => t.transactionType === 'Direct Credit' || t.transactionType === 'Salary',
    );
    if (directCredits.length < minRecurringCount) continue;

    // Collapse same-day entries by date
    const byDate = new Map<string, number>();
    for (const tx of directCredits) {
      byDate.set(tx.date, (byDate.get(tx.date) ?? 0) + tx.amountCents);
    }
    const sortedDates = Array.from(byDate.keys()).sort();
    if (sortedDates.length < minRecurringCount) continue;

    const gaps: number[] = [];
    for (let i = 1; i < sortedDates.length; i += 1) {
      const gap = diffDaysYmd(sortedDates[i - 1], sortedDates[i]);
      if (gap > 0) gaps.push(gap);
    }
    if (gaps.length === 0) continue;

    const medGap = median(gaps);
    const medAmount = median(Array.from(byDate.values()));
    if (medGap >= 5 && medGap <= 35 && medAmount >= 15000) {
      payers.set(merchantKey, inferWageCadence(sortedDates));
    }
  }

  return payers;
}

export function classifyInflowKind(
  tx: TransactionRecord,
  payrollPayers: Map<string, WageCadence>,
): InflowKind {
  if (isInterestTransaction(tx)) return 'interest';
  if (!isExcludedFromWages(tx)) {
    if (matchesPayrollKeywords(tx)) return 'wages';
    if (
      payrollPayers.has(tx.merchantKey) &&
      (!tx.transactionType || PAYROLL_ELIGIBLE_TYPES.has(tx.transactionType))
    ) {
      return 'wages';
    }
  }
  return 'other';
}

const INTERNAL_TRANSFER_TYPES = new Set([
  'Transfer',
  'Scheduled Transfer',
  'Auto Transfer',
  'Quick Save',
  'Round Up',
  'Forward',
  'Cover',
  'Redraw',
]);

const INTERNAL_TRANSFER_DESC_REGEX =
  /^(Transfer (to|from)|Cover (from|to)|Forward (to|from)|Redraw (to|from)|Auto Transfer|Quick save|Round Up|Final interest payment from)/i;

const BILL_FRIENDLY_CATEGORIES = new Set([
  'utilities',
  'internet',
  'mobile-phone',
  'rent-and-mortgage',
  'home-insurance-and-rates',
  'car-insurance-and-maintenance',
  'health-and-medical',
  'life-admin',
  'fitness-and-wellbeing',
  'tv-and-music',
  'games-and-software',
  'news-magazines-and-books',
  'investments',
  'education-and-student-loans',
  'child-care',
  'pets',
  'public-transport',
]);

const VARIABLE_RETAIL_CATEGORIES = new Set([
  'groceries',
  'restaurants-and-cafes',
  'takeaway',
  'pubs-and-bars',
  'booze',
  'fuel',
  'clothing-and-accessories',
  'department-stores',
  'parking',
  'taxis-and-share-cars',
  'hobbies',
  'gifts-and-charity',
  'events-and-gigs',
]);

const ESSENTIAL_NON_DISCRETIONARY_CATEGORIES = new Set([
  'utilities',
  'internet',
  'mobile-phone',
  'rent-and-mortgage',
  'home-insurance-and-rates',
  'car-insurance-and-maintenance',
  'health-and-medical',
  'child-care',
  'education-and-student-loans',
  'groceries',
  'life-admin',
]);

const DISCRETIONARY_SUB_CATEGORIES = new Set([
  'tv-and-music',
  'games-and-software',
  'news-magazines-and-books',
  'fitness-and-wellbeing',
  'hobbies',
  'technology',
]);

const CONVENIENCE_DRAIN_CATEGORIES: Record<
  string,
  { label: string; defaultReductionPct: number; reason: string }
> = {
  takeaway: {
    label: 'Takeaway & Food Delivery',
    defaultReductionPct: 45,
    reason: 'High-frequency takeaway & delivery orders add delivery fees and markup over home cooking.',
  },
  'restaurants-and-cafes': {
    label: 'Cafes, Coffee & Dining Out',
    defaultReductionPct: 35,
    reason: 'Frequent cafe runs and dining out compound rapidly into a major annual outflow.',
  },
  'pubs-and-bars': {
    label: 'Pubs & Bars',
    defaultReductionPct: 40,
    reason: 'Discretionary bar and pub spend that can be trimmed without impacting essentials.',
  },
  booze: {
    label: 'Alcohol & Bottle Shops',
    defaultReductionPct: 40,
    reason: 'Recurring discretionary alcohol purchases.',
  },
  'taxis-and-share-cars': {
    label: 'Rideshare & Taxis',
    defaultReductionPct: 45,
    reason: 'Convenience rideshare trips often replaceable by transit or planned trips.',
  },
  'events-and-gigs': {
    label: 'Events & Entertainment',
    defaultReductionPct: 30,
    reason: 'Discretionary entertainment & ticketing spend.',
  },
  'lottery-and-gambling': {
    label: 'Lottery & Betting',
    defaultReductionPct: 80,
    reason: 'Avoidable discretionary gambling/lottery spend.',
  },
  'tobacco-and-vaping': {
    label: 'Tobacco & Vaping',
    defaultReductionPct: 75,
    reason: 'High-cost recurring discretionary habit.',
  },
};

const OVERLAP_CLUSTERS: Array<{ id: string; label: string; pattern: RegExp }> = [
  {
    id: 'streaming-video',
    label: 'Video Streaming Services',
    pattern: /netflix|disney|stan\b|binge|prime video|apple tv|paramount|kayo|foxtel|youtube|crunchyroll|hayu|mubi/i,
  },
  {
    id: 'music-audio',
    label: 'Music & Audio Subscriptions',
    pattern: /spotify|apple music|audible|tidal|deezer|soundcloud|pocket casts/i,
  },
  {
    id: 'ai-dev-saas',
    label: 'AI & Software Subscriptions',
    pattern: /openai|chatgpt|claude|anthropic|cursor|github|copilot|notion|figma|adobe|canva|linear|vercel|midjourney|perplexity|google one|gemini/i,
  },
  {
    id: 'cloud-storage',
    label: 'Cloud Storage & Backup',
    pattern: /icloud|dropbox|google one|onedrive|backblaze|1password|bitwarden/i,
  },
  {
    id: 'fitness',
    label: 'Fitness & Training Memberships',
    pattern: /gym|fitness|strava|peloton|whoop|f45|anytime|jetts|virgin active|goodlife|pilates|runna|zwift/i,
  },
];

const SUBSCRIPTION_MERCHANT_HINT =
  /netflix|spotify|disney|apple\.com|apple one|icloud|youtube|amazon prime|prime video|openai|chatgpt|anthropic|claude|github|google one|dropbox|adobe|canva|strava|kayo|binge|stan|audible|microsoft 365|1password|cloudflare|vercel|patreon|substack|nytimes|afr|guardian|membership|subscription/i;

export function formatIsoDate(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseYmdToUtcMs(ymd: string): number {
  const [y, m, d] = ymd.split('-').map(Number);
  return Date.UTC(y, (m || 1) - 1, d || 1);
}

export function addDaysYmd(ymd: string, days: number): string {
  const ms = parseYmdToUtcMs(ymd) + days * 86_400_000;
  return formatIsoDate(new Date(ms));
}

export function addMonthsYmd(ymd: string, months: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const targetMonthIndex = (m - 1) + months;
  const targetYear = y + Math.floor(targetMonthIndex / 12);
  const targetMonth = ((targetMonthIndex % 12) + 12) % 12;
  const maxDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(d, maxDay);
  return formatIsoDate(new Date(Date.UTC(targetYear, targetMonth, clampedDay)));
}

export function diffDaysYmd(a: string, b: string): number {
  return Math.round((parseYmdToUtcMs(b) - parseYmdToUtcMs(a)) / 86_400_000);
}

export function getTodayLocalYmd(now: Date = new Date()): string {
  // Format in Australia/Brisbane (UTC+10) or Sydney if Intl supports it, falling back to UTC+10
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Australia/Sydney',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // Fallback below
  }
  return formatIsoDate(new Date(now.getTime() + 10 * 3600 * 1000));
}

export function normalizeMerchant(description: string): string {
  let s = (description || '').trim();
  // Strip common payment processor prefixes
  s = s.replace(/^(sq\s*\*|sp\s+|pp\s*\*|paypal\s*\*|ls\s+|zlr\*|fsp\*|eftpos\s+|visa\s+|direct debit\s+|bpay\s+)/i, '');
  // Keep Uber Eats distinct from Uber
  s = s.replace(/^uber\s*\*?\s*eats.*/i, 'uber eats');
  s = s.replace(/^uber\s*\*?\s*trip.*/i, 'uber');
  // Strip trailing AU states, store IDs, long digits, Pty Ltd
  s = s.replace(/\b(pty\s*ltd|pty|ltd|limited|australia|aust|aus)\b/gi, '');
  s = s.replace(/\b(nsw|qld|vic|wa|sa|tas|act|nt)\b\s*\d*$/i, '');
  s = s.replace(/[#*]\s*\d+.*$/g, '');
  s = s.replace(/\b\d{4,}\b/g, '');
  s = s.replace(/[^a-z0-9&+\s]/gi, ' ');
  s = s.replace(/\s+/g, ' ').trim().toLowerCase();
  if (!s) {
    return (description || 'unknown').trim().toLowerCase();
  }
  return s;
}

export function isInternalTransfer(tx: RawUpTransaction): boolean {
  if (tx.relationships?.transferAccount?.data) return true;
  if (tx.attributes.transactionType && INTERNAL_TRANSFER_TYPES.has(tx.attributes.transactionType)) {
    return true;
  }
  if (INTERNAL_TRANSFER_DESC_REGEX.test(tx.attributes.description || '')) {
    return true;
  }
  return false;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((acc, v) => acc + v, 0) / values.length;
}

function stdDev(values: number[]): number {
  if (values.length < 2) return 0;
  const avg = mean(values);
  const variance = values.reduce((acc, v) => acc + (v - avg) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

function roundPct(val: number): number {
  return Math.round(val * 10) / 10;
}

function cadenceToMonthlyMultiplier(cadence: BillCadence): number {
  switch (cadence) {
    case 'weekly':
      return 52 / 12;
    case 'fortnightly':
      return 26 / 12;
    case 'monthly':
      return 1;
    case 'quarterly':
      return 1 / 3;
    case 'annual':
      return 1 / 12;
  }
}

function cadenceToDays(cadence: BillCadence): number {
  switch (cadence) {
    case 'weekly':
      return 7;
    case 'fortnightly':
      return 14;
    case 'monthly':
      return 30;
    case 'quarterly':
      return 91;
    case 'annual':
      return 365;
  }
}

function formatShortDayLabel(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, 1));
  return dt.toLocaleDateString('en-AU', { month: 'short', year: '2-digit', timeZone: 'UTC' });
}

export function normalizeTransactions(dataset: UpRawDataset): TransactionRecord[] {
  const accountMap = new Map<string, RawUpAccount>();
  for (const acc of dataset.accounts) {
    accountMap.set(acc.id, acc);
  }

  const categoryMap = new Map<string, RawUpCategory>();
  for (const cat of dataset.categories) {
    categoryMap.set(cat.id, cat);
  }

  return dataset.transactions.map((tx) => {
    const accountId = tx.relationships?.account?.data?.id ?? '';
    const account = accountMap.get(accountId);
    const categoryId = tx.relationships?.category?.data?.id ?? null;
    const category = categoryId ? categoryMap.get(categoryId) : undefined;
    const parentCategoryId =
      tx.relationships?.parentCategory?.data?.id ??
      category?.relationships?.parent?.data?.id ??
      null;
    const parentCategory = parentCategoryId ? categoryMap.get(parentCategoryId) : undefined;

    const amountCents = tx.attributes.amount.valueInBaseUnits;
    const createdAt = tx.attributes.createdAt;
    const date = createdAt.slice(0, 10);

    return {
      id: tx.id,
      createdAt,
      settledAt: tx.attributes.settledAt,
      date,
      status: tx.attributes.status,
      description: tx.attributes.description,
      merchantKey: normalizeMerchant(tx.attributes.description),
      rawText: tx.attributes.rawText,
      message: tx.attributes.message,
      amountCents,
      absAmountCents: Math.abs(amountCents),
      currency: tx.attributes.amount.currencyCode || 'AUD',
      accountId,
      accountName: account?.attributes.displayName ?? 'Up Account',
      ownershipType: account?.attributes.ownershipType ?? 'INDIVIDUAL',
      categoryId,
      categoryName: category?.attributes.name ?? 'Uncategorized',
      parentCategoryId,
      parentCategoryName: parentCategory?.attributes.name ?? (category ? category.attributes.name : 'Uncategorized'),
      transactionType: tx.attributes.transactionType,
      isInternalTransfer: isInternalTransfer(tx),
      tags: (tx.relationships?.tags?.data ?? []).map((t) => t.id),
      deepLinkURL: tx.attributes.deepLinkURL ?? null,
    };
  });
}

export function filterByAccountScope(
  transactions: TransactionRecord[],
  scope: AccountScope,
): TransactionRecord[] {
  if (!scope || scope === 'all') return transactions;
  if (scope === 'personal') {
    return transactions.filter((t) => t.ownershipType === 'INDIVIDUAL');
  }
  if (scope === 'joint') {
    return transactions.filter((t) => t.ownershipType === 'JOINT');
  }
  return transactions.filter((t) => t.accountId === scope);
}

function buildBalancesSummary(
  accounts: RawUpAccount[],
  savers: RawUpSaver[],
  scope: AccountScope,
): DashboardSnapshot['balances'] {
  const transactional = accounts.filter((a) => a.attributes.accountType === 'TRANSACTIONAL');
  const personalTransactionalCents = transactional
    .filter((a) => a.attributes.ownershipType === 'INDIVIDUAL')
    .reduce((sum, a) => sum + a.attributes.balance.valueInBaseUnits, 0);
  const jointTransactionalCents = transactional
    .filter((a) => a.attributes.ownershipType === 'JOINT')
    .reduce((sum, a) => sum + a.attributes.balance.valueInBaseUnits, 0);

  let transactionalTotalCents = personalTransactionalCents + jointTransactionalCents;
  if (scope === 'personal') transactionalTotalCents = personalTransactionalCents;
  else if (scope === 'joint') transactionalTotalCents = jointTransactionalCents;
  else if (scope !== 'all') {
    transactionalTotalCents = transactional
      .filter((a) => a.id === scope)
      .reduce((sum, a) => sum + a.attributes.balance.valueInBaseUnits, 0);
  }

  const saverScoped = savers.filter((s) => {
    if (scope === 'personal') return s.attributes.ownershipType === 'INDIVIDUAL';
    if (scope === 'joint') return s.attributes.ownershipType === 'JOINT';
    return true;
  });

  const saverSummaries: SaverSummary[] = saverScoped.map((s) => {
    const name = s.attributes.saverInfo?.name || 'Saver';
    const balanceCents = s.attributes.balance.valueInBaseUnits;
    const goalAmountCents = s.attributes.saverInfo?.goalAmount?.valueInBaseUnits ?? null;
    const progressPct =
      goalAmountCents && goalAmountCents > 0
        ? Math.min(100, roundPct((balanceCents / goalAmountCents) * 100))
        : null;
    const isBillBuffer = Boolean(s.attributes.essentialsInfo) || BILL_SAVER_REGEX.test(name);
    return {
      id: s.id,
      accountId: s.relationships?.account?.data?.id ?? '',
      name,
      ownershipType: s.attributes.ownershipType,
      balanceCents,
      goalAmountCents,
      progressPct,
      locked: Boolean(s.attributes.saverInfo?.locked),
      isBillBuffer,
    };
  });

  const saverTotalCents = saverSummaries.reduce((sum, s) => sum + s.balanceCents, 0);
  const billSaversTotalCents = saverSummaries
    .filter((s) => s.isBillBuffer)
    .reduce((sum, s) => sum + s.balanceCents, 0);

  const sortedSavers = [...saverSummaries].sort((a, b) => b.balanceCents - a.balanceCents);
  const billOnes = sortedSavers.filter((s) => s.isBillBuffer && s.balanceCents > 0);
  const nonBillOnes = sortedSavers.filter((s) => !s.isBillBuffer && s.balanceCents > 0);
  const topSavers = [...billOnes.slice(0, 6), ...nonBillOnes.slice(0, 6)]
    .sort((a, b) => b.balanceCents - a.balanceCents)
    .slice(0, 10);

  return {
    transactionalTotalCents,
    personalTransactionalCents,
    jointTransactionalCents,
    saverTotalCents,
    billSaversTotalCents,
    totalLiquidCents: transactionalTotalCents + saverTotalCents,
    topSavers,
  };
}

function buildTimeseries(
  inRangeExternal: TransactionRecord[],
  range: DateRangePreset,
  rangeStart: string,
  rangeEnd: string,
): TimeseriesBucket[] {
  const map = new Map<string, TimeseriesBucket>();

  if (range === '30d') {
    let cursor = rangeStart;
    while (cursor <= rangeEnd) {
      map.set(cursor, {
        key: cursor,
        label: formatShortDayLabel(cursor),
        periodStart: cursor,
        periodEnd: cursor,
        spendCents: 0,
        inflowCents: 0,
        netCents: 0,
        transactionCount: 0,
        granularity: 'day',
      });
      cursor = addDaysYmd(cursor, 1);
    }
    for (const tx of inRangeExternal) {
      const bucket = map.get(tx.date);
      if (!bucket) continue;
      if (tx.amountCents < 0) {
        bucket.spendCents += tx.absAmountCents;
        bucket.transactionCount += 1;
      } else {
        bucket.inflowCents += tx.amountCents;
      }
      bucket.netCents = bucket.inflowCents - bucket.spendCents;
    }
    return Array.from(map.values());
  }

  if (range === '3m') {
    // Weekly buckets starting on Monday
    const weekStartFor = (ymd: string): string => {
      const dt = new Date(parseYmdToUtcMs(ymd));
      const dow = dt.getUTCDay(); // 0=Sun..6=Sat
      const diffToMon = dow === 0 ? -6 : 1 - dow;
      return addDaysYmd(ymd, diffToMon);
    };

    let cursor = weekStartFor(rangeStart);
    while (cursor <= rangeEnd) {
      const end = addDaysYmd(cursor, 6);
      map.set(cursor, {
        key: cursor,
        label: formatShortDayLabel(cursor),
        periodStart: cursor,
        periodEnd: end > rangeEnd ? rangeEnd : end,
        spendCents: 0,
        inflowCents: 0,
        netCents: 0,
        transactionCount: 0,
        granularity: 'week',
      });
      cursor = addDaysYmd(cursor, 7);
    }

    for (const tx of inRangeExternal) {
      const wk = weekStartFor(tx.date);
      const bucket = map.get(wk);
      if (!bucket) continue;
      if (tx.amountCents < 0) {
        bucket.spendCents += tx.absAmountCents;
        bucket.transactionCount += 1;
      } else {
        bucket.inflowCents += tx.amountCents;
      }
      bucket.netCents = bucket.inflowCents - bucket.spendCents;
    }
    return Array.from(map.values());
  }

  // Monthly buckets for 6m and 12m
  const startYm = rangeStart.slice(0, 7);
  const endYm = rangeEnd.slice(0, 7);
  let [y, m] = startYm.split('-').map(Number);
  while (true) {
    const ym = `${y}-${String(m).padStart(2, '0')}`;
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    map.set(ym, {
      key: ym,
      label: formatMonthLabel(ym),
      periodStart: `${ym}-01`,
      periodEnd: `${ym}-${String(lastDay).padStart(2, '0')}`,
      spendCents: 0,
      inflowCents: 0,
      netCents: 0,
      transactionCount: 0,
      granularity: 'month',
    });
    if (ym >= endYm) break;
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }

  for (const tx of inRangeExternal) {
    const ym = tx.date.slice(0, 7);
    const bucket = map.get(ym);
    if (!bucket) continue;
    if (tx.amountCents < 0) {
      bucket.spendCents += tx.absAmountCents;
      bucket.transactionCount += 1;
    } else {
      bucket.inflowCents += tx.amountCents;
    }
    bucket.netCents = bucket.inflowCents - bucket.spendCents;
  }
  return Array.from(map.values());
}

function buildCategoriesBreakdown(
  inRangeSpend: TransactionRecord[],
  comparisonCurrentSpend: TransactionRecord[],
  comparisonPriorSpend: TransactionRecord[],
  totalSpendCents: number,
): CategoryBreakdownItem[] {
  const curCompByParent = new Map<string, number>();
  for (const tx of comparisonCurrentSpend) {
    const pid = tx.parentCategoryId || 'uncategorized';
    curCompByParent.set(pid, (curCompByParent.get(pid) ?? 0) + tx.absAmountCents);
  }

  const prevByParent = new Map<string, number>();
  for (const tx of comparisonPriorSpend) {
    const pid = tx.parentCategoryId || 'uncategorized';
    prevByParent.set(pid, (prevByParent.get(pid) ?? 0) + tx.absAmountCents);
  }

  const parents = new Map<
    string,
    {
      id: string;
      name: string;
      spendCents: number;
      transactionCount: number;
      children: Map<string, { id: string; name: string; spendCents: number; transactionCount: number }>;
    }
  >();

  for (const tx of inRangeSpend) {
    const pid = tx.parentCategoryId || 'uncategorized';
    const pname = tx.parentCategoryName || 'Uncategorized';
    let p = parents.get(pid);
    if (!p) {
      p = { id: pid, name: pname, spendCents: 0, transactionCount: 0, children: new Map() };
      parents.set(pid, p);
    }
    p.spendCents += tx.absAmountCents;
    p.transactionCount += 1;

    const cid = tx.categoryId || 'uncategorized';
    const cname = tx.categoryName || 'Uncategorized';
    let c = p.children.get(cid);
    if (!c) {
      c = { id: cid, name: cname, spendCents: 0, transactionCount: 0 };
      p.children.set(cid, c);
    }
    c.spendCents += tx.absAmountCents;
    c.transactionCount += 1;
  }

  return Array.from(parents.values())
    .sort((a, b) => b.spendCents - a.spendCents)
    .map((p) => {
      const prev = prevByParent.get(p.id) ?? null;
      const curComp = curCompByParent.get(p.id) ?? 0;
      const rawChange =
        prev !== null && prev >= 2500 ? roundPct(((curComp - prev) / prev) * 100) : null;
      const changePct = rawChange !== null && Math.abs(rawChange) <= 999 ? rawChange : null;

      const children: SubCategoryBreakdownItem[] = Array.from(p.children.values())
        .sort((a, b) => b.spendCents - a.spendCents)
        .map((c) => ({
          id: c.id,
          name: c.name,
          parentId: p.id,
          spendCents: c.spendCents,
          sharePct: totalSpendCents > 0 ? roundPct((c.spendCents / totalSpendCents) * 100) : 0,
          transactionCount: c.transactionCount,
        }));

      return {
        id: p.id,
        name: p.name,
        spendCents: p.spendCents,
        sharePct: totalSpendCents > 0 ? roundPct((p.spendCents / totalSpendCents) * 100) : 0,
        transactionCount: p.transactionCount,
        prevPeriodSpendCents: prev,
        changePct,
        colorHint: PARENT_COLOR_HINTS[p.id] || '#64748B',
        children,
      };
    });
}

function pickCanonicalDisplayName(txs: TransactionRecord[]): string {
  const counts = new Map<string, number>();
  for (const tx of txs) {
    const d = tx.description.trim();
    counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  let best = txs[0]?.description || 'Unknown';
  let bestCount = -1;
  for (const [name, count] of counts.entries()) {
    if (count > bestCount || (count === bestCount && name.length < best.length)) {
      best = name;
      bestCount = count;
    }
  }
  return best;
}

function buildTopMerchants(
  inRangeSpend: TransactionRecord[],
  comparisonCurrentSpend: TransactionRecord[],
  comparisonPriorSpend: TransactionRecord[],
  totalSpendCents: number,
): MerchantBreakdownItem[] {
  const curCompByMerchant = new Map<string, number>();
  for (const tx of comparisonCurrentSpend) {
    curCompByMerchant.set(tx.merchantKey, (curCompByMerchant.get(tx.merchantKey) ?? 0) + tx.absAmountCents);
  }

  const prevByMerchant = new Map<string, number>();
  for (const tx of comparisonPriorSpend) {
    prevByMerchant.set(tx.merchantKey, (prevByMerchant.get(tx.merchantKey) ?? 0) + tx.absAmountCents);
  }

  const grouped = new Map<string, TransactionRecord[]>();
  for (const tx of inRangeSpend) {
    const arr = grouped.get(tx.merchantKey);
    if (arr) arr.push(tx);
    else grouped.set(tx.merchantKey, [tx]);
  }

  const items: MerchantBreakdownItem[] = [];
  for (const [merchantKey, txs] of grouped.entries()) {
    const spendCents = txs.reduce((s, t) => s + t.absAmountCents, 0);
    const prev = prevByMerchant.get(merchantKey) ?? 0;
    const curComp = curCompByMerchant.get(merchantKey) ?? 0;
    const rawTrend = prev >= 2500 ? roundPct(((curComp - prev) / prev) * 100) : null;
    const trendPct = rawTrend !== null && Math.abs(rawTrend) <= 999 ? rawTrend : null;
    const latest = txs.reduce((a, b) => (a.date > b.date ? a : b));
    items.push({
      merchantKey,
      displayName: pickCanonicalDisplayName(txs),
      categoryId: latest.categoryId,
      categoryName: latest.categoryName,
      parentCategoryId: latest.parentCategoryId,
      spendCents,
      transactionCount: txs.length,
      avgTicketCents: Math.round(spendCents / txs.length),
      lastSeenAt: latest.date,
      sharePct: totalSpendCents > 0 ? roundPct((spendCents / totalSpendCents) * 100) : 0,
      trendPct,
    });
  }

  return items.sort((a, b) => b.spendCents - a.spendCents).slice(0, 20);
}

function classifyCadence(medianGapDays: number): { cadence: BillCadence; nominalDays: number; tolerance: number } | null {
  if (medianGapDays >= 5.5 && medianGapDays <= 9) {
    return { cadence: 'weekly', nominalDays: 7, tolerance: 2.5 };
  }
  if (medianGapDays >= 11.5 && medianGapDays <= 17.5) {
    return { cadence: 'fortnightly', nominalDays: 14, tolerance: 3.5 };
  }
  if (medianGapDays >= 24 && medianGapDays <= 37) {
    return { cadence: 'monthly', nominalDays: 30.44, tolerance: 6 };
  }
  if (medianGapDays >= 78 && medianGapDays <= 106) {
    return { cadence: 'quarterly', nominalDays: 91.3, tolerance: 14 };
  }
  if (medianGapDays >= 335 && medianGapDays <= 395) {
    return { cadence: 'annual', nominalDays: 365, tolerance: 25 };
  }
  return null;
}

function projectNextDueDate(lastPaidAt: string, cadence: BillCadence, todayYmd: string): string {
  let candidate = lastPaidAt;
  const step = (ymd: string): string => {
    switch (cadence) {
      case 'weekly':
        return addDaysYmd(ymd, 7);
      case 'fortnightly':
        return addDaysYmd(ymd, 14);
      case 'monthly':
        return addMonthsYmd(ymd, 1);
      case 'quarterly':
        return addMonthsYmd(ymd, 3);
      case 'annual':
        return addMonthsYmd(ymd, 12);
    }
  };

  candidate = step(candidate);
  // Allow showing items up to 2 days overdue; advance older projected dates to next upcoming cycle
  const minShowDate = addDaysYmd(todayYmd, -2);
  let guard = 0;
  while (candidate < minShowDate && guard < 60) {
    candidate = step(candidate);
    guard += 1;
  }
  return candidate;
}

export function detectRecurringBills(
  allScopedSpend: TransactionRecord[],
  todayYmd: string,
  triageState: TriageState,
  liquidBufferCents: number,
): BillsAnalytics {
  const byMerchant = new Map<string, TransactionRecord[]>();
  for (const tx of allScopedSpend) {
    const arr = byMerchant.get(tx.merchantKey);
    if (arr) arr.push(tx);
    else byMerchant.set(tx.merchantKey, [tx]);
  }

  const detected: RecurringBillItem[] = [];

  for (const [merchantKey, rawTxs] of byMerchant.entries()) {
    if (rawTxs.length < 2) continue;

    // Sort oldest -> newest and collapse same-day charges (e.g. split billing)
    const sorted = [...rawTxs].sort((a, b) => a.date.localeCompare(b.date));
    const dailyCharges: Array<{ date: string; amountCents: number; tx: TransactionRecord }> = [];
    for (const tx of sorted) {
      const prev = dailyCharges[dailyCharges.length - 1];
      if (prev && prev.date === tx.date) {
        prev.amountCents += tx.absAmountCents;
      } else {
        dailyCharges.push({ date: tx.date, amountCents: tx.absAmountCents, tx });
      }
    }

    if (dailyCharges.length < 2) continue;

    const gaps: number[] = [];
    for (let i = 1; i < dailyCharges.length; i += 1) {
      const gap = diffDaysYmd(dailyCharges[i - 1].date, dailyCharges[i].date);
      if (gap > 0) gaps.push(gap);
    }
    if (gaps.length === 0) continue;

    const medGap = median(gaps);
    const cadenceMatch = classifyCadence(medGap);
    if (!cadenceMatch) continue;

    const { cadence, nominalDays, tolerance } = cadenceMatch;

    // Weekly/fortnightly require at least 3 distinct occurrences to avoid coincidence
    if ((cadence === 'weekly' || cadence === 'fortnightly') && dailyCharges.length < 3) {
      continue;
    }

    // Regularity check: fraction of gaps near the nominal cadence
    const matchingGaps = gaps.filter((g) => Math.abs(g - nominalDays) <= tolerance).length;
    const regularity = matchingGaps / gaps.length;
    if (regularity < 0.55) continue;

    const amounts = dailyCharges.map((c) => c.amountCents);
    const medAmount = median(amounts);
    if (medAmount < 150) continue; // Ignore tiny sub-$1.50 fees/holds

    const cv = medAmount > 0 ? stdDev(amounts) / medAmount : 1;
    const latest = dailyCharges[dailyCharges.length - 1];
    const displayName = pickCanonicalDisplayName(sorted);
    const catId = latest.tx.categoryId;

    const isBillCategory = Boolean(catId && BILL_FRIENDLY_CATEGORIES.has(catId));
    const isSubHint = SUBSCRIPTION_MERCHANT_HINT.test(displayName);
    const isDirectDebit = /direct debit|bpay/i.test(latest.tx.transactionType || '');
    const isVariableRetail = Boolean(catId && VARIABLE_RETAIL_CATEGORIES.has(catId));

    // Exclude variable retail (coffee, groceries, pubs) unless fixed-price recurring subscription
    if (isVariableRetail && !isSubHint && !isDirectDebit) {
      if (cv > 0.08 || nominalDays < 14) continue;
    }

    // For uncategorized or general merchants, require strong amount consistency or direct debit / subscription hint
    if (!isBillCategory && !isSubHint && !isDirectDebit && cv > 0.25) {
      continue;
    }

    // Freshness check: must not be stale/abandoned
    const daysSinceLast = diffDaysYmd(latest.date, todayYmd);
    const maxStaleDays = cadence === 'annual' ? 400 : Math.max(nominalDays * 2.2, 50);
    if (daysSinceLast > maxStaleDays) continue;

    // Confidence score (0..1)
    let confidence = 0.35;
    confidence += regularity * 0.28;
    confidence += Math.max(0, 1 - Math.min(cv, 1)) * 0.2;
    confidence += Math.min(dailyCharges.length, 6) * 0.025;
    if (isBillCategory || isSubHint || isDirectDebit) confidence += 0.1;
    confidence = Math.min(0.99, Math.round(confidence * 100) / 100);

    if (confidence < 0.58) continue;

    const priorAmounts = amounts.slice(0, -1);
    const baselineAmount = priorAmounts.length > 0 ? median(priorAmounts) : latest.amountCents;
    const priceChangePct =
      priorAmounts.length > 0 && baselineAmount > 0
        ? roundPct(((latest.amountCents - baselineAmount) / baselineAmount) * 100)
        : null;

    let priceTrend: 'up' | 'down' | 'flat' = 'flat';
    if (priceChangePct !== null && priceChangePct >= 5 && latest.amountCents - baselineAmount >= 100) {
      priceTrend = 'up';
    } else if (priceChangePct !== null && priceChangePct <= -5 && baselineAmount - latest.amountCents >= 100) {
      priceTrend = 'down';
    }

    const expectedAmountCents = Math.round(
      cv <= 0.12 ? latest.amountCents : median(amounts.slice(-3)),
    );
    const monthlyEquivalentCents = Math.round(expectedAmountCents * cadenceToMonthlyMultiplier(cadence));
    const annualEquivalentCents = monthlyEquivalentCents * 12;
    const nextDueAt = projectNextDueDate(latest.date, cadence, todayYmd);
    const daysUntilDue = diffDaysYmd(todayYmd, nextDueAt);

    const id = `bill:${merchantKey}`;
    const override = triageState.overrides[id];
    const triageStatus: TriageStatus = override?.status ?? 'default';

    detected.push({
      id,
      merchantKey,
      displayName,
      categoryId: latest.tx.categoryId,
      categoryName: latest.tx.categoryName,
      accountName: latest.tx.accountName,
      cadence,
      cadenceDays: cadenceToDays(cadence),
      expectedAmountCents,
      latestAmountCents: latest.amountCents,
      monthlyEquivalentCents,
      annualEquivalentCents,
      confidence,
      occurrences: dailyCharges.length,
      lastPaidAt: latest.date,
      nextDueAt,
      daysUntilDue,
      priceChangePct,
      priceTrend,
      triageStatus,
      note: override?.note,
      recentCharges: dailyCharges.slice(-6).map((c) => ({ date: c.date, amountCents: c.amountCents })),
    });
  }

  // Merge user-defined custom bill reminders
  for (const custom of triageState.customBills) {
    const id = `custom:${custom.id}`;
    const override = triageState.overrides[id];
    const triageStatus: TriageStatus = override?.status ?? 'essential';
    const monthlyEquivalentCents = Math.round(custom.amountCents * cadenceToMonthlyMultiplier(custom.cadence));
    const daysUntilDue = diffDaysYmd(todayYmd, custom.nextDueAt);
    detected.push({
      id,
      merchantKey: normalizeMerchant(custom.displayName),
      displayName: custom.displayName,
      categoryId: null,
      categoryName: custom.categoryName || 'Custom Bill',
      accountName: 'Custom Reminder',
      cadence: custom.cadence,
      cadenceDays: cadenceToDays(custom.cadence),
      expectedAmountCents: custom.amountCents,
      latestAmountCents: custom.amountCents,
      monthlyEquivalentCents,
      annualEquivalentCents: monthlyEquivalentCents * 12,
      confidence: 1,
      occurrences: 1,
      lastPaidAt: custom.nextDueAt,
      nextDueAt: custom.nextDueAt,
      daysUntilDue,
      priceChangePct: null,
      priceTrend: 'flat',
      triageStatus,
      note: custom.note || override?.note,
      isCustom: true,
      recentCharges: [],
    });
  }

  // Sort by soonest due date first
  detected.sort((a, b) => a.daysUntilDue - b.daysUntilDue || b.expectedAmountCents - a.expectedAmountCents);

  const activeBills = detected.filter(
    (b) => b.triageStatus !== 'cancelled' && b.triageStatus !== 'snoozed',
  );

  // Sum occurrences falling within next 7, 14, 30 days (including multi-hit weekly/fortnightly bills!)
  let due7dCents = 0;
  let due14dCents = 0;
  let due30dCents = 0;
  const timelineMap = new Map<string, BillRadarDay>();

  for (const bill of activeBills) {
    let dueDate = bill.nextDueAt;
    let hits = 0;
    while (diffDaysYmd(todayYmd, dueDate) <= 30 && hits < 6) {
      const diff = diffDaysYmd(todayYmd, dueDate);
      if (diff >= -2 && diff <= 30) {
        if (diff <= 7) due7dCents += bill.expectedAmountCents;
        if (diff <= 14) due14dCents += bill.expectedAmountCents;
        due30dCents += bill.expectedAmountCents;

        const key = diff < 0 ? todayYmd : dueDate;
        let day = timelineMap.get(key);
        if (!day) {
          day = {
            date: key,
            label: formatShortDayLabel(key),
            totalCents: 0,
            bills: [],
          };
          timelineMap.set(key, day);
        }
        day.totalCents += bill.expectedAmountCents;
        day.bills.push({
          id: bill.id,
          displayName: bill.displayName,
          amountCents: bill.expectedAmountCents,
          cadence: bill.cadence,
        });
      }
      if (bill.cadence === 'weekly') dueDate = addDaysYmd(dueDate, 7);
      else if (bill.cadence === 'fortnightly') dueDate = addDaysYmd(dueDate, 14);
      else break;
      hits += 1;
    }
  }

  const timeline = Array.from(timelineMap.values()).sort((a, b) => a.date.localeCompare(b.date));
  const monthlyCommittedCents = activeBills.reduce((s, b) => s + b.monthlyEquivalentCents, 0);
  const annualCommittedCents = monthlyCommittedCents * 12;
  const priceCreepCount = activeBills.filter((b) => b.priceTrend === 'up').length;
  const coverageRatio =
    due30dCents > 0 ? Math.round((liquidBufferCents / due30dCents) * 100) / 100 : null;

  return {
    summary: {
      due7dCents,
      due14dCents,
      due30dCents,
      monthlyCommittedCents,
      annualCommittedCents,
      activeCount: activeBills.length,
      priceCreepCount,
      coverageRatio,
      liquidBufferAfter30dBillsCents: liquidBufferCents - due30dCents,
    },
    items: detected,
    timeline,
  };
}

export function detectLeaks(
  inRangeSpend: TransactionRecord[],
  comparisonCurrentSpend: TransactionRecord[],
  comparisonPriorSpend: TransactionRecord[],
  comparisonWindowDays: number,
  bills: BillsAnalytics,
  daysInRange: number,
  totalSpendCents: number,
  triageState: TriageState,
): LeaksAnalytics {
  const monthsFactor = Math.max(daysInRange / 30.44, 0.5);
  const compMonthsFactor = Math.max(comparisonWindowDays / 30.44, 0.5);
  const candidates: LeakCandidate[] = [];
  const seenIds = new Set<string>();

  const pushCandidate = (c: Omit<LeakCandidate, 'triageStatus' | 'note'>) => {
    if (seenIds.has(c.id)) return;
    seenIds.add(c.id);
    const override = triageState.overrides[c.id];
    candidates.push({
      ...c,
      triageStatus: override?.status ?? 'default',
      note: override?.note,
    });
  };

  // 1. Price creep alerts on recurring bills/subscriptions
  for (const bill of bills.items) {
    if (bill.triageStatus === 'cancelled') continue;
    if (bill.priceTrend === 'up' && bill.priceChangePct !== null && bill.priceChangePct >= 5) {
      const priorCharges = bill.recentCharges.slice(0, -1).map((c) => c.amountCents);
      const baseline = priorCharges.length > 0 ? median(priorCharges) : bill.expectedAmountCents;
      const deltaPerCycle = Math.max(0, bill.latestAmountCents - baseline);
      const monthlyDelta = Math.round(deltaPerCycle * cadenceToMonthlyMultiplier(bill.cadence));
      const annualDelta = monthlyDelta * 12;
      if (annualDelta >= 2000) {
        pushCandidate({
          id: `leak:creep:${bill.merchantKey}`,
          kind: 'price_creep',
          title: `${bill.displayName} price creep (+${bill.priceChangePct}%)`,
          subtitle: `Latest $${(bill.latestAmountCents / 100).toFixed(2)} vs prior median $${(baseline / 100).toFixed(2)}`,
          merchantName: bill.displayName,
          categoryId: bill.categoryId,
          categoryName: bill.categoryName,
          monthlyCostCents: bill.monthlyEquivalentCents,
          annualCostCents: bill.annualEquivalentCents,
          defaultReductionPct: Math.min(100, Math.max(25, Math.round(bill.priceChangePct))),
          frequencyLabel: `${bill.cadence} · +$${(annualDelta / 100).toFixed(0)}/yr creep`,
          severity: bill.priceChangePct >= 15 || annualDelta >= 12000 ? 'high' : 'medium',
          reason: `Recurring charge rose by ${bill.priceChangePct}% (+$${(deltaPerCycle / 100).toFixed(2)} per cycle). Review plan tier or negotiate/switch.`,
          evidence: {
            transactionCount: bill.occurrences,
            avgTicketCents: bill.latestAmountCents,
            changePct: bill.priceChangePct,
          },
        });
      }
    }
  }

  // 2. Discretionary subscriptions & recurring commitments
  for (const bill of bills.items) {
    if (bill.isCustom) continue;
    const isEssentialCat = Boolean(bill.categoryId && ESSENTIAL_NON_DISCRETIONARY_CATEGORIES.has(bill.categoryId));
    const isDiscretionary =
      Boolean(bill.categoryId && DISCRETIONARY_SUB_CATEGORIES.has(bill.categoryId)) ||
      SUBSCRIPTION_MERCHANT_HINT.test(bill.displayName) ||
      bill.triageStatus === 'avoidable';

    if (isEssentialCat && bill.triageStatus !== 'avoidable') continue;
    if (!isDiscretionary && bill.monthlyEquivalentCents < 1500) continue;
    if (bill.annualEquivalentCents < 6000) continue; // >= $60/yr

    pushCandidate({
      id: `leak:sub:${bill.merchantKey}`,
      kind: 'subscription',
      title: bill.displayName,
      subtitle: `${bill.categoryName} · ${bill.cadence} recurring`,
      merchantName: bill.displayName,
      categoryId: bill.categoryId,
      categoryName: bill.categoryName,
      monthlyCostCents: bill.monthlyEquivalentCents,
      annualCostCents: bill.annualEquivalentCents,
      defaultReductionPct: 100,
      frequencyLabel: `${bill.cadence} · $${(bill.expectedAmountCents / 100).toFixed(2)}/cycle`,
      severity: bill.annualEquivalentCents >= 36000 ? 'high' : bill.annualEquivalentCents >= 15000 ? 'medium' : 'low',
      reason: `Recurring commitment costing $${(bill.annualEquivalentCents / 100).toFixed(0)}/year across ${bill.occurrences} detected charges.`,
      evidence: {
        transactionCount: bill.occurrences,
        avgTicketCents: bill.expectedAmountCents,
        changePct: bill.priceChangePct,
      },
    });
  }

  // 3. Duplicate / overlapping service clusters
  for (const cluster of OVERLAP_CLUSTERS) {
    const matches = bills.items.filter(
      (b) => b.triageStatus !== 'cancelled' && cluster.pattern.test(b.displayName),
    );
    if (matches.length >= 2) {
      const combinedMonthly = matches.reduce((s, m) => s + m.monthlyEquivalentCents, 0);
      const combinedAnnual = combinedMonthly * 12;
      pushCandidate({
        id: `leak:overlap:${cluster.id}`,
        kind: 'category_overlap',
        title: `Overlapping ${cluster.label} (${matches.length})`,
        subtitle: matches.map((m) => m.displayName).join(', '),
        categoryName: cluster.label,
        monthlyCostCents: combinedMonthly,
        annualCostCents: combinedAnnual,
        defaultReductionPct: Math.round(((matches.length - 1) / matches.length) * 100),
        frequencyLabel: `${matches.length} active services`,
        severity: combinedAnnual >= 30000 ? 'high' : 'medium',
        reason: `You are paying for ${matches.length} overlapping services in ${cluster.label}. Consolidating could recover ~$${Math.round((combinedAnnual * (matches.length - 1)) / matches.length / 100)}/yr.`,
        evidence: {
          transactionCount: matches.reduce((s, m) => s + m.occurrences, 0),
          avgTicketCents: Math.round(combinedMonthly / matches.length),
          changePct: null,
          relatedMerchants: matches.map((m) => m.displayName),
        },
      });
    }
  }

  // 4. Convenience & discretionary drains (takeaway, coffee, bars, rideshare, etc.)
  const byCategory = new Map<string, TransactionRecord[]>();
  for (const tx of inRangeSpend) {
    if (!tx.categoryId) continue;
    const arr = byCategory.get(tx.categoryId);
    if (arr) arr.push(tx);
    else byCategory.set(tx.categoryId, [tx]);
  }

  for (const [catId, config] of Object.entries(CONVENIENCE_DRAIN_CATEGORIES)) {
    const txs = byCategory.get(catId) ?? [];
    if (txs.length < 3) continue;
    const total = txs.reduce((s, t) => s + t.absAmountCents, 0);
    const monthly = Math.round(total / monthsFactor);
    if (monthly < 4000) continue; // at least $40/mo

    const avgTicket = Math.round(total / txs.length);
    const freqPerMonth = Math.round((txs.length / monthsFactor) * 10) / 10;
    const merchantCounts = new Map<string, number>();
    for (const tx of txs) {
      merchantCounts.set(tx.description, (merchantCounts.get(tx.description) ?? 0) + tx.absAmountCents);
    }
    const topMerchants = Array.from(merchantCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([name]) => name);

    pushCandidate({
      id: `leak:conv:${catId}`,
      kind: 'convenience_drain',
      title: config.label,
      subtitle: topMerchants.join(' · '),
      categoryId: catId,
      categoryName: txs[0]?.categoryName || config.label,
      monthlyCostCents: monthly,
      annualCostCents: monthly * 12,
      defaultReductionPct: config.defaultReductionPct,
      frequencyLabel: `${freqPerMonth}x / mo · avg $${(avgTicket / 100).toFixed(2)}`,
      severity: monthly >= 25000 ? 'high' : monthly >= 10000 ? 'medium' : 'low',
      reason: config.reason,
      evidence: {
        transactionCount: txs.length,
        avgTicketCents: avgTicket,
        changePct: null,
        relatedMerchants: topMerchants,
      },
    });
  }

  // 5. Merchant spending spikes vs prior comparable period (symmetric windows)
  const curByMerchant = new Map<string, TransactionRecord[]>();
  for (const tx of comparisonCurrentSpend) {
    const arr = curByMerchant.get(tx.merchantKey);
    if (arr) arr.push(tx);
    else curByMerchant.set(tx.merchantKey, [tx]);
  }
  const prevByMerchant = new Map<string, number>();
  for (const tx of comparisonPriorSpend) {
    prevByMerchant.set(tx.merchantKey, (prevByMerchant.get(tx.merchantKey) ?? 0) + tx.absAmountCents);
  }

  const spikes: Array<{
    key: string;
    txs: TransactionRecord[];
    cur: number;
    prev: number;
    delta: number;
    pct: number;
  }> = [];

  for (const [key, txs] of curByMerchant.entries()) {
    const cur = txs.reduce((s, t) => s + t.absAmountCents, 0);
    const prev = prevByMerchant.get(key) ?? 0;
    if (prev < 2500) continue; // need real baseline >= $25
    const delta = cur - prev;
    const pct = roundPct((delta / prev) * 100);
    const catId = txs[0]?.categoryId;
    if (
      catId &&
      (catId === 'rent-and-mortgage' ||
        catId === 'utilities' ||
        catId === 'child-care' ||
        catId === 'investments')
    ) {
      continue;
    }
    if (pct >= 40 && delta >= 5000) {
      spikes.push({ key, txs, cur, prev, delta, pct });
    }
  }

  spikes.sort((a, b) => b.delta - a.delta);
  for (const spike of spikes.slice(0, 6)) {
    const displayName = pickCanonicalDisplayName(spike.txs);
    const monthlyDelta = Math.round(spike.delta / compMonthsFactor);
    const monthlyTotal = Math.round(spike.cur / compMonthsFactor);
    pushCandidate({
      id: `leak:spike:${spike.key}`,
      kind: 'merchant_spike',
      title: `${displayName} spend spike (+${spike.pct}%)`,
      subtitle: `$${(spike.cur / 100).toFixed(0)} vs $${(spike.prev / 100).toFixed(0)} prior period`,
      merchantName: displayName,
      categoryId: spike.txs[0]?.categoryId ?? null,
      categoryName: spike.txs[0]?.categoryName ?? 'Uncategorized',
      monthlyCostCents: monthlyTotal,
      annualCostCents: monthlyTotal * 12,
      defaultReductionPct: Math.min(70, Math.max(25, Math.round((spike.delta / spike.cur) * 100))),
      frequencyLabel: `${spike.txs.length} txns · +$${(monthlyDelta / 100).toFixed(0)}/mo jump`,
      severity: spike.delta >= 20000 ? 'high' : 'medium',
      reason: `Spend at ${displayName} jumped ${spike.pct}% (+$${(spike.delta / 100).toFixed(0)}) compared to the previous ${comparisonWindowDays}-day window.`,
      evidence: {
        transactionCount: spike.txs.length,
        avgTicketCents: Math.round(spike.cur / spike.txs.length),
        changePct: spike.pct,
      },
    });
  }

  // Micro-spend summary (<= $25 discretionary/non-essential purchases)
  const microThresholdCents = 2500;
  const microTxs = inRangeSpend.filter(
    (t) =>
      t.absAmountCents > 0 &&
      t.absAmountCents <= microThresholdCents &&
      !(t.categoryId && ESSENTIAL_NON_DISCRETIONARY_CATEGORIES.has(t.categoryId)),
  );
  const microTotalCents = microTxs.reduce((s, t) => s + t.absAmountCents, 0);
  const microMonthlyCents = Math.round(microTotalCents / monthsFactor);
  const microCatMap = new Map<string, { categoryId: string; categoryName: string; totalCents: number; count: number }>();
  for (const tx of microTxs) {
    const cid = tx.categoryId || 'uncategorized';
    const existing = microCatMap.get(cid);
    if (existing) {
      existing.totalCents += tx.absAmountCents;
      existing.count += 1;
    } else {
      microCatMap.set(cid, {
        categoryId: cid,
        categoryName: tx.categoryName,
        totalCents: tx.absAmountCents,
        count: 1,
      });
    }
  }

  const microSpend: MicroSpendSummary = {
    thresholdCents: microThresholdCents,
    totalCents: microTotalCents,
    monthlyCents: microMonthlyCents,
    annualCents: microMonthlyCents * 12,
    count: microTxs.length,
    avgTicketCents: microTxs.length > 0 ? Math.round(microTotalCents / microTxs.length) : 0,
    topCategories: Array.from(microCatMap.values())
      .sort((a, b) => b.totalCents - a.totalCents)
      .slice(0, 5),
  };

  // Sort candidates by potential annual savings (cost * defaultReductionPct) descending
  const severityWeight = { high: 3, medium: 2, low: 1 };
  candidates.sort((a, b) => {
    const aDismissed = a.triageStatus === 'essential' || a.triageStatus === 'cancelled' || a.triageStatus === 'snoozed';
    const bDismissed = b.triageStatus === 'essential' || b.triageStatus === 'cancelled' || b.triageStatus === 'snoozed';
    if (aDismissed !== bDismissed) return aDismissed ? 1 : -1;
    const aSave = a.annualCostCents * (a.defaultReductionPct / 100);
    const bSave = b.annualCostCents * (b.defaultReductionPct / 100);
    return bSave - aSave || severityWeight[b.severity] - severityWeight[a.severity];
  });

  // Compute realistic avoidable totals (avoid double-counting overlaps & price-creep on top of same subscriptions)
  const activeCandidates = candidates.filter(
    (c) => c.triageStatus !== 'essential' && c.triageStatus !== 'cancelled' && c.triageStatus !== 'snoozed',
  );

  let subscriptionAnnualCents = 0;
  let convenienceAnnualCents = 0;
  let spikeAnnualCents = 0;
  let overlapAnnualCents = 0;
  let avoidableAnnualCents = 0;

  for (const c of activeCandidates) {
    const realisticSave = Math.round(c.annualCostCents * (c.defaultReductionPct / 100));
    if (c.kind === 'subscription') {
      subscriptionAnnualCents += c.annualCostCents;
      avoidableAnnualCents += Math.round(c.annualCostCents * 0.5); // assume ~50% trim potential for headline
    } else if (c.kind === 'convenience_drain') {
      convenienceAnnualCents += c.annualCostCents;
      avoidableAnnualCents += realisticSave;
    } else if (c.kind === 'merchant_spike') {
      spikeAnnualCents += realisticSave;
      avoidableAnnualCents += realisticSave;
    } else if (c.kind === 'category_overlap') {
      overlapAnnualCents += realisticSave;
    } else if (c.kind === 'price_creep') {
      // Price creep already overlaps with subscription annual cost; only add if no matching sub candidate
      const subId = c.id.replace('leak:creep:', 'leak:sub:');
      if (!seenIds.has(subId)) {
        avoidableAnnualCents += realisticSave;
      }
    }
  }

  const avoidableMonthlyCents = Math.round(avoidableAnnualCents / 12);
  const monthlyTotalSpend = totalSpendCents / monthsFactor;
  const leakScore =
    monthlyTotalSpend > 0
      ? Math.min(100, Math.max(0, Math.round((avoidableMonthlyCents / monthlyTotalSpend) * 240)))
      : 0;

  return {
    summary: {
      avoidableMonthlyCents,
      avoidableAnnualCents,
      leakScore,
      totalCandidateCount: activeCandidates.length,
      subscriptionAnnualCents,
      convenienceAnnualCents,
      spikeAnnualCents,
      overlapAnnualCents,
    },
    candidates: candidates.slice(0, 30),
    microSpend,
  };
}

function buildInvestmentsSection(params: {
  inRangeInvestments: TransactionRecord[];
  savers: RawUpSaver[];
  accountScope: AccountScope;
  range: DateRangePreset;
  rangeStart: string;
  rangeEnd: string;
  daysInRange: number;
  livingSpendCents: number;
  totalInflowCents: number;
  betashares?: BetasharesPortfolioSummary | null;
}): InvestmentsSection {
  const {
    inRangeInvestments,
    savers,
    accountScope,
    range,
    rangeStart,
    rangeEnd,
    daysInRange,
    livingSpendCents,
    totalInflowCents,
  } = params;

  const monthsFactor = Math.max(daysInRange / 30.44, 1);

  const contributions = inRangeInvestments.filter((t) => t.amountCents < 0);
  const returns = inRangeInvestments.filter((t) => t.amountCents > 0);

  const totalInvestedCents = contributions.reduce((s, t) => s + t.absAmountCents, 0);
  const returnedCents = returns.reduce((s, t) => s + t.amountCents, 0);
  const netDeployedCents = totalInvestedCents - returnedCents;
  const contributionCount = contributions.length;
  const avgContributionCents =
    contributionCount > 0 ? Math.round(totalInvestedCents / contributionCount) : 0;
  const largestContributionCents = contributions.reduce(
    (max, t) => (t.absAmountCents > max ? t.absAmountCents : max),
    0,
  );
  const monthlyPaceCents = Math.round(totalInvestedCents / monthsFactor);
  const annualisedPaceCents = monthlyPaceCents * 12;

  const investmentRatePct =
    totalInflowCents > 0 ? roundPct((totalInvestedCents / totalInflowCents) * 100) : null;
  const totalOutflowWithInv = livingSpendCents + totalInvestedCents;
  const shareOfTotalOutflowPct =
    totalOutflowWithInv > 0 ? roundPct((totalInvestedCents / totalOutflowWithInv) * 100) : 0;
  const retainedCashCents = Math.max(0, totalInflowCents - livingSpendCents - totalInvestedCents);

  const lastContributionDate =
    contributions.length > 0
      ? contributions.reduce((latest, t) => (t.date > latest ? t.date : latest), contributions[0].date)
      : null;

  // Build aligned timeseries buckets matching the selected range granularity
  const baseBuckets = buildTimeseries([], range, rangeStart, rangeEnd);
  const bucketMap = new Map<string, InvestmentTimeseriesBucket>();
  for (const b of baseBuckets) {
    bucketMap.set(b.key, {
      periodKey: b.key,
      label: b.label,
      periodStart: b.periodStart,
      periodEnd: b.periodEnd,
      contributedCents: 0,
      returnedCents: 0,
      netDeployedCents: 0,
      cumulativeDeployedCents: 0,
      transactionCount: 0,
      granularity: b.granularity,
    });
  }

  const weekStartFor = (ymd: string): string => {
    const dt = new Date(parseYmdToUtcMs(ymd));
    const dow = dt.getUTCDay();
    const diffToMon = dow === 0 ? -6 : 1 - dow;
    return addDaysYmd(ymd, diffToMon);
  };

  for (const tx of inRangeInvestments) {
    const key =
      range === '30d' ? tx.date : range === '3m' ? weekStartFor(tx.date) : tx.date.slice(0, 7);
    const bucket = bucketMap.get(key);
    if (!bucket) continue;
    if (tx.amountCents < 0) {
      bucket.contributedCents += tx.absAmountCents;
    } else {
      bucket.returnedCents += tx.amountCents;
    }
    bucket.netDeployedCents = bucket.contributedCents - bucket.returnedCents;
    bucket.transactionCount += 1;
  }

  let runningCumulative = 0;
  const timeseries = Array.from(bucketMap.values()).map((bucket) => {
    runningCumulative += bucket.contributedCents;
    return {
      ...bucket,
      cumulativeDeployedCents: runningCumulative,
    };
  });

  const activeBucketsCount = timeseries.filter((b) => b.contributedCents > 0).length;
  const totalBucketsCount = timeseries.length;

  // Platform / destination breakdown (grouped by normalized merchantKey)
  const byMerchant = new Map<string, TransactionRecord[]>();
  for (const tx of inRangeInvestments) {
    const arr = byMerchant.get(tx.merchantKey);
    if (arr) arr.push(tx);
    else byMerchant.set(tx.merchantKey, [tx]);
  }

  const platforms: InvestmentPlatformBreakdown[] = [];
  for (const [merchantKey, txs] of byMerchant.entries()) {
    const contribTxs = txs.filter((t) => t.amountCents < 0);
    const retTxs = txs.filter((t) => t.amountCents > 0);
    const totalCents = contribTxs.reduce((s, t) => s + t.absAmountCents, 0);
    const retCents = retTxs.reduce((s, t) => s + t.amountCents, 0);
    // Only include actual deployment destinations in platform allocation breakdown
    if (totalCents <= 0) continue;

    const dates = txs.map((t) => t.date).sort();
    const accountNames = Array.from(new Set(txs.map((t) => t.accountName)));
    platforms.push({
      merchantKey,
      merchantName: pickCanonicalDisplayName(contribTxs),
      totalCents,
      returnedCents: retCents,
      netCents: totalCents - retCents,
      transactionCount: contribTxs.length,
      avgContributionCents: Math.round(totalCents / contribTxs.length),
      sharePct: totalInvestedCents > 0 ? roundPct((totalCents / totalInvestedCents) * 100) : 0,
      firstDate: dates[0],
      lastDate: dates[dates.length - 1],
      accountNames,
    });
  }
  platforms.sort((a, b) => b.totalCents - a.totalCents);

  // Investment Savers (matching /invest/i)
  const saverScoped = savers.filter((s) => {
    if (accountScope === 'personal') return s.attributes.ownershipType === 'INDIVIDUAL';
    if (accountScope === 'joint') return s.attributes.ownershipType === 'JOINT';
    return true;
  });

  const investmentSavers: SaverSummary[] = saverScoped
    .filter((s) => INVESTMENT_SAVER_REGEX.test(s.attributes.saverInfo?.name || ''))
    .map((s) => {
      const name = s.attributes.saverInfo?.name || 'Investment Saver';
      const balanceCents = s.attributes.balance.valueInBaseUnits;
      const goalAmountCents = s.attributes.saverInfo?.goalAmount?.valueInBaseUnits ?? null;
      const progressPct =
        goalAmountCents && goalAmountCents > 0
          ? Math.min(100, roundPct((balanceCents / goalAmountCents) * 100))
          : null;
      return {
        id: s.id,
        accountId: s.relationships?.account?.data?.id ?? '',
        name,
        ownershipType: s.attributes.ownershipType,
        balanceCents,
        goalAmountCents,
        progressPct,
        locked: Boolean(s.attributes.saverInfo?.locked),
        isBillBuffer: false,
      };
    })
    .sort((a, b) => b.balanceCents - a.balanceCents);

  const totalInvestmentSaverBalanceCents = investmentSavers.reduce((s, sv) => s + sv.balanceCents, 0);

  // Recent contributions ledger (newest first)
  const recentContributions: InvestmentContributionItem[] = [...inRangeInvestments]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 250)
    .map((tx) => ({
      id: tx.id,
      date: tx.date,
      merchantKey: tx.merchantKey,
      merchantName: tx.description,
      rawText: tx.rawText,
      amountCents: tx.absAmountCents,
      direction: tx.amountCents < 0 ? 'contribution' : 'return',
      accountName: tx.accountName,
      ownershipType: tx.ownershipType,
      tags: tx.tags,
      deepLinkURL: tx.deepLinkURL,
    }));

  return {
    totalInvestedCents,
    returnedCents,
    netDeployedCents,
    contributionCount,
    avgContributionCents,
    largestContributionCents,
    monthlyPaceCents,
    annualisedPaceCents,
    investmentRatePct,
    shareOfTotalOutflowPct,
    livingSpendCents,
    retainedCashCents,
    activeBucketsCount,
    totalBucketsCount,
    lastContributionDate,
    investmentSavers,
    totalInvestmentSaverBalanceCents,
    timeseries,
    platforms,
    recentContributions,
    betashares: params.betashares ?? null,
  };
}

function buildIncomeSummary(params: {
  inRangeInflow: TransactionRecord[];
  payrollPayers: Map<string, WageCadence>;
  rangeStart: string;
  rangeEnd: string;
  daysInRange: number;
}): IncomeSummary {
  const { inRangeInflow, payrollPayers, rangeStart, rangeEnd, daysInRange } = params;
  const monthsFactor = Math.max(daysInRange / 30.44, 1);

  const wageTxs: TransactionRecord[] = [];
  const interestTxs: TransactionRecord[] = [];
  const otherTxs: TransactionRecord[] = [];

  for (const tx of inRangeInflow) {
    const kind = classifyInflowKind(tx, payrollPayers);
    if (kind === 'wages') wageTxs.push(tx);
    else if (kind === 'interest') interestTxs.push(tx);
    else otherTxs.push(tx);
  }

  const wagesCents = wageTxs.reduce((s, t) => s + t.amountCents, 0);
  const interestCents = interestTxs.reduce((s, t) => s + t.amountCents, 0);
  const otherIncomingCents = otherTxs.reduce((s, t) => s + t.amountCents, 0);
  const totalIncomingCents = wagesCents + interestCents + otherIncomingCents;

  const pctOfTotal = (part: number): number =>
    totalIncomingCents > 0 ? roundPct((part / totalIncomingCents) * 100) : 0;

  // Wage sources grouped by merchantKey
  const wageByMerchant = new Map<string, TransactionRecord[]>();
  for (const tx of wageTxs) {
    const arr = wageByMerchant.get(tx.merchantKey);
    if (arr) arr.push(tx);
    else wageByMerchant.set(tx.merchantKey, [tx]);
  }
  const wageSources: IncomeWageSource[] = Array.from(wageByMerchant.entries())
    .map(([merchantKey, txs]) => {
      const totalCents = txs.reduce((s, t) => s + t.amountCents, 0);
      const lastDate = txs.reduce((a, b) => (a.date > b.date ? a : b)).date;
      return {
        merchantKey,
        displayName: pickCanonicalDisplayName(txs),
        totalCents,
        count: txs.length,
        avgCents: Math.round(totalCents / txs.length),
        cadence: payrollPayers.get(merchantKey) ?? inferWageCadence(txs.map((t) => t.date)),
        lastDate,
      };
    })
    .sort((a, b) => b.totalCents - a.totalCents);

  // Interest by Saver
  const interestByAcc = new Map<string, IncomeInterestBySaver>();
  for (const tx of interestTxs) {
    const existing = interestByAcc.get(tx.accountId);
    if (existing) {
      existing.totalCents += tx.amountCents;
      existing.count += 1;
    } else {
      interestByAcc.set(tx.accountId, {
        accountId: tx.accountId,
        accountName: tx.accountName,
        ownershipType: tx.ownershipType,
        totalCents: tx.amountCents,
        count: 1,
      });
    }
  }
  const interestBySaver = Array.from(interestByAcc.values()).sort(
    (a, b) => b.totalCents - a.totalCents || a.accountName.localeCompare(b.accountName),
  );

  // Interest monthly timeseries spanning rangeStart..rangeEnd
  const interestMonthMap = new Map<string, IncomeInterestTimeseriesBucket>();
  const startYm = rangeStart.slice(0, 7);
  const endYm = rangeEnd.slice(0, 7);
  let [y, m] = startYm.split('-').map(Number);
  while (true) {
    const ym = `${y}-${String(m).padStart(2, '0')}`;
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    interestMonthMap.set(ym, {
      key: ym,
      label: formatMonthLabel(ym),
      periodStart: `${ym}-01`,
      periodEnd: `${ym}-${String(lastDay).padStart(2, '0')}`,
      interestCents: 0,
      transactionCount: 0,
    });
    if (ym >= endYm) break;
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  for (const tx of interestTxs) {
    const ym = tx.date.slice(0, 7);
    const bucket = interestMonthMap.get(ym);
    if (bucket) {
      bucket.interestCents += tx.amountCents;
      bucket.transactionCount += 1;
    }
  }
  const interestTimeseries = Array.from(interestMonthMap.values());

  const monthlyInterestAvgCents = Math.round(interestCents / monthsFactor);
  const annualisedInterestCents = monthlyInterestAvgCents * 12;

  // Other incoming sources grouped by merchantKey
  const otherByMerchant = new Map<string, TransactionRecord[]>();
  for (const tx of otherTxs) {
    const arr = otherByMerchant.get(tx.merchantKey);
    if (arr) arr.push(tx);
    else otherByMerchant.set(tx.merchantKey, [tx]);
  }
  const otherSources: IncomeOtherSource[] = Array.from(otherByMerchant.entries())
    .map(([merchantKey, txs]) => {
      const totalCents = txs.reduce((s, t) => s + t.amountCents, 0);
      const latest = txs.reduce((a, b) => (a.date > b.date ? a : b));
      return {
        merchantKey,
        displayName: pickCanonicalDisplayName(txs),
        totalCents,
        count: txs.length,
        transactionType: latest.transactionType,
        lastDate: latest.date,
      };
    })
    .sort((a, b) => b.totalCents - a.totalCents)
    .slice(0, 15);

  return {
    totalIncomingCents,
    wagesCents,
    wagesSharePct: pctOfTotal(wagesCents),
    wagesCount: wageTxs.length,
    avgWageCents: wageTxs.length > 0 ? Math.round(wagesCents / wageTxs.length) : 0,
    wageSources,
    interestCents,
    interestSharePct: pctOfTotal(interestCents),
    interestCount: interestTxs.length,
    monthlyInterestAvgCents,
    annualisedInterestCents,
    interestSaversCount: interestBySaver.length,
    interestBySaver,
    interestTimeseries,
    otherIncomingCents,
    otherSharePct: pctOfTotal(otherIncomingCents),
    otherCount: otherTxs.length,
    otherSources,
  };
}

function buildSavingsSection(params: {
  accounts: RawUpAccount[];
  savers: RawUpSaver[];
  allNormalized: TransactionRecord[];
  accountScope: AccountScope;
  rangeStart: string;
  rangeEnd: string;
  transactionalTotalCents: number;
  income: IncomeSummary;
}): SavingsSection {
  const {
    accounts,
    savers,
    allNormalized,
    accountScope,
    rangeStart,
    rangeEnd,
    transactionalTotalCents,
    income,
  } = params;

  const matchesScope = (accId: string, ownershipType: string): boolean => {
    if (!accountScope || accountScope === 'all') return true;
    if (accountScope === 'personal') return ownershipType === 'INDIVIDUAL';
    if (accountScope === 'joint') return ownershipType === 'JOINT';
    return accId === accountScope;
  };

  // Pre-aggregate in-range activity per accountId (including internal transfers & interest for account views)
  const activityByAcc = new Map<
    string,
    {
      interestEarnedCents: number;
      recentInflowCents: number;
      recentOutflowCents: number;
      transactionCount: number;
    }
  >();
  for (const tx of allNormalized) {
    if (tx.date < rangeStart || tx.date > rangeEnd) continue;
    let act = activityByAcc.get(tx.accountId);
    if (!act) {
      act = {
        interestEarnedCents: 0,
        recentInflowCents: 0,
        recentOutflowCents: 0,
        transactionCount: 0,
      };
      activityByAcc.set(tx.accountId, act);
    }
    act.transactionCount += 1;
    if (tx.amountCents > 0) {
      act.recentInflowCents += tx.amountCents;
      if (isInterestTransaction(tx)) {
        act.interestEarnedCents += tx.amountCents;
      }
    } else if (tx.amountCents < 0) {
      act.recentOutflowCents += tx.absAmountCents;
    }
  }

  const accountById = new Map<string, RawUpAccount>();
  for (const acc of accounts) {
    accountById.set(acc.id, acc);
  }

  // Build ALL Savers matching accountScope, merging list_savers metadata with list_accounts display names
  const seenSaverAccountIds = new Set<string>();
  const enrichedSavers: EnrichedSaverSummary[] = [];

  for (const s of savers) {
    const accountId = s.relationships?.account?.data?.id ?? '';
    const linkedAcc = accountId ? accountById.get(accountId) : undefined;
    const ownershipType = linkedAcc?.attributes.ownershipType ?? s.attributes.ownershipType;
    if (!matchesScope(accountId, ownershipType)) continue;
    if (accountId) seenSaverAccountIds.add(accountId);

    const displayName =
      linkedAcc?.attributes.displayName || s.attributes.saverInfo?.name || 'Saver';
    const balanceCents =
      linkedAcc?.attributes.balance.valueInBaseUnits ?? s.attributes.balance.valueInBaseUnits;
    const goalAmountCents = s.attributes.saverInfo?.goalAmount?.valueInBaseUnits ?? null;
    const progressPct =
      goalAmountCents && goalAmountCents > 0
        ? Math.min(100, roundPct((balanceCents / goalAmountCents) * 100))
        : null;
    const isBillBuffer =
      Boolean(s.attributes.essentialsInfo) || BILL_SAVER_REGEX.test(displayName);
    const act = accountId ? activityByAcc.get(accountId) : undefined;

    enrichedSavers.push({
      id: s.id,
      accountId,
      name: displayName,
      ownershipType,
      balanceCents,
      goalAmountCents,
      progressPct,
      locked: Boolean(s.attributes.saverInfo?.locked),
      isBillBuffer,
      interestEarnedCents: act?.interestEarnedCents ?? 0,
      recentInflowCents: act?.recentInflowCents ?? 0,
      recentOutflowCents: act?.recentOutflowCents ?? 0,
      transactionCount: act?.transactionCount ?? 0,
    });
  }

  // Fallback for any SAVER account in list_accounts absent from list_savers
  for (const acc of accounts) {
    if (acc.attributes.accountType !== 'SAVER') continue;
    if (seenSaverAccountIds.has(acc.id)) continue;
    if (!matchesScope(acc.id, acc.attributes.ownershipType)) continue;

    const act = activityByAcc.get(acc.id);
    enrichedSavers.push({
      id: acc.relationships?.saver?.data?.id ?? acc.id,
      accountId: acc.id,
      name: acc.attributes.displayName || 'Saver',
      ownershipType: acc.attributes.ownershipType,
      balanceCents: acc.attributes.balance.valueInBaseUnits,
      goalAmountCents: null,
      progressPct: null,
      locked: false,
      isBillBuffer: BILL_SAVER_REGEX.test(acc.attributes.displayName || ''),
      interestEarnedCents: act?.interestEarnedCents ?? 0,
      recentInflowCents: act?.recentInflowCents ?? 0,
      recentOutflowCents: act?.recentOutflowCents ?? 0,
      transactionCount: act?.transactionCount ?? 0,
    });
  }

  enrichedSavers.sort((a, b) => b.balanceCents - a.balanceCents || a.name.localeCompare(b.name));

  // Build ALL HOME_LOAN accounts matching accountScope
  const homeLoans: HomeLoanAccountSummary[] = accounts
    .filter(
      (a) =>
        a.attributes.accountType === 'HOME_LOAN' &&
        matchesScope(a.id, a.attributes.ownershipType),
    )
    .map((a) => {
      const balanceCents = a.attributes.balance.valueInBaseUnits;
      const debtCents = balanceCents < 0 ? Math.abs(balanceCents) : 0;
      const act = activityByAcc.get(a.id);
      return {
        id: a.id,
        displayName: a.attributes.displayName || 'Home Loan',
        ownershipType: a.attributes.ownershipType,
        balanceCents,
        debtCents,
        recentActivityCount: act?.transactionCount ?? 0,
        recentNetFlowCents: (act?.recentInflowCents ?? 0) - (act?.recentOutflowCents ?? 0),
      };
    });

  const totalSaversCents = enrichedSavers.reduce((s, sv) => s + sv.balanceCents, 0);
  const personalSaversCents = enrichedSavers
    .filter((sv) => sv.ownershipType === 'INDIVIDUAL')
    .reduce((s, sv) => s + sv.balanceCents, 0);
  const jointSaversCents = enrichedSavers
    .filter((sv) => sv.ownershipType === 'JOINT')
    .reduce((s, sv) => s + sv.balanceCents, 0);
  const fundedSaverCount = enrichedSavers.filter((sv) => sv.balanceCents > 0).length;
  const billBuffersTotalCents = enrichedSavers
    .filter((sv) => sv.isBillBuffer)
    .reduce((s, sv) => s + sv.balanceCents, 0);

  const homeLoanTotalCents = homeLoans.reduce((s, hl) => s + hl.balanceCents, 0);
  const homeLoanDebtCents = homeLoans.reduce((s, hl) => s + hl.debtCents, 0);
  const netCashPositionCents = transactionalTotalCents + totalSaversCents + homeLoanTotalCents;
  const offsetPoolCents = totalSaversCents + transactionalTotalCents;
  const offsetCoveragePct =
    homeLoanDebtCents > 0
      ? Math.min(100, roundPct((offsetPoolCents / homeLoanDebtCents) * 100))
      : null;
  const offsetSurplusCents = offsetPoolCents - homeLoanDebtCents;

  return {
    totalSaversCents,
    personalSaversCents,
    jointSaversCents,
    fundedSaverCount,
    totalSaverCount: enrichedSavers.length,
    billBuffersTotalCents,
    transactionalTotalCents,
    homeLoanTotalCents,
    homeLoanDebtCents,
    netCashPositionCents,
    offsetCoveragePct,
    offsetSurplusCents,
    interestEarnedInRangeCents: income.interestCents,
    monthlyInterestAvgCents: income.monthlyInterestAvgCents,
    annualisedInterestCents: income.annualisedInterestCents,
    homeLoans,
    savers: enrichedSavers,
  };
}

export function buildDashboardSnapshot(params: {
  dataset: UpRawDataset;
  cacheHit: boolean;
  accountScope: AccountScope;
  range: DateRangePreset;
  excludeInvestments?: boolean;
  triageState: TriageState;
  betashares?: BetasharesPortfolioSummary | null;
  todayYmd?: string;
}): DashboardSnapshot {
  const { dataset, cacheHit, accountScope, range, triageState } = params;
  const excludeInvestments = params.excludeInvestments ?? true;
  const todayYmd = params.todayYmd || getTodayLocalYmd();
  const daysInRange = RANGE_DAYS[range] ?? 30;
  const rangeEnd = todayYmd;
  const rangeStart = addDaysYmd(todayYmd, -(daysInRange - 1));
  const prevEnd = addDaysYmd(rangeStart, -1);
  const prevStart = addDaysYmd(prevEnd, -(daysInRange - 1));

  const allNormalized = normalizeTransactions(dataset);
  const scopedAll = filterByAccountScope(allNormalized, accountScope);
  const scopedExternal = scopedAll.filter((t) => !t.isInternalTransfer);

  // Full in-range external transactions (before investment exclusion)
  const inRangeExternalAll = scopedExternal.filter((t) => t.date >= rangeStart && t.date <= rangeEnd);
  const inRangeInvestments = inRangeExternalAll.filter(isInvestmentTransaction);

  // Living-spend vs all-spend external stream depending on excludeInvestments
  const scopedExternalForSpend = excludeInvestments
    ? scopedExternal.filter((t) => !isInvestmentTransaction(t))
    : scopedExternal;

  const allScopedSpend = scopedExternalForSpend.filter((t) => t.amountCents < 0);
  const inRangeExternalForSpend = scopedExternalForSpend.filter(
    (t) => t.date >= rangeStart && t.date <= rangeEnd,
  );
  const inRangeSpend = inRangeExternalForSpend.filter((t) => t.amountCents < 0);

  // Keep non-investment living spend always available for the Investments Capital Flow Bar
  const livingSpendCents = inRangeExternalAll
    .filter((t) => t.amountCents < 0 && !isInvestmentTransaction(t))
    .reduce((s, t) => s + t.absAmountCents, 0);

  // Inflows for cashflow (when excludeInvestments is true, exclude investment-tagged funding/returns so net cashflow isn't skewed)
  const inRangeInflow = inRangeExternalForSpend.filter((t) => t.amountCents > 0);
  const totalInflowAllCents = inRangeExternalAll
    .filter((t) => t.amountCents > 0)
    .reduce((s, t) => s + t.amountCents, 0);

  const totalSpendCents = inRangeSpend.reduce((s, t) => s + t.absAmountCents, 0);
  const totalInflowCents = inRangeInflow.reduce((s, t) => s + t.amountCents, 0);
  const netCashflowCents = totalInflowCents - totalSpendCents;
  const savingsRatePct =
    totalInflowCents > 0 ? roundPct((netCashflowCents / totalInflowCents) * 100) : null;

  const avgDailyBurnCents = Math.round(totalSpendCents / daysInRange);
  const projectedMonthlySpendCents = Math.round(avgDailyBurnCents * 30.44);

  // Determine whether fetched history covers the full prior comparable window [prevStart..prevEnd].
  // For 12m (or any dataset shorter than 2x range), compare symmetric halves of the active window
  // (e.g. second 6 months vs first 6 months) to prevent partial-history ratio explosions like +14116%.
  const oldestTxDate = scopedAll.length > 0 ? scopedAll[scopedAll.length - 1].date : rangeStart;
  const historyFloorDate = dataset.historyStartIso ? dataset.historyStartIso.slice(0, 10) : oldestTxDate;
  const effectiveCoverageStart = historyFloorDate < oldestTxDate ? historyFloorDate : oldestTxDate;
  const allowedGapDays = Math.floor(daysInRange * 0.1);
  const hasFullPriorPeriod =
    range !== '12m' && effectiveCoverageStart <= addDaysYmd(prevStart, allowedGapDays);

  let comparisonCurrentSpend: TransactionRecord[];
  let comparisonPriorSpend: TransactionRecord[];
  let comparisonWindowDays: number;
  let momComparisonLabel: string;

  if (hasFullPriorPeriod) {
    comparisonCurrentSpend = inRangeSpend;
    comparisonPriorSpend = allScopedSpend.filter((t) => t.date >= prevStart && t.date <= prevEnd);
    comparisonWindowDays = daysInRange;
    momComparisonLabel = `vs prior ${range}`;
  } else {
    const halfDays = Math.max(1, Math.floor(daysInRange / 2));
    const secondHalfStart = addDaysYmd(rangeEnd, -(halfDays - 1));
    const firstHalfEnd = addDaysYmd(secondHalfStart, -1);
    const firstHalfStart = addDaysYmd(firstHalfEnd, -(halfDays - 1));
    comparisonCurrentSpend = inRangeSpend.filter(
      (t) => t.date >= secondHalfStart && t.date <= rangeEnd,
    );
    comparisonPriorSpend = inRangeSpend.filter(
      (t) => t.date >= firstHalfStart && t.date <= firstHalfEnd,
    );
    comparisonWindowDays = halfDays;
    momComparisonLabel = '2nd half vs 1st half';
  }

  const currentCompSpendCents = comparisonCurrentSpend.reduce((s, t) => s + t.absAmountCents, 0);
  const priorCompSpendCents = comparisonPriorSpend.reduce((s, t) => s + t.absAmountCents, 0);
  const previousPeriodSpendCents = comparisonPriorSpend.length > 0 ? priorCompSpendCents : null;

  let momChangePct: number | null = null;
  if (priorCompSpendCents >= 5000 && comparisonPriorSpend.length >= 2) {
    const rawPct = roundPct(((currentCompSpendCents - priorCompSpendCents) / priorCompSpendCents) * 100);
    if (Math.abs(rawPct) <= 999) {
      momChangePct = rawPct;
    }
  }

  let weekdaySpendCents = 0;
  let weekendSpendCents = 0;
  for (const tx of inRangeSpend) {
    const dow = new Date(parseYmdToUtcMs(tx.date)).getUTCDay();
    if (dow === 0 || dow === 6) weekendSpendCents += tx.absAmountCents;
    else weekdaySpendCents += tx.absAmountCents;
  }
  const weekendSharePct =
    totalSpendCents > 0 ? roundPct((weekendSpendCents / totalSpendCents) * 100) : 0;

  const balances = buildBalancesSummary(dataset.accounts, dataset.savers, accountScope);
  const liquidBufferForBills = balances.transactionalTotalCents + balances.billSaversTotalCents;

  const bills = detectRecurringBills(allScopedSpend, todayYmd, triageState, liquidBufferForBills);
  const leaks = detectLeaks(
    inRangeSpend,
    comparisonCurrentSpend,
    comparisonPriorSpend,
    comparisonWindowDays,
    bills,
    daysInRange,
    totalSpendCents,
    triageState,
  );

  const investments = buildInvestmentsSection({
    inRangeInvestments,
    savers: dataset.savers,
    accountScope,
    range,
    rangeStart,
    rangeEnd,
    daysInRange,
    livingSpendCents,
    totalInflowCents: totalInflowAllCents,
    betashares: params.betashares ?? null,
  });

  const payrollPayers = detectPayrollPayers(scopedExternal);
  const income = buildIncomeSummary({
    inRangeInflow,
    payrollPayers,
    rangeStart,
    rangeEnd,
    daysInRange,
  });

  const savings = buildSavingsSection({
    accounts: dataset.accounts,
    savers: dataset.savers,
    allNormalized,
    accountScope,
    rangeStart,
    rangeEnd,
    transactionalTotalCents: balances.transactionalTotalCents,
    income,
  });

  const timeseries = buildTimeseries(inRangeExternalForSpend, range, rangeStart, rangeEnd);
  const categories = buildCategoriesBreakdown(
    inRangeSpend,
    comparisonCurrentSpend,
    comparisonPriorSpend,
    totalSpendCents,
  );
  const topMerchants = buildTopMerchants(
    inRangeSpend,
    comparisonCurrentSpend,
    comparisonPriorSpend,
    totalSpendCents,
  );

  const accounts: AccountSummary[] = dataset.accounts
    .filter((a) => a.attributes.accountType === 'TRANSACTIONAL' || a.attributes.accountType === 'HOME_LOAN')
    .map((a) => ({
      id: a.id,
      displayName: a.attributes.displayName,
      accountType: a.attributes.accountType,
      ownershipType: a.attributes.ownershipType,
      balanceCents: a.attributes.balance.valueInBaseUnits,
      currency: a.attributes.balance.currencyCode || 'AUD',
    }));

  const historyMonthsCovered = Math.max(1, Math.round(diffDaysYmd(oldestTxDate, todayYmd) / 30.44));

  const kpis: OverviewKpis = {
    totalSpendCents,
    totalInflowCents,
    netCashflowCents,
    savingsRatePct,
    avgDailyBurnCents,
    projectedMonthlySpendCents,
    momChangePct,
    momComparisonLabel,
    previousPeriodSpendCents,
    spendTransactionCount: inRangeSpend.length,
    avgTransactionCents:
      inRangeSpend.length > 0 ? Math.round(totalSpendCents / inRangeSpend.length) : 0,
    weekdaySpendCents,
    weekendSpendCents,
    weekendSharePct,
    upcomingBills30dCents: bills.summary.due30dCents,
    avoidableMonthlyCents: leaks.summary.avoidableMonthlyCents,
    avoidableAnnualCents: leaks.summary.avoidableAnnualCents,
  };

  return {
    meta: {
      fetchedAt: dataset.fetchedAt,
      cacheHit,
      range,
      rangeStart,
      rangeEnd,
      daysInRange,
      accountScope,
      excludeInvestments,
      transactionCountAnalyzed: scopedAll.length,
      historyMonthsCovered,
      currency: 'AUD',
    },
    accounts,
    balances,
    kpis,
    timeseries,
    categories,
    topMerchants,
    bills,
    leaks,
    investments,
    income,
    savings,
    triageState,
  };
}

export function queryTransactionsDrilldown(params: {
  dataset: UpRawDataset;
  input: TransactionsDrilldownInput;
  todayYmd?: string;
}): TransactionsDrilldownResult {
  const { dataset, input } = params;
  const todayYmd = params.todayYmd || getTodayLocalYmd();
  const range: DateRangePreset = input.range ?? '30d';
  const accountScope: AccountScope = input.accountScope ?? 'all';
  const daysInRange = RANGE_DAYS[range] ?? 30;
  const rangeEnd = todayYmd;
  const rangeStart = addDaysYmd(todayYmd, -(daysInRange - 1));

  const allNormalized = normalizeTransactions(dataset);
  const targetAccountId = input.accountId?.trim() || null;
  const onlyInflows = input.onlyInflows === true || Boolean(input.inflowKind);

  // When drilling into a specific Saver or Home Loan account without spending/inflow restriction,
  // include both internal transfers and external activity so the user sees full account movements.
  const includeInternalForAccount = Boolean(
    targetAccountId && !input.onlySpending && !onlyInflows && !input.onlyInvestments,
  );

  const scopedAll = targetAccountId
    ? allNormalized.filter((t) => t.accountId === targetAccountId)
    : filterByAccountScope(allNormalized, accountScope);

  let filtered = includeInternalForAccount
    ? scopedAll
    : scopedAll.filter((t) => !t.isInternalTransfer);

  // If a specific month/date prefix is requested, filter by that across full fetched history;
  // otherwise apply the selected range window.
  if (input.month && input.month.trim()) {
    const prefix = input.month.trim();
    filtered = filtered.filter((t) => t.date.startsWith(prefix));
  } else {
    filtered = filtered.filter((t) => t.date >= rangeStart && t.date <= rangeEnd);
  }

  const onlyInvestments = input.onlyInvestments === true;
  const excludeInvestments =
    onlyInvestments || includeInternalForAccount || input.categoryId === 'investments'
      ? false
      : (input.excludeInvestments ?? true);

  if (onlyInvestments) {
    filtered = filtered.filter(isInvestmentTransaction);
  } else if (excludeInvestments) {
    filtered = filtered.filter((t) => !isInvestmentTransaction(t));
  }

  if (onlyInflows) {
    filtered = filtered.filter((t) => t.amountCents > 0);
    if (input.inflowKind) {
      const payrollPayers = detectPayrollPayers(scopedAll.filter((t) => !t.isInternalTransfer));
      filtered = filtered.filter((t) => classifyInflowKind(t, payrollPayers) === input.inflowKind);
    }
  } else {
    const onlySpending =
      input.onlySpending ??
      (onlyInvestments || includeInternalForAccount
        ? false
        : Boolean(input.categoryId || input.parentCategoryId || input.merchantName));
    if (onlySpending) {
      filtered = filtered.filter((t) => t.amountCents < 0);
    }
  }

  if (input.categoryId) {
    const cid = input.categoryId;
    filtered = filtered.filter((t) => (cid === 'uncategorized' ? t.categoryId === null : t.categoryId === cid));
  }

  if (input.parentCategoryId) {
    const pid = input.parentCategoryId;
    filtered = filtered.filter((t) =>
      pid === 'uncategorized' ? t.parentCategoryId === null : t.parentCategoryId === pid,
    );
  }

  if (input.merchantName && input.merchantName.trim()) {
    const q = input.merchantName.trim().toLowerCase();
    const normQ = normalizeMerchant(input.merchantName);
    filtered = filtered.filter(
      (t) =>
        t.merchantKey === normQ ||
        t.merchantKey.includes(normQ) ||
        t.description.toLowerCase().includes(q) ||
        (t.rawText && t.rawText.toLowerCase().includes(q)),
    );
  }

  if (input.search && input.search.trim()) {
    const q = input.search.trim().toLowerCase();
    filtered = filtered.filter(
      (t) =>
        t.description.toLowerCase().includes(q) ||
        t.categoryName.toLowerCase().includes(q) ||
        t.parentCategoryName.toLowerCase().includes(q) ||
        (t.rawText && t.rawText.toLowerCase().includes(q)) ||
        (t.message && t.message.toLowerCase().includes(q)) ||
        t.tags.some((tag) => tag.toLowerCase().includes(q)),
    );
  }

  const totalSpendCents = filtered
    .filter((t) => t.amountCents < 0)
    .reduce((s, t) => s + t.absAmountCents, 0);
  const totalInflowCents = filtered
    .filter((t) => t.amountCents > 0)
    .reduce((s, t) => s + t.amountCents, 0);

  const limit = Math.min(Math.max(input.limit ?? 150, 1), 500);
  const sliced = filtered.slice(0, limit);

  const parts: string[] = [];
  if (onlyInvestments) parts.push('investments');
  if (input.inflowKind) parts.push(`inflow: ${input.inflowKind}`);
  else if (onlyInflows) parts.push('inflows');
  if (targetAccountId) {
    const accName = dataset.accounts.find((a) => a.id === targetAccountId)?.attributes.displayName;
    parts.push(`account "${accName || targetAccountId}"`);
  }
  if (input.merchantName) parts.push(`merchant "${input.merchantName}"`);
  if (input.categoryId) parts.push(`category "${input.categoryId}"`);
  if (input.parentCategoryId) parts.push(`group "${input.parentCategoryId}"`);
  if (input.month) parts.push(`period ${input.month}`);
  else parts.push(`last ${range}`);
  if (input.search) parts.push(`search "${input.search}"`);

  return {
    totalMatching: filtered.length,
    totalSpendCents,
    totalInflowCents,
    returnedCount: sliced.length,
    filterSummary: parts.join(' · '),
    transactions: sliced,
  };
}
