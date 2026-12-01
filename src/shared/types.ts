/**
 * Shared contract between Up Pulse MCP Server (`src/server/**`)
 * and the Up Pulse MCP App UI (`src/ui/**`).
 *
 * Monetary amounts are always integer cents (AUD base units, positive for spend/magnitude
 * unless explicitly signed like `netCashflowCents` or `transaction.amountCents`).
 */

export type AccountScope = 'all' | 'joint' | 'personal' | (string & {});

export type DateRangePreset = '30d' | '3m' | '6m' | '12m';

export type DashboardTab = 'overview' | 'bills' | 'leaks' | 'investments' | 'savings';

export type InflowKind = 'wages' | 'interest' | 'other';

export type WageCadence = 'weekly' | 'fortnightly' | 'monthly' | 'irregular';

export type BillCadence = 'weekly' | 'fortnightly' | 'monthly' | 'quarterly' | 'annual';

export type TriageStatus = 'default' | 'essential' | 'avoidable' | 'cancelled' | 'snoozed';

export type LeakKind =
  | 'subscription'
  | 'price_creep'
  | 'convenience_drain'
  | 'merchant_spike'
  | 'category_overlap';

export type LeakSeverity = 'high' | 'medium' | 'low';

export interface AccountSummary {
  id: string;
  displayName: string;
  accountType: 'TRANSACTIONAL' | 'SAVER' | 'HOME_LOAN' | string;
  ownershipType: 'INDIVIDUAL' | 'JOINT' | string;
  balanceCents: number;
  currency: string;
}

export interface SaverSummary {
  id: string;
  accountId: string;
  name: string;
  ownershipType: 'INDIVIDUAL' | 'JOINT' | string;
  balanceCents: number;
  goalAmountCents: number | null;
  progressPct: number | null;
  locked: boolean;
  isBillBuffer: boolean;
}

export interface BalancesSummary {
  transactionalTotalCents: number;
  personalTransactionalCents: number;
  jointTransactionalCents: number;
  saverTotalCents: number;
  billSaversTotalCents: number;
  totalLiquidCents: number;
  topSavers: SaverSummary[];
}

export interface OverviewKpis {
  totalSpendCents: number;
  totalInflowCents: number;
  netCashflowCents: number;
  savingsRatePct: number | null;
  avgDailyBurnCents: number;
  projectedMonthlySpendCents: number;
  momChangePct: number | null;
  momComparisonLabel?: string;
  previousPeriodSpendCents: number | null;
  spendTransactionCount: number;
  avgTransactionCents: number;
  weekdaySpendCents: number;
  weekendSpendCents: number;
  weekendSharePct: number;
  upcomingBills30dCents: number;
  avoidableMonthlyCents: number;
  avoidableAnnualCents: number;
}

export interface TimeseriesBucket {
  key: string; // YYYY-MM-DD or YYYY-MM
  label: string;
  periodStart: string; // YYYY-MM-DD
  periodEnd: string; // YYYY-MM-DD
  spendCents: number;
  inflowCents: number;
  netCents: number;
  transactionCount: number;
  granularity: 'day' | 'week' | 'month';
}

export interface SubCategoryBreakdownItem {
  id: string;
  name: string;
  parentId: string;
  spendCents: number;
  sharePct: number;
  transactionCount: number;
}

export interface CategoryBreakdownItem {
  id: string;
  name: string;
  spendCents: number;
  sharePct: number;
  transactionCount: number;
  prevPeriodSpendCents: number | null;
  changePct: number | null;
  colorHint: string;
  children: SubCategoryBreakdownItem[];
}

export interface MerchantBreakdownItem {
  merchantKey: string;
  displayName: string;
  categoryId: string | null;
  categoryName: string;
  parentCategoryId: string | null;
  spendCents: number;
  transactionCount: number;
  avgTicketCents: number;
  lastSeenAt: string;
  sharePct: number;
  trendPct: number | null;
}

export interface RecurringBillCharge {
  date: string; // YYYY-MM-DD
  amountCents: number;
}

export interface RecurringBillItem {
  id: string; // stable deterministic key, e.g. `bill:<merchantKey>` or `custom:<id>`
  merchantKey: string;
  displayName: string;
  categoryId: string | null;
  categoryName: string;
  accountName: string;
  cadence: BillCadence;
  cadenceDays: number;
  expectedAmountCents: number;
  latestAmountCents: number;
  monthlyEquivalentCents: number;
  annualEquivalentCents: number;
  confidence: number; // 0..1
  occurrences: number;
  lastPaidAt: string; // YYYY-MM-DD
  nextDueAt: string; // YYYY-MM-DD
  daysUntilDue: number;
  priceChangePct: number | null;
  priceTrend: 'up' | 'down' | 'flat';
  triageStatus: TriageStatus;
  note?: string;
  isCustom?: boolean;
  recentCharges: RecurringBillCharge[];
}

export interface BillRadarDay {
  date: string; // YYYY-MM-DD
  label: string;
  totalCents: number;
  bills: Array<{
    id: string;
    displayName: string;
    amountCents: number;
    cadence: BillCadence;
  }>;
}

export interface BillsAnalytics {
  summary: {
    due7dCents: number;
    due14dCents: number;
    due30dCents: number;
    monthlyCommittedCents: number;
    annualCommittedCents: number;
    activeCount: number;
    priceCreepCount: number;
    coverageRatio: number | null; // liquid transactional+billSavers / due30d
    liquidBufferAfter30dBillsCents: number;
  };
  items: RecurringBillItem[];
  timeline: BillRadarDay[];
}

export interface LeakCandidate {
  id: string; // stable deterministic key, e.g. `leak:sub:<merchantKey>`
  kind: LeakKind;
  title: string;
  subtitle: string;
  merchantName?: string;
  categoryId?: string | null;
  categoryName?: string;
  monthlyCostCents: number;
  annualCostCents: number;
  defaultReductionPct: number; // 0..100 for interactive What-If Simulator
  frequencyLabel: string;
  severity: LeakSeverity;
  reason: string;
  evidence: {
    transactionCount: number;
    avgTicketCents: number;
    changePct: number | null;
    relatedMerchants?: string[];
  };
  triageStatus: TriageStatus;
  note?: string;
}

export interface MicroSpendSummary {
  thresholdCents: number;
  totalCents: number;
  monthlyCents: number;
  annualCents: number;
  count: number;
  avgTicketCents: number;
  topCategories: Array<{
    categoryId: string;
    categoryName: string;
    totalCents: number;
    count: number;
  }>;
}

export interface LeaksAnalytics {
  summary: {
    avoidableMonthlyCents: number;
    avoidableAnnualCents: number;
    leakScore: number; // 0..100 (higher = more avoidable spend pressure)
    totalCandidateCount: number;
    subscriptionAnnualCents: number;
    convenienceAnnualCents: number;
    spikeAnnualCents: number;
    overlapAnnualCents: number;
  };
  candidates: LeakCandidate[];
  microSpend: MicroSpendSummary;
}

export interface TriageItemOverride {
  status: TriageStatus;
  note?: string;
  updatedAt: string;
}

export interface CustomBillReminder {
  id: string;
  displayName: string;
  amountCents: number;
  cadence: BillCadence;
  nextDueAt: string; // YYYY-MM-DD
  categoryName?: string;
  note?: string;
}

export interface TriageState {
  overrides: Record<string, TriageItemOverride>;
  customBills: CustomBillReminder[];
  updatedAt: string;
}

export interface InvestmentTimeseriesBucket {
  periodKey: string;
  label: string;
  periodStart: string;
  periodEnd: string;
  contributedCents: number;
  returnedCents: number;
  netDeployedCents: number;
  cumulativeDeployedCents: number;
  transactionCount: number;
  granularity: 'day' | 'week' | 'month';
}

export interface InvestmentPlatformBreakdown {
  merchantKey: string;
  merchantName: string;
  totalCents: number;
  returnedCents: number;
  netCents: number;
  transactionCount: number;
  avgContributionCents: number;
  sharePct: number;
  lastDate: string;
  firstDate: string;
  accountNames: string[];
}

export interface InvestmentContributionItem {
  id: string;
  date: string;
  merchantKey: string;
  merchantName: string;
  rawText: string | null;
  amountCents: number; // positive magnitude in cents
  direction: 'contribution' | 'return';
  accountName: string;
  ownershipType: 'INDIVIDUAL' | 'JOINT' | string;
  tags: string[];
  deepLinkURL: string | null;
}

export type BetasharesAccountType = 'trust' | 'kids' | 'personal';
export type BetasharesOrderSide = 'buy' | 'sell';
export type BetasharesOrderKind = 'recurring' | 'drp' | 'market' | 'limit' | 'transfer';
export type BetasharesPriceSource = 'yahoo_asx' | 'last_order';

export interface RawBetasharesEmailInput {
  messageId?: string;
  from?: string;
  subject?: string;
  date?: string;
  bodyText: string;
}

export interface BetasharesOrderEvent {
  id: string;
  messageId?: string;
  accountKey: string;
  accountName: string;
  accountType: BetasharesAccountType;
  side: BetasharesOrderSide;
  orderKind: BetasharesOrderKind;
  ticker: string;
  etfName: string;
  filledDate: string; // YYYY-MM-DD
  averagePriceAud: number;
  quantity: number;
  totalCents: number;
}

export interface BetasharesDistributionEvent {
  id: string;
  messageId?: string;
  accountKey: string;
  accountName: string;
  accountType: BetasharesAccountType;
  ticker: string;
  etfName?: string;
  paidDate: string; // YYYY-MM-DD
  distributionPerUnitAud: number;
  unitsHeld: number;
  amountCents: number;
  reinvested: boolean;
}

export interface BetasharesStoreData {
  version: 1;
  lastSyncedAt: string | null;
  lastEmailDate: string | null;
  accountWatermarks?: Record<string, string>;
  orders: BetasharesOrderEvent[];
  distributions: BetasharesDistributionEvent[];
}

export interface BetasharesHolding {
  ticker: string;
  etfName: string;
  units: number;
  orderUnits: number;
  checkpointUnits: number | null;
  checkpointDate: string | null;
  unitsAdjustedFromCheckpoint: boolean;
  avgCostAud: number;
  costBasisCents: number;
  livePriceAud: number;
  prevCloseAud: number | null;
  dayChangePct: number | null;
  dayChangeCents: number;
  priceSource: BetasharesPriceSource;
  marketValueCents: number;
  unrealisedGainCents: number;
  unrealisedGainPct: number | null;
  distributionsCents: number;
  totalReturnCents: number;
  totalReturnPct: number | null;
  allocationPct: number;
  orderCount: number;
  lastOrderDate: string | null;
}

export interface BetasharesAccountPortfolio {
  accountKey: string;
  accountName: string;
  accountType: BetasharesAccountType;
  marketValueCents: number;
  costBasisCents: number;
  unrealisedGainCents: number;
  unrealisedGainPct: number | null;
  dayChangeCents: number;
  dayChangePct: number | null;
  distributionsCents: number;
  totalReturnCents: number;
  totalReturnPct: number | null;
  holdings: BetasharesHolding[];
  orderCount: number;
  distributionCount: number;
}

export interface BetasharesPortfolioSummary {
  lastSyncedAt: string | null;
  lastEmailDate: string | null;
  quotesFetchedAt: string;
  liveQuoteCount: number;
  totalTickerCount: number;
  totals: {
    marketValueCents: number;
    costBasisCents: number;
    unrealisedGainCents: number;
    unrealisedGainPct: number | null;
    dayChangeCents: number;
    dayChangePct: number | null;
    distributionsCents: number;
    totalReturnCents: number;
    totalReturnPct: number | null;
  };
  consolidatedHoldings: BetasharesHolding[];
  portfolios: BetasharesAccountPortfolio[];
  recentOrders: BetasharesOrderEvent[];
  recentDistributions: BetasharesDistributionEvent[];
}

export interface BetasharesSyncStatus {
  lastSyncedAt: string | null;
  lastEmailDate: string | null;
  orderCount: number;
  distributionCount: number;
  portfolios: Array<{
    accountKey: string;
    accountName: string;
    accountType: BetasharesAccountType;
    orderCount: number;
    distributionCount: number;
    tickers: string[];
  }>;
}

export interface ImportBetasharesEventsResult {
  addedOrders: number;
  addedDistributions: number;
  skippedDuplicates: number;
  unparsedCount: number;
  totalOrders: number;
  totalDistributions: number;
  lastSyncedAt: string;
  lastEmailDate: string | null;
  portfolios: BetasharesSyncStatus['portfolios'];
}

export interface InvestmentsSection {
  totalInvestedCents: number;
  returnedCents: number;
  netDeployedCents: number;
  contributionCount: number;
  avgContributionCents: number;
  largestContributionCents: number;
  monthlyPaceCents: number;
  annualisedPaceCents: number;
  investmentRatePct: number | null;
  shareOfTotalOutflowPct: number;
  livingSpendCents: number;
  retainedCashCents: number;
  activeBucketsCount: number;
  totalBucketsCount: number;
  lastContributionDate: string | null;
  investmentSavers: SaverSummary[];
  totalInvestmentSaverBalanceCents: number;
  timeseries: InvestmentTimeseriesBucket[];
  platforms: InvestmentPlatformBreakdown[];
  recentContributions: InvestmentContributionItem[];
  betashares: BetasharesPortfolioSummary | null;
}

export interface DashboardSnapshotMeta {
  fetchedAt: string;
  cacheHit: boolean;
  range: DateRangePreset;
  rangeStart: string; // YYYY-MM-DD
  rangeEnd: string; // YYYY-MM-DD
  daysInRange: number;
  accountScope: AccountScope;
  excludeInvestments: boolean;
  transactionCountAnalyzed: number;
  historyMonthsCovered: number;
  currency: string;
}

export interface IncomeWageSource {
  merchantKey: string;
  displayName: string;
  totalCents: number;
  count: number;
  avgCents: number;
  cadence: WageCadence;
  lastDate: string;
}

export interface IncomeInterestBySaver {
  accountId: string;
  accountName: string;
  ownershipType: 'INDIVIDUAL' | 'JOINT' | string;
  totalCents: number;
  count: number;
}

export interface IncomeInterestTimeseriesBucket {
  key: string; // YYYY-MM
  label: string;
  periodStart: string;
  periodEnd: string;
  interestCents: number;
  transactionCount: number;
}

export interface IncomeOtherSource {
  merchantKey: string;
  displayName: string;
  totalCents: number;
  count: number;
  transactionType: string | null;
  lastDate: string;
}

export interface IncomeSummary {
  totalIncomingCents: number;
  wagesCents: number;
  wagesSharePct: number;
  wagesCount: number;
  avgWageCents: number;
  wageSources: IncomeWageSource[];
  interestCents: number;
  interestSharePct: number;
  interestCount: number;
  monthlyInterestAvgCents: number;
  annualisedInterestCents: number;
  interestSaversCount: number;
  interestBySaver: IncomeInterestBySaver[];
  interestTimeseries: IncomeInterestTimeseriesBucket[];
  otherIncomingCents: number;
  otherSharePct: number;
  otherCount: number;
  otherSources: IncomeOtherSource[];
}

export interface HomeLoanAccountSummary {
  id: string;
  displayName: string;
  ownershipType: 'INDIVIDUAL' | 'JOINT' | string;
  balanceCents: number;
  debtCents: number;
  recentActivityCount: number;
  recentNetFlowCents: number;
}

export interface EnrichedSaverSummary extends SaverSummary {
  interestEarnedCents: number;
  recentInflowCents: number;
  recentOutflowCents: number;
  transactionCount: number;
}

export interface SavingsSection {
  totalSaversCents: number;
  personalSaversCents: number;
  jointSaversCents: number;
  fundedSaverCount: number;
  totalSaverCount: number;
  billBuffersTotalCents: number;
  transactionalTotalCents: number;
  homeLoanTotalCents: number;
  homeLoanDebtCents: number;
  netCashPositionCents: number;
  offsetCoveragePct: number | null;
  offsetSurplusCents: number;
  interestEarnedInRangeCents: number;
  monthlyInterestAvgCents: number;
  annualisedInterestCents: number;
  homeLoans: HomeLoanAccountSummary[];
  savers: EnrichedSaverSummary[];
}

export interface DashboardSnapshot {
  meta: DashboardSnapshotMeta;
  accounts: AccountSummary[];
  balances: BalancesSummary;
  kpis: OverviewKpis;
  timeseries: TimeseriesBucket[];
  categories: CategoryBreakdownItem[];
  topMerchants: MerchantBreakdownItem[];
  bills: BillsAnalytics;
  leaks: LeaksAnalytics;
  investments: InvestmentsSection;
  income: IncomeSummary;
  savings: SavingsSection;
  triageState: TriageState;
}

/**
 * Lightweight launch payload returned by `open_up_dashboard`
 * (kept well under 1 MiB trajectory cap; UI calls `get_dashboard_snapshot` for full data).
 */
export interface LaunchPayload {
  initialAccountScope: AccountScope;
  initialRange: DateRangePreset;
  initialTab: DashboardTab;
  initialExcludeInvestments: boolean;
  fetchedAt: string;
  currency: string;
  headline?: {
    totalSpendCents: number;
    upcomingBills30dCents: number;
    avoidableAnnualCents: number;
    transactionalBalanceCents: number;
    saverBalanceCents: number;
    totalInvestedCents: number;
  };
  error?: string;
}

export interface TransactionRecord {
  id: string;
  createdAt: string;
  settledAt: string | null;
  date: string; // YYYY-MM-DD (local AU date)
  status: 'HELD' | 'SETTLED' | string;
  description: string;
  merchantKey: string;
  rawText: string | null;
  message: string | null;
  amountCents: number; // signed: negative = outflow, positive = inflow
  absAmountCents: number;
  currency: string;
  accountId: string;
  accountName: string;
  ownershipType: 'INDIVIDUAL' | 'JOINT' | string;
  categoryId: string | null;
  categoryName: string;
  parentCategoryId: string | null;
  parentCategoryName: string;
  transactionType: string | null;
  isInternalTransfer: boolean;
  tags: string[];
  deepLinkURL: string | null;
}

export interface TransactionsDrilldownInput {
  accountScope?: AccountScope;
  accountId?: string;
  range?: DateRangePreset;
  categoryId?: string;
  parentCategoryId?: string;
  merchantName?: string;
  month?: string; // YYYY-MM or YYYY-MM-DD prefix
  search?: string;
  onlySpending?: boolean;
  onlyInflows?: boolean;
  inflowKind?: InflowKind;
  excludeInvestments?: boolean;
  onlyInvestments?: boolean;
  limit?: number;
}

export interface TransactionsDrilldownResult {
  totalMatching: number;
  totalSpendCents: number;
  totalInflowCents: number;
  returnedCount: number;
  filterSummary: string;
  transactions: TransactionRecord[];
}

export interface SaveTriageStateInput {
  itemId?: string;
  status?: TriageStatus;
  note?: string;
  upsertCustomBill?: CustomBillReminder;
  deleteCustomBillId?: string;
}
