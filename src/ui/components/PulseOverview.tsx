import React, { useMemo } from 'react';
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  CalendarClock,
  Flame,
  PiggyBank,
  TrendingUp,
} from 'lucide-react';
import type {
  DashboardSnapshot,
  DashboardTab,
  TimeseriesBucket,
  TransactionsDrilldownInput,
} from '../../shared/types.js';
import { CategoryDonutPanel } from '../charts/CategoryDonutPanel.js';
import { SpendingTrajectoryChart } from '../charts/SpendingTrajectoryChart.js';
import {
  formatCents,
  formatExactCents,
  formatPercent,
  formatShortDate,
} from '../utils/format.js';
import { IncomingCashflowPanel } from './IncomingCashflowPanel.js';

interface PulseOverviewProps {
  snapshot: DashboardSnapshot;
  onNavigateTab: (tab: DashboardTab) => void;
  onOpenDrilldown: (title: string, subtitle: string, query: TransactionsDrilldownInput) => void;
}

const MiniSparkline: React.FC<{ values: number[] }> = ({ values }) => {
  if (values.length < 2) return null;
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const span = Math.max(max - min, 1);
  const w = 68;
  const h = 24;
  const pts = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * w;
      const y = h - 2 - ((v - min) / span) * (h - 4);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <polyline
        fill="none"
        stroke="var(--up-coral)"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={pts}
      />
    </svg>
  );
};

export const PulseOverview: React.FC<PulseOverviewProps> = ({
  snapshot,
  onNavigateTab,
  onOpenDrilldown,
}) => {
  const { kpis, balances, timeseries, categories, topMerchants, bills, leaks, meta } = snapshot;

  const sparkValues = useMemo(
    () => timeseries.slice(-12).map((b) => b.spendCents),
    [timeseries],
  );

  // Derive daily day-of-week averages ONLY when timeseries buckets are daily (real data, zero guessing)
  const dayOfWeekBars = useMemo(() => {
    const dailyBuckets = timeseries.filter((b) => b.granularity === 'day');
    if (dailyBuckets.length < 7) return null;

    const labels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const sums = [0, 0, 0, 0, 0, 0, 0];
    const counts = [0, 0, 0, 0, 0, 0, 0];

    for (const b of dailyBuckets) {
      const d = new Date(`${b.periodStart}T12:00:00`);
      if (Number.isNaN(d.getTime())) continue;
      const jsDay = d.getDay(); // 0=Sun..6=Sat
      const idx = jsDay === 0 ? 6 : jsDay - 1;
      sums[idx] += b.spendCents;
      counts[idx] += 1;
    }

    const avgs = sums.map((s, i) => (counts[i] > 0 ? Math.round(s / counts[i]) : 0));
    const maxAvg = Math.max(...avgs, 1);
    return labels.map((day, idx) => ({
      day,
      avgCents: avgs[idx],
      pctHeight: Math.max(8, Math.round((avgs[idx] / maxAvg) * 100)),
      isWeekend: idx >= 5,
    }));
  }, [timeseries]);

  const handleSelectBucket = (bucket: TimeseriesBucket) => {
    const monthFilter =
      bucket.granularity === 'month'
        ? bucket.key
        : bucket.granularity === 'day'
          ? bucket.periodStart
          : bucket.periodStart.slice(0, 7);
    onOpenDrilldown(
      `Transactions for ${bucket.label}`,
      `${bucket.periodStart} to ${bucket.periodEnd} · ${formatExactCents(bucket.spendCents)} spend`,
      {
        month: monthFilter,
        onlySpending: true,
      },
    );
  };

  const weekdayPct = Math.max(0, Math.min(100, 100 - kpis.weekendSharePct));
  const weekendPct = Math.max(0, Math.min(100, kpis.weekendSharePct));
  const estWeekdays = Math.max(1, Math.round(meta.daysInRange * (5 / 7)));
  const estWeekendDays = Math.max(1, Math.round(meta.daysInRange * (2 / 7)));
  const weekdayDailyAvg = Math.round(kpis.weekdaySpendCents / estWeekdays);
  const weekendDailyAvg = Math.round(kpis.weekendSpendCents / estWeekendDays);

  const upcoming30Count = bills.items.filter(
    (b) => b.triageStatus !== 'cancelled' && b.daysUntilDue <= 30,
  ).length;
  const investments = snapshot.investments;
  const showWealthCallout =
    meta.excludeInvestments && investments && investments.totalInvestedCents > 0;

  return (
    <>
      {showWealthCallout && (
        <button
          type="button"
          className="up-wealth-callout"
          onClick={() => onNavigateTab('investments')}
        >
          <span className="up-wealth-callout-left num">
            <TrendingUp size={15} color="var(--up-emerald-strong)" style={{ flexShrink: 0 }} />
            <span>
              <strong style={{ color: 'var(--up-emerald-strong)' }}>
                +{formatCents(investments.totalInvestedCents, { compact: true })} invested
              </strong>{' '}
              across {investments.contributionCount}{' '}
              {investments.contributionCount === 1 ? 'transfer' : 'transfers'} (excluded from
              living spend)
            </span>
          </span>
          <span className="up-wealth-callout-cta">
            <span>View</span>
            <ArrowRight size={14} />
          </span>
        </button>
      )}

      {/* Hero KPI Strip */}
      <section className="up-kpi-grid" aria-label="Key spending metrics">
        <div className="up-kpi-card">
          <div className="up-kpi-header">
            <span className="up-kpi-label">Total spend ({meta.range.toUpperCase()})</span>
            {kpis.momChangePct !== null && (
              <span
                className={`up-delta num ${
                  kpis.momChangePct > 3
                    ? 'is-up'
                    : kpis.momChangePct < -3
                      ? 'is-down'
                      : 'is-neutral'
                }`}
                title={kpis.momComparisonLabel || 'Change vs prior period'}
              >
                {kpis.momChangePct > 0 ? (
                  <ArrowUpRight size={13} />
                ) : (
                  <ArrowDownRight size={13} />
                )}
                {formatPercent(kpis.momChangePct)}
              </span>
            )}
          </div>
          <div className="up-kpi-main">
            <span className="up-kpi-value num">{formatCents(kpis.totalSpendCents)}</span>
            <MiniSparkline values={sparkValues} />
          </div>
          <div className="up-kpi-sub num">
            <span>{kpis.spendTransactionCount} purchases</span>
            <span>Avg {formatCents(kpis.avgTransactionCents)}</span>
          </div>
        </div>

        <div className="up-kpi-card">
          <div className="up-kpi-header">
            <span className="up-kpi-label">Daily burn rate</span>
            <TrendingUp size={15} color="var(--up-text-muted)" />
          </div>
          <div className="up-kpi-main">
            <span className="up-kpi-value num">
              {formatCents(kpis.avgDailyBurnCents)}
              <span style={{ fontSize: 13, fontWeight: 550, color: 'var(--up-text-muted)' }}>
                /day
              </span>
            </span>
          </div>
          <div className="up-kpi-sub num">
            <span>Pace {formatCents(kpis.projectedMonthlySpendCents, { compact: true })}/mo</span>
            <span
              style={{
                color:
                  kpis.netCashflowCents >= 0
                    ? 'var(--up-emerald-strong)'
                    : 'var(--up-coral-strong)',
                fontWeight: 600,
              }}
            >
              Net {formatCents(kpis.netCashflowCents, { compact: true, showSign: true })}
            </span>
          </div>
        </div>

        <button
          type="button"
          className="up-kpi-card is-clickable"
          onClick={() => onNavigateTab('bills')}
        >
          <div className="up-kpi-header">
            <span className="up-kpi-label">Upcoming 30d bills</span>
            <CalendarClock size={15} color="var(--up-coral-strong)" />
          </div>
          <div className="up-kpi-main">
            <span className="up-kpi-value num">{formatCents(bills.summary.due30dCents)}</span>
          </div>
          <div className="up-kpi-sub num">
            <span>{upcoming30Count} scheduled</span>
            <span>Next 7d: {formatCents(bills.summary.due7dCents)}</span>
          </div>
        </button>

        <button
          type="button"
          className="up-kpi-card is-clickable is-highlight"
          onClick={() => onNavigateTab('leaks')}
        >
          <div className="up-kpi-header">
            <span className="up-kpi-label">Avoidable potential</span>
            <Flame size={15} color="var(--up-emerald-strong)" />
          </div>
          <div className="up-kpi-main">
            <span className="up-kpi-value num">
              {formatCents(leaks.summary.avoidableAnnualCents, { decimals: 0 })}
              <span style={{ fontSize: 13, fontWeight: 600 }}>/yr</span>
            </span>
          </div>
          <div className="up-kpi-sub num">
            <span>{formatCents(leaks.summary.avoidableMonthlyCents, { decimals: 0 })}/mo</span>
            <span>{leaks.summary.totalCandidateCount} leaks found</span>
          </div>
        </button>
      </section>

      {/* Primary Charts Grid */}
      <div className="up-overview-grid">
        <SpendingTrajectoryChart
          buckets={timeseries}
          onSelectBucket={handleSelectBucket}
        />

        <CategoryDonutPanel
          categories={categories}
          totalSpendCents={kpis.totalSpendCents}
          onSelectCategory={({ id, name, isParent }) =>
            onOpenDrilldown(
              name,
              `Spending in ${name} (${meta.range.toUpperCase()})`,
              isParent
                ? { parentCategoryId: id, onlySpending: true }
                : { categoryId: id, onlySpending: true },
            )
          }
        />
      </div>

      {/* Incoming Cashflow Breakdown (Wages + Interest + Other) */}
      <IncomingCashflowPanel
        snapshot={snapshot}
        onNavigateTab={onNavigateTab}
        onOpenDrilldown={onOpenDrilldown}
      />

      {/* Secondary Insights Row: Weekday vs Weekend Rhythm + Top Merchants */}
      <div className="up-two-col">
        <section className="up-panel">
          <div className="up-panel-head">
            <div>
              <h2 className="up-panel-title">Weekday vs weekend rhythm</h2>
              <p className="up-panel-sub">
                {weekendDailyAvg > weekdayDailyAvg * 1.1
                  ? `Weekend days burn ${formatPercent(((weekendDailyAvg - weekdayDailyAvg) / Math.max(weekdayDailyAvg, 1)) * 100)} more per day than weekdays`
                  : 'Steady spending pace across the week'}
              </p>
            </div>
          </div>

          {dayOfWeekBars ? (
            <div className="up-rhythm-grid" role="img" aria-label="Average spending by day of week">
              {dayOfWeekBars.map((bar) => (
                <div key={bar.day} className="up-rhythm-col">
                  <div className="up-rhythm-bar-slot">
                    <div
                      className="up-rhythm-bar"
                      style={{
                        height: `${bar.pctHeight}%`,
                        backgroundColor: bar.isWeekend ? 'var(--up-zap)' : 'var(--up-coral)',
                      }}
                    />
                  </div>
                  <span className="up-rhythm-day">{bar.day}</span>
                  <span className="up-rhythm-val num">
                    {formatCents(bar.avgCents, { compact: true, decimals: 0 })}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="up-runway-track" style={{ height: 14 }}>
                <div
                  style={{
                    width: `${weekdayPct}%`,
                    backgroundColor: 'var(--up-coral)',
                    height: '100%',
                  }}
                />
                <div
                  style={{
                    width: `${weekendPct}%`,
                    backgroundColor: 'var(--up-zap)',
                    height: '100%',
                  }}
                />
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: 12,
                }}
              >
                <div
                  style={{
                    backgroundColor: 'var(--up-surface-raised)',
                    borderRadius: 10,
                    padding: '10px 12px',
                  }}
                >
                  <div className="up-runway-label">Weekdays (Mon to Fri)</div>
                  <div className="up-runway-value num" style={{ fontSize: 18, marginTop: 2 }}>
                    {formatCents(kpis.weekdaySpendCents)}
                  </div>
                  <div className="up-brand-meta num">
                    {Math.round(weekdayPct)}% share · ~{formatCents(weekdayDailyAvg, { decimals: 0 })}/day
                  </div>
                </div>

                <div
                  style={{
                    backgroundColor: 'var(--up-surface-raised)',
                    borderRadius: 10,
                    padding: '10px 12px',
                  }}
                >
                  <div className="up-runway-label">Weekends (Sat &amp; Sun)</div>
                  <div className="up-runway-value num" style={{ fontSize: 18, marginTop: 2 }}>
                    {formatCents(kpis.weekendSpendCents)}
                  </div>
                  <div className="up-brand-meta num">
                    {Math.round(weekendPct)}% share · ~{formatCents(weekendDailyAvg, { decimals: 0 })}/day
                  </div>
                </div>
              </div>
            </div>
          )}

          <div className="up-rhythm-summary num">
            <span>
              Weekdays: <strong>{formatCents(kpis.weekdaySpendCents)}</strong> ({Math.round(weekdayPct)}%)
            </span>
            <span>
              Weekends: <strong>{formatCents(kpis.weekendSpendCents)}</strong> ({Math.round(weekendPct)}%)
            </span>
          </div>

          {/* Live Up Balances & Top Savers Strip */}
          <div
            style={{
              borderTop: '1px solid var(--up-border-subtle)',
              paddingTop: 12,
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontWeight: 650, fontSize: 13.5, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <PiggyBank size={15} color="var(--up-emerald-strong)" />
                Live Up balances
              </span>
              <span className="num" style={{ fontWeight: 700, fontSize: 13.5 }}>
                {formatCents(balances.totalLiquidCents)} liquid
              </span>
            </div>

            <div className="up-rhythm-summary num" style={{ borderTop: 'none', paddingTop: 0, flexWrap: 'wrap' }}>
              <span>Personal: <strong>{formatCents(balances.personalTransactionalCents)}</strong></span>
              <span>2Up Joint: <strong>{formatCents(balances.jointTransactionalCents)}</strong></span>
              <span>Savers: <strong>{formatCents(balances.saverTotalCents)}</strong></span>
            </div>

            {balances.topSavers.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {balances.topSavers.slice(0, 3).map((saver) => (
                  <div key={saver.id} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <div className="up-saver-row num">
                      <span className="up-saver-name">{saver.name}</span>
                      <span style={{ fontWeight: 650 }}>
                        {formatCents(saver.balanceCents)}
                        {saver.goalAmountCents
                          ? ` / ${formatCents(saver.goalAmountCents, { compact: true, decimals: 0 })}`
                          : ''}
                      </span>
                    </div>
                    {saver.progressPct !== null && (
                      <div className="up-bar-track">
                        <div
                          className="up-bar-fill"
                          style={{
                            width: `${Math.min(100, Math.max(3, saver.progressPct))}%`,
                            backgroundColor: 'var(--up-emerald)',
                          }}
                        />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Top Merchants Panel */}
        <section className="up-panel">
          <div className="up-panel-head">
            <div>
              <h2 className="up-panel-title">Top merchants</h2>
              <p className="up-panel-sub">Click any merchant to see every purchase</p>
            </div>
          </div>

          {topMerchants.length === 0 ? (
            <p className="up-panel-sub">No merchant activity found in this window.</p>
          ) : (
            <div className="up-merchant-list">
              {topMerchants.slice(0, 8).map((m) => (
                <button
                  key={m.merchantKey}
                  type="button"
                  className="up-merchant-row"
                  onClick={() =>
                    onOpenDrilldown(
                      m.displayName,
                      `${m.transactionCount} purchases · Avg ${formatExactCents(m.avgTicketCents)}`,
                      { merchantName: m.displayName, onlySpending: true },
                    )
                  }
                >
                  <div className="up-merchant-info">
                    <span className="up-merchant-name">{m.displayName}</span>
                    <span className="up-merchant-meta num">
                      {m.categoryName} · {m.transactionCount}x · Last {formatShortDate(m.lastSeenAt)}
                    </span>
                  </div>
                  <div className="up-merchant-right num">
                    <div className="up-merchant-amount">{formatCents(m.spendCents)}</div>
                    <div className="up-merchant-meta">
                      {m.trendPct !== null && Math.abs(m.trendPct) >= 5 ? (
                        <span
                          style={{
                            color:
                              m.trendPct > 0
                                ? 'var(--up-coral-strong)'
                                : 'var(--up-emerald-strong)',
                            fontWeight: 600,
                          }}
                        >
                          {formatPercent(m.trendPct)}
                        </span>
                      ) : (
                        `${Math.round(m.sharePct)}% share`
                      )}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    </>
  );
};
