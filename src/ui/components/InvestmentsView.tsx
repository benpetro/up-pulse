import React, { useMemo, useState } from 'react';
import {
  CalendarCheck2,
  Landmark,
  PiggyBank,
  Search,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import type {
  DashboardSnapshot,
  InvestmentTimeseriesBucket,
  TransactionsDrilldownInput,
} from '../../shared/types.js';
import { InvestmentGrowthChart } from '../charts/InvestmentGrowthChart.js';
import {
  formatCents,
  formatExactCents,
  formatFullDate,
  formatShortDate,
} from '../utils/format.js';
import { BetasharesPortfolioPanel } from './BetasharesPortfolioPanel.js';

interface InvestmentsViewProps {
  snapshot: DashboardSnapshot;
  onOpenDrilldown: (title: string, subtitle: string, query: TransactionsDrilldownInput) => void;
  canSendMessage: boolean;
  onSendMessage: (text: string) => Promise<boolean>;
}

const PLATFORM_COLORS = ['#10B981', '#0D9488', '#6366F1', '#38BDF8', '#34D399', '#818CF8'];

export const InvestmentsView: React.FC<InvestmentsViewProps> = ({
  snapshot,
  onOpenDrilldown,
  canSendMessage,
  onSendMessage,
}) => {
  const { investments, meta } = snapshot;
  const [ledgerQuery, setLedgerQuery] = useState('');

  const handleSelectBucket = (bucket: InvestmentTimeseriesBucket) => {
    const monthFilter =
      bucket.granularity === 'month'
        ? bucket.periodKey
        : bucket.granularity === 'day'
          ? bucket.periodStart
          : bucket.periodStart.slice(0, 7);
    onOpenDrilldown(
      `Investments in ${bucket.label}`,
      `${bucket.periodStart} to ${bucket.periodEnd} · ${formatExactCents(bucket.contributedCents)} deployed`,
      {
        month: monthFilter,
        onlyInvestments: true,
        excludeInvestments: false,
      },
    );
  };

  // Capital flow allocation proportions
  const allocation = useMemo(() => {
    const living = Math.max(0, investments.livingSpendCents);
    const deployed = Math.max(0, investments.totalInvestedCents);
    const retained = Math.max(0, investments.retainedCashCents);
    const total = Math.max(1, living + deployed + retained);
    return {
      living,
      deployed,
      retained,
      livingPct: (living / total) * 100,
      deployedPct: (deployed / total) * 100,
      retainedPct: (retained / total) * 100,
    };
  }, [
    investments.livingSpendCents,
    investments.totalInvestedCents,
    investments.retainedCashCents,
  ]);

  const filteredContributions = useMemo(() => {
    const q = ledgerQuery.trim().toLowerCase();
    if (!q) return investments.recentContributions;
    return investments.recentContributions.filter(
      (item) =>
        item.merchantName.toLowerCase().includes(q) ||
        item.accountName.toLowerCase().includes(q) ||
        (item.rawText && item.rawText.toLowerCase().includes(q)) ||
        item.tags.some((t) => t.toLowerCase().includes(q)),
    );
  }, [investments.recentContributions, ledgerQuery]);

  const hasUpFlowData =
    investments.contributionCount > 0 || investments.totalInvestmentSaverBalanceCents > 0;

  return (
    <>
      {/* Betashares Live Portfolios & ASX Valuations */}
      <BetasharesPortfolioPanel
        betashares={investments.betashares}
        canSendMessage={canSendMessage}
        onSendMessage={onSendMessage}
      />

      {!hasUpFlowData ? (
        <section className="up-state-box">
          <Sparkles size={24} color="var(--up-emerald-strong)" />
          <h2 className="up-panel-title">No Up investment transfers in this window</h2>
          <p className="up-panel-sub" style={{ maxWidth: 420 }}>
            Switch the range to 6M or 12M, or select All Accounts to view your Up Bank investment transfers and cash flow allocation.
          </p>
        </section>
      ) : (
        <>
          {/* 4-Card Wealth KPI Strip */}
      <section className="up-kpi-grid" aria-label="Investment wealth metrics">
        <div className="up-kpi-card is-wealth">
          <div className="up-kpi-header">
            <span className="up-kpi-label">Capital deployed ({meta.range.toUpperCase()})</span>
            <TrendingUp size={15} color="var(--up-emerald-strong)" />
          </div>
          <div className="up-kpi-main">
            <span className="up-kpi-value num">
              {formatCents(investments.totalInvestedCents)}
            </span>
          </div>
          <div className="up-kpi-sub num">
            <span>
              {investments.contributionCount}{' '}
              {investments.contributionCount === 1 ? 'contribution' : 'contributions'}
            </span>
            <span>Avg {formatCents(investments.avgContributionCents)}</span>
          </div>
        </div>

        <div className="up-kpi-card is-indigo">
          <div className="up-kpi-header">
            <span className="up-kpi-label">Investment rate</span>
            <Landmark size={15} color="var(--up-indigo-strong)" />
          </div>
          <div className="up-kpi-main">
            <span className="up-kpi-value num" style={{ color: 'var(--up-indigo-strong)' }}>
              {investments.investmentRatePct !== null
                ? `${investments.investmentRatePct.toFixed(1)}%`
                : `${investments.shareOfTotalOutflowPct.toFixed(1)}%`}
            </span>
          </div>
          <div className="up-kpi-sub num">
            <span>{formatCents(investments.monthlyPaceCents, { compact: true })}/mo pace</span>
            <span>{formatCents(investments.annualisedPaceCents, { compact: true })}/yr</span>
          </div>
        </div>

        <div className="up-kpi-card">
          <div className="up-kpi-header">
            <span className="up-kpi-label">Investment Savers</span>
            <PiggyBank size={15} color="var(--up-teal-strong)" />
          </div>
          <div className="up-kpi-main">
            <span className="up-kpi-value num">
              {formatCents(investments.totalInvestmentSaverBalanceCents)}
            </span>
          </div>
          <div className="up-kpi-sub num">
            <span>
              {investments.investmentSavers.length}{' '}
              {investments.investmentSavers.length === 1 ? 'active Saver' : 'active Savers'}
            </span>
            <span>Live Up balance</span>
          </div>
        </div>

        <div className="up-kpi-card">
          <div className="up-kpi-header">
            <span className="up-kpi-label">Consistency</span>
            <CalendarCheck2 size={15} color="var(--up-emerald-strong)" />
          </div>
          <div className="up-kpi-main">
            <span className="up-kpi-value num">
              {investments.activeBucketsCount}/{investments.totalBucketsCount}
              <span style={{ fontSize: 13, fontWeight: 550, color: 'var(--up-text-muted)' }}>
                {' '}
                periods
              </span>
            </span>
          </div>
          <div className="up-kpi-sub num">
            <span>Peak {formatCents(investments.largestContributionCents, { compact: true })}</span>
            <span>
              Last{' '}
              {investments.lastContributionDate
                ? formatShortDate(investments.lastContributionDate)
                : 'None'}
            </span>
          </div>
        </div>
      </section>

      {/* Capital Flow Allocation Bar */}
      <section className="up-panel" aria-label="Where your cash went">
        <div className="up-panel-head">
          <div>
            <h2 className="up-panel-title">Where your cash went</h2>
            <p className="up-panel-sub">
              Separating true living costs from wealth deployed into investments and retained cash
            </p>
          </div>
          {investments.returnedCents > 0 && (
            <span className="up-delta is-neutral num">
              {formatCents(investments.returnedCents)} inflow / returned
            </span>
          )}
        </div>

        <div className="up-allocation-track" role="img" aria-label="Cash flow allocation bar">
          {allocation.livingPct > 0 && (
            <div
              className="up-alloc-seg"
              style={{ width: `${allocation.livingPct}%`, backgroundColor: 'var(--up-coral)' }}
              title={`True living spend: ${formatCents(allocation.living)}`}
            />
          )}
          {allocation.deployedPct > 0 && (
            <div
              className="up-alloc-seg"
              style={{ width: `${allocation.deployedPct}%`, backgroundColor: 'var(--up-emerald)' }}
              title={`Investments deployed: ${formatCents(allocation.deployed)}`}
            />
          )}
          {allocation.retainedPct > 0 && (
            <div
              className="up-alloc-seg"
              style={{ width: `${allocation.retainedPct}%`, backgroundColor: 'var(--up-indigo)' }}
              title={`Net retained cash: ${formatCents(allocation.retained)}`}
            />
          )}
        </div>

        <div className="up-alloc-stats num">
          <div className="up-alloc-item">
            <span className="up-alloc-label">
              <span className="up-cat-dot" style={{ backgroundColor: 'var(--up-coral)' }} />
              True living spend
            </span>
            <span className="up-alloc-val">{formatCents(allocation.living)}</span>
            <span className="up-brand-meta">{Math.round(allocation.livingPct)}% of cash flow</span>
          </div>

          <div className="up-alloc-item">
            <span className="up-alloc-label">
              <span className="up-cat-dot" style={{ backgroundColor: 'var(--up-emerald)' }} />
              Investments deployed
            </span>
            <span className="up-alloc-val" style={{ color: 'var(--up-emerald-strong)' }}>
              {formatCents(allocation.deployed)}
            </span>
            <span className="up-brand-meta">
              {Math.round(allocation.deployedPct)}% wealth building
            </span>
          </div>

          <div className="up-alloc-item">
            <span className="up-alloc-label">
              <span className="up-cat-dot" style={{ backgroundColor: 'var(--up-indigo)' }} />
              Net retained cash
            </span>
            <span className="up-alloc-val" style={{ color: 'var(--up-indigo-strong)' }}>
              {formatCents(allocation.retained)}
            </span>
            <span className="up-brand-meta">
              {investments.retainedCashCents < 0
                ? 'Drawn from savings buffer'
                : `${Math.round(allocation.retainedPct)}% unspent buffer`}
            </span>
          </div>
        </div>
      </section>

      {/* Main Chart + Platforms / Savers Breakdown */}
      <div className="up-overview-grid">
        <InvestmentGrowthChart
          buckets={investments.timeseries}
          onSelectBucket={handleSelectBucket}
        />

        <section className="up-panel">
          <div className="up-panel-head">
            <div>
              <h2 className="up-panel-title">Platforms &amp; destinations</h2>
              <p className="up-panel-sub">Click a platform to inspect every contribution</p>
            </div>
          </div>

          {investments.platforms.length === 0 ? (
            <p className="up-panel-sub">No investment destinations in this period.</p>
          ) : (
            <div className="up-cat-list">
              {investments.platforms.map((plat, idx) => {
                const color = PLATFORM_COLORS[idx % PLATFORM_COLORS.length];
                return (
                  <button
                    key={plat.merchantKey}
                    type="button"
                    className="up-cat-row"
                    onClick={() =>
                      onOpenDrilldown(
                        plat.merchantName,
                        `${plat.transactionCount} transfers · Avg ${formatExactCents(plat.avgContributionCents)}`,
                        {
                          merchantName: plat.merchantName,
                          onlyInvestments: true,
                          excludeInvestments: false,
                        },
                      )
                    }
                  >
                    <div className="up-cat-row-top">
                      <span className="up-cat-name-wrap">
                        <span className="up-cat-dot" style={{ backgroundColor: color }} />
                        <span className="up-cat-name">{plat.merchantName}</span>
                      </span>
                      <span className="up-cat-amounts num">
                        <span className="up-cat-val">{formatCents(plat.totalCents)}</span>
                        <span className="up-cat-pct">{Math.round(plat.sharePct)}%</span>
                      </span>
                    </div>
                    <div className="up-bar-track">
                      <div
                        className="up-bar-fill"
                        style={{
                          width: `${Math.min(100, Math.max(3, plat.sharePct))}%`,
                          backgroundColor: color,
                        }}
                      />
                    </div>
                    <div className="up-brand-meta num">
                      {plat.transactionCount}x · Avg {formatCents(plat.avgContributionCents)} · Last{' '}
                      {formatShortDate(plat.lastDate)}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {investments.investmentSavers.length > 0 && (
            <div
              style={{
                borderTop: '1px solid var(--up-border-subtle)',
                paddingTop: 12,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ fontSize: 13, fontWeight: 650, color: 'var(--up-text)' }}>
                Linked investment Savers
              </div>
              {investments.investmentSavers.map((saver) => (
                <div key={saver.id} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div className="up-saver-row num">
                    <span className="up-saver-name">{saver.name}</span>
                    <span style={{ fontWeight: 680, color: 'var(--up-emerald-strong)' }}>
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
                          backgroundColor: 'var(--up-teal)',
                        }}
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Contributions Ledger */}
      <section className="up-panel">
        <div className="up-panel-head">
          <div>
            <h2 className="up-panel-title">Contributions ledger</h2>
            <p className="up-panel-sub num">
              {filteredContributions.length} investment{' '}
              {filteredContributions.length === 1 ? 'transfer' : 'transfers'} in {meta.range.toUpperCase()}
            </p>
          </div>

          <div className="up-ledger-controls">
            <Search size={14} color="var(--up-text-muted)" />
            <input
              type="search"
              className="up-search-input"
              placeholder="Search broker, account, tag..."
              value={ledgerQuery}
              onChange={(e) => setLedgerQuery(e.target.value)}
            />
          </div>
        </div>

        {filteredContributions.length === 0 ? (
          <p className="up-panel-sub">No matching investment transfers.</p>
        ) : (
          <div className="up-merchant-list">
            {filteredContributions.slice(0, 40).map((item) => {
              const isReturn = item.direction === 'return';
              return (
                <button
                  key={item.id}
                  type="button"
                  className="up-merchant-row"
                  onClick={() =>
                    onOpenDrilldown(
                      item.merchantName,
                      `Investment history for ${item.merchantName}`,
                      {
                        merchantName: item.merchantName,
                        onlyInvestments: true,
                        excludeInvestments: false,
                      },
                    )
                  }
                >
                  <div className="up-merchant-info">
                    <span className="up-merchant-name">{item.merchantName}</span>
                    <span className="up-merchant-meta num">
                      {formatFullDate(item.date)} ·{' '}
                      {item.ownershipType === 'JOINT' ? '2Up Joint' : item.accountName}
                      {item.tags.length > 0 ? ` · ${item.tags.join(', ')}` : ''}
                    </span>
                  </div>
                  <div className="up-merchant-right num">
                    <div
                      className="up-merchant-amount"
                      style={{
                        color: isReturn ? 'var(--up-indigo-strong)' : 'var(--up-emerald-strong)',
                      }}
                    >
                      {isReturn ? '-' : '+'}
                      {formatExactCents(item.amountCents)}
                    </div>
                    <div className="up-merchant-meta">
                      {isReturn ? 'Inflow / return' : 'Contribution'}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>
        </>
      )}
    </>
  );
};
