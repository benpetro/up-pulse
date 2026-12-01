import React, { useMemo, useState } from 'react';
import {
  Home,
  Lock,
  PiggyBank,
  Search,
  Sparkles,
  Wallet,
} from 'lucide-react';
import type {
  DashboardSnapshot,
  EnrichedSaverSummary,
  TransactionsDrilldownInput,
} from '../../shared/types.js';
import { InterestTrendChart } from '../charts/InterestTrendChart.js';
import { clamp, formatCents, formatExactCents } from '../utils/format.js';

interface SavingsViewProps {
  snapshot: DashboardSnapshot;
  onOpenDrilldown: (title: string, subtitle: string, query: TransactionsDrilldownInput) => void;
}

type SaverFilter = 'all' | 'funded' | 'joint' | 'personal' | 'bills' | 'empty';
type SaverSort = 'balance' | 'interest' | 'goal' | 'name';

export const SavingsView: React.FC<SavingsViewProps> = ({
  snapshot,
  onOpenDrilldown,
}) => {
  const { savings, income, meta } = snapshot;
  const [filter, setFilter] = useState<SaverFilter>('all');
  const [sortBy, setSortBy] = useState<SaverSort>('balance');
  const [searchText, setSearchText] = useState('');

  const filterCounts = useMemo(() => {
    let funded = 0;
    let joint = 0;
    let personal = 0;
    let bills = 0;
    let empty = 0;
    for (const s of savings.savers) {
      if (s.balanceCents > 0) funded += 1;
      else empty += 1;
      if (s.ownershipType === 'JOINT') joint += 1;
      else personal += 1;
      if (s.isBillBuffer) bills += 1;
    }
    return {
      all: savings.savers.length,
      funded,
      joint,
      personal,
      bills,
      empty,
    };
  }, [savings.savers]);

  const visibleSavers = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    const list = savings.savers.filter((s) => {
      if (filter === 'funded' && s.balanceCents <= 0) return false;
      if (filter === 'empty' && s.balanceCents > 0) return false;
      if (filter === 'joint' && s.ownershipType !== 'JOINT') return false;
      if (filter === 'personal' && s.ownershipType === 'JOINT') return false;
      if (filter === 'bills' && !s.isBillBuffer) return false;
      if (q && !s.name.toLowerCase().includes(q)) return false;
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'balance') {
        return b.balanceCents - a.balanceCents || b.interestEarnedCents - a.interestEarnedCents;
      }
      if (sortBy === 'interest') {
        return b.interestEarnedCents - a.interestEarnedCents || b.balanceCents - a.balanceCents;
      }
      if (sortBy === 'goal') {
        const aProg = a.progressPct ?? -1;
        const bProg = b.progressPct ?? -1;
        return bProg - aProg || b.balanceCents - a.balanceCents;
      }
      return a.name.localeCompare(b.name);
    });
  }, [savings.savers, filter, sortBy, searchText]);

  const hasHomeLoan = savings.homeLoans.length > 0;
  const totalCashOffsetCents = savings.transactionalTotalCents + savings.totalSaversCents;
  const offsetBarRatio =
    savings.homeLoanDebtCents > 0
      ? clamp((totalCashOffsetCents / savings.homeLoanDebtCents) * 100, 0, 100)
      : 100;

  const handleOpenSaver = (saver: EnrichedSaverSummary) => {
    const ownerLabel = saver.ownershipType === 'JOINT' ? '2Up Joint Saver' : 'Personal Saver';
    onOpenDrilldown(
      saver.name,
      `${ownerLabel} · Balance ${formatExactCents(saver.balanceCents)}`,
      {
        accountId: saver.accountId,
        onlySpending: false,
        excludeInvestments: false,
      },
    );
  };

  return (
    <>
      {/* 4-Card Hero Strip */}
      <section className="up-kpi-grid" aria-label="Savings and Home Loan metrics">
        <div className="up-kpi-card is-wealth">
          <div className="up-kpi-header">
            <span className="up-kpi-label">Total Up Savers</span>
            <PiggyBank size={15} color="var(--up-emerald-strong)" />
          </div>
          <div className="up-kpi-main">
            <span className="up-kpi-value num">{formatCents(savings.totalSaversCents)}</span>
          </div>
          <div className="up-kpi-sub num">
            <span>
              {savings.fundedSaverCount}/{savings.totalSaverCount} funded
            </span>
            <span>
              2Up {formatCents(savings.jointSaversCents, { compact: true })} · Pers{' '}
              {formatCents(savings.personalSaversCents, { compact: true })}
            </span>
          </div>
        </div>

        {hasHomeLoan ? (
          <div className="up-kpi-card is-indigo">
            <div className="up-kpi-header">
              <span className="up-kpi-label">Home Loan balance</span>
              {savings.offsetCoveragePct !== null && (
                <span
                  className={`up-delta num ${
                    savings.offsetCoveragePct >= 100 ? 'is-down' : 'is-warn'
                  }`}
                >
                  {savings.offsetCoveragePct >= 100
                    ? '100% offset'
                    : `${Math.round(savings.offsetCoveragePct)}% offset`}
                </span>
              )}
            </div>
            <div className="up-kpi-main">
              <span className="up-kpi-value num" style={{ color: 'var(--up-indigo-strong)' }}>
                {formatCents(savings.homeLoanTotalCents)}
              </span>
            </div>
            <div className="up-kpi-sub num">
              <span>{savings.homeLoans.length} active loan</span>
              <span>
                {savings.offsetSurplusCents >= 0
                  ? `+${formatCents(savings.offsetSurplusCents, { compact: true })} surplus`
                  : `${formatCents(Math.abs(savings.offsetSurplusCents), { compact: true })} un-offset`}
              </span>
            </div>
          </div>
        ) : (
          <div className="up-kpi-card">
            <div className="up-kpi-header">
              <span className="up-kpi-label">Total liquid cash</span>
              <Wallet size={15} color="var(--up-teal-strong)" />
            </div>
            <div className="up-kpi-main">
              <span className="up-kpi-value num">{formatCents(totalCashOffsetCents)}</span>
            </div>
            <div className="up-kpi-sub num">
              <span>Spending {formatCents(savings.transactionalTotalCents, { compact: true })}</span>
              <span>Bill buffers {formatCents(savings.billBuffersTotalCents, { compact: true })}</span>
            </div>
          </div>
        )}

        <div className="up-kpi-card">
          <div className="up-kpi-header">
            <span className="up-kpi-label">Net cash position</span>
            <Wallet size={15} color="var(--up-text-muted)" />
          </div>
          <div className="up-kpi-main">
            <span
              className="up-kpi-value num"
              style={{
                color:
                  savings.netCashPositionCents >= 0
                    ? 'var(--up-emerald-strong)'
                    : 'var(--up-coral-strong)',
              }}
            >
              {formatCents(savings.netCashPositionCents, { showSign: savings.netCashPositionCents < 0 })}
            </span>
          </div>
          <div className="up-kpi-sub num">
            <span>Spending + Savers {hasHomeLoan ? '+ Loan' : ''}</span>
          </div>
        </div>

        <button
          type="button"
          className="up-kpi-card is-clickable"
          onClick={() =>
            onOpenDrilldown(
              'Interest Accrued',
              `${income.interestCount} interest payments in ${meta.range.toUpperCase()}`,
              { onlyInflows: true, inflowKind: 'interest', excludeInvestments: false },
            )
          }
        >
          <div className="up-kpi-header">
            <span className="up-kpi-label">Interest accrued ({meta.range.toUpperCase()})</span>
            <Sparkles size={15} color="var(--up-zap-strong)" />
          </div>
          <div className="up-kpi-main">
            <span className="up-kpi-value num" style={{ color: 'var(--up-zap-strong)' }}>
              {formatExactCents(savings.interestEarnedInRangeCents)}
            </span>
          </div>
          <div className="up-kpi-sub num">
            <span>{formatExactCents(savings.monthlyInterestAvgCents)}/mo avg</span>
            <span>~{formatCents(savings.annualisedInterestCents, { decimals: 0 })}/yr</span>
          </div>
        </button>
      </section>

      {/* Home Loan & Offset Spotlight Card */}
      {hasHomeLoan && (
        <section className="up-offset-card" aria-label="Home Loan and Offset Coverage">
          <div className="up-offset-head">
            <div>
              <h2 className="up-panel-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                <Home size={16} color="var(--up-indigo-strong)" />
                Home Loan &amp; Offset Spotlight
              </h2>
              <p className="up-panel-sub">
                Comparing live Up Savers + Spending cash against Home Loan principal
              </p>
            </div>

            {savings.offsetCoveragePct !== null && (
              <span
                className={`up-delta num ${
                  savings.offsetCoveragePct >= 100 ? 'is-down' : 'is-warn'
                }`}
              >
                {savings.offsetCoveragePct.toFixed(0)}% offset coverage
              </span>
            )}
          </div>

          <div className="up-allocation-track" role="img" aria-label="Offset coverage bar">
            <div
              className="up-alloc-seg"
              style={{
                width: `${offsetBarRatio}%`,
                background: 'linear-gradient(90deg, var(--up-emerald), var(--up-teal))',
              }}
            />
          </div>

          <div className="up-offset-metrics num">
            {savings.homeLoans.map((loan) => (
              <button
                key={loan.id}
                type="button"
                className="up-alloc-item"
                style={{
                  border: '1px solid var(--up-border)',
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
                onClick={() =>
                  onOpenDrilldown(
                    loan.displayName,
                    `Home Loan activity · Current balance ${formatExactCents(loan.balanceCents)}`,
                    { accountId: loan.id, onlySpending: false, excludeInvestments: false },
                  )
                }
              >
                <span className="up-alloc-label">{loan.displayName}</span>
                <span className="up-alloc-val" style={{ color: 'var(--up-indigo-strong)' }}>
                  {formatExactCents(loan.balanceCents)}
                </span>
                <span className="up-brand-meta">
                  {loan.recentActivityCount} txns · Click to inspect
                </span>
              </button>
            ))}

            <div className="up-alloc-item">
              <span className="up-alloc-label">Total offset cash (Savers + Spending)</span>
              <span className="up-alloc-val" style={{ color: 'var(--up-emerald-strong)' }}>
                {formatExactCents(totalCashOffsetCents)}
              </span>
              <span className="up-brand-meta">
                Savers {formatCents(savings.totalSaversCents, { compact: true })} + Spending{' '}
                {formatCents(savings.transactionalTotalCents, { compact: true })}
              </span>
            </div>

            <div className="up-alloc-item">
              <span className="up-alloc-label">
                {savings.offsetSurplusCents >= 0 ? 'Net offset surplus' : 'Remaining un-offset'}
              </span>
              <span
                className="up-alloc-val"
                style={{
                  color:
                    savings.offsetSurplusCents >= 0
                      ? 'var(--up-emerald-strong)'
                      : 'var(--up-coral-strong)',
                }}
              >
                {formatExactCents(savings.offsetSurplusCents, savings.offsetSurplusCents > 0)}
              </span>
              <span className="up-brand-meta">
                {savings.offsetSurplusCents >= 0
                  ? 'Loan fully offset by cash reserves'
                  : 'Amount still accruing home loan interest'}
              </span>
            </div>
          </div>
        </section>
      )}

      {/* Interest Accrued Trend + Top Interest-Earning Savers */}
      <div className="up-overview-grid">
        <InterestTrendChart
          buckets={income.interestTimeseries}
          monthlyAvgCents={savings.monthlyInterestAvgCents}
          onSelectBucket={(bucket) =>
            onOpenDrilldown(
              `Interest accrued in ${bucket.label}`,
              `${bucket.transactionCount} payouts totaling ${formatExactCents(bucket.interestCents)}`,
              {
                month: bucket.key,
                onlyInflows: true,
                inflowKind: 'interest',
                excludeInvestments: false,
              },
            )
          }
        />

        <section className="up-panel">
          <div className="up-panel-head">
            <div>
              <h2 className="up-panel-title">Top interest earners</h2>
              <p className="up-panel-sub">Savers generating the most interest in {meta.range.toUpperCase()}</p>
            </div>
          </div>

          {income.interestBySaver.length === 0 ? (
            <p className="up-panel-sub">No interest-earning Savers detected in this range.</p>
          ) : (
            <div className="up-merchant-list">
              {income.interestBySaver.slice(0, 7).map((row) => (
                <button
                  key={row.accountId}
                  type="button"
                  className="up-merchant-row"
                  onClick={() =>
                    onOpenDrilldown(
                      `${row.accountName} interest`,
                      `${row.count} interest payments totaling ${formatExactCents(row.totalCents)}`,
                      {
                        accountId: row.accountId,
                        onlyInflows: true,
                        inflowKind: 'interest',
                        excludeInvestments: false,
                      },
                    )
                  }
                >
                  <div className="up-merchant-info">
                    <span className="up-merchant-name">{row.accountName}</span>
                    <span className="up-merchant-meta num">
                      {row.ownershipType === 'JOINT' ? '2Up Joint' : 'Personal'} · {row.count}{' '}
                      {row.count === 1 ? 'payout' : 'payouts'}
                    </span>
                  </div>
                  <div className="up-merchant-right num">
                    <div
                      className="up-merchant-amount"
                      style={{ color: 'var(--up-zap-strong)' }}
                    >
                      +{formatExactCents(row.totalCents)}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* All Up Savers Directory */}
      <section className="up-panel" aria-label="All Up Savers directory">
        <div className="up-panel-head">
          <div>
            <h2 className="up-panel-title">All Up Savers ({savings.totalSaverCount})</h2>
            <p className="up-panel-sub">
              Showing {visibleSavers.length} of {savings.totalSaverCount} Savers. Click any Saver to inspect its transactions
            </p>
          </div>
        </div>

        <div className="up-savers-toolbar">
          <div className="up-segmented" role="group" aria-label="Filter Savers">
            {(
              [
                { id: 'all', label: `All (${filterCounts.all})` },
                { id: 'funded', label: `Funded (${filterCounts.funded})` },
                { id: 'joint', label: `2Up Joint (${filterCounts.joint})` },
                { id: 'personal', label: `Personal (${filterCounts.personal})` },
                { id: 'bills', label: `Bill Buffers (${filterCounts.bills})` },
                { id: 'empty', label: `Empty (${filterCounts.empty})` },
              ] as Array<{ id: SaverFilter; label: string }>
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                className={`up-seg-btn num ${filter === item.id ? 'is-active' : ''}`}
                onClick={() => setFilter(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="up-savers-search-row">
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: '1 1 160px', minWidth: 140 }}>
              <Search size={14} color="var(--up-text-muted)" />
              <input
                type="search"
                className="up-search-input"
                placeholder="Search Savers..."
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
              />
            </div>

            <select
              className="up-search-input"
              style={{ width: 'auto', minWidth: 126 }}
              aria-label="Sort Savers"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SaverSort)}
            >
              <option value="balance">Sort: Balance</option>
              <option value="interest">Sort: Interest</option>
              <option value="goal">Sort: Goal %</option>
              <option value="name">Sort: Name</option>
            </select>
          </div>
        </div>

        {visibleSavers.length === 0 ? (
          <p className="up-panel-sub">No Savers match the current filter or search.</p>
        ) : (
          <div className="up-savers-grid">
            {visibleSavers.map((saver) => {
              const isEmpty = saver.balanceCents <= 0;
              return (
                <button
                  key={saver.id}
                  type="button"
                  className={`up-saver-card ${isEmpty ? 'is-empty' : ''}`}
                  onClick={() => handleOpenSaver(saver)}
                >
                  <div className="up-saver-card-top">
                    <span className="up-saver-card-name" title={saver.name}>
                      {saver.name}
                    </span>
                    <span className="up-saver-badges">
                      <span
                        className={`up-saver-badge ${
                          saver.ownershipType === 'JOINT' ? 'is-joint' : ''
                        }`}
                      >
                        {saver.ownershipType === 'JOINT' ? '2Up' : 'Personal'}
                      </span>
                      {saver.isBillBuffer && (
                        <span className="up-saver-badge is-bill">Bill</span>
                      )}
                      {saver.locked && (
                        <span className="up-saver-badge is-locked" title="Locked Saver">
                          <Lock size={10} />
                        </span>
                      )}
                    </span>
                  </div>

                  <div className="up-saver-card-bal num">
                    {formatExactCents(saver.balanceCents)}
                  </div>

                  {saver.goalAmountCents !== null && saver.progressPct !== null && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <div className="up-bar-track">
                        <div
                          className="up-bar-fill"
                          style={{
                            width: `${clamp(saver.progressPct, 2, 100)}%`,
                            backgroundColor: 'var(--up-emerald)',
                          }}
                        />
                      </div>
                      <div className="up-saver-card-meta num">
                        <span>{Math.round(saver.progressPct)}% of goal</span>
                        <span>{formatCents(saver.goalAmountCents, { compact: true, decimals: 0 })}</span>
                      </div>
                    </div>
                  )}

                  <div className="up-saver-card-meta num">
                    {saver.interestEarnedCents > 0 ? (
                      <span style={{ color: 'var(--up-zap-strong)', fontWeight: 650 }}>
                        +{formatExactCents(saver.interestEarnedCents)} interest
                      </span>
                    ) : (
                      <span>{saver.transactionCount} txns in range</span>
                    )}
                    {saver.interestEarnedCents > 0 && (
                      <span>{saver.transactionCount} txns</span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </>
  );
};
