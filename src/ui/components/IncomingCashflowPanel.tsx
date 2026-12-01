import React from 'react';
import {
  ArrowRight,
  Briefcase,
  Coins,
  Sparkles,
} from 'lucide-react';
import type {
  DashboardSnapshot,
  DashboardTab,
  TransactionsDrilldownInput,
  WageCadence,
} from '../../shared/types.js';
import { formatCents, formatExactCents } from '../utils/format.js';

interface IncomingCashflowPanelProps {
  snapshot: DashboardSnapshot;
  onNavigateTab: (tab: DashboardTab) => void;
  onOpenDrilldown: (title: string, subtitle: string, query: TransactionsDrilldownInput) => void;
}

function formatWageCadence(cadence: WageCadence): string {
  const map: Record<WageCadence, string> = {
    weekly: 'Weekly',
    fortnightly: 'Fortnightly',
    monthly: 'Monthly',
    irregular: 'Periodic',
  };
  return map[cadence] ?? cadence;
}

const InterestMiniSparkline: React.FC<{ values: number[] }> = ({ values }) => {
  if (values.length < 2) return null;
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const span = Math.max(max - min, 1);
  const w = 64;
  const h = 22;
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
        stroke="var(--up-zap)"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={pts}
      />
    </svg>
  );
};

export const IncomingCashflowPanel: React.FC<IncomingCashflowPanelProps> = ({
  snapshot,
  onNavigateTab,
  onOpenDrilldown,
}) => {
  const { income, meta } = snapshot;
  if (!income || income.totalIncomingCents <= 0) {
    return null;
  }

  const wagesPct = Math.max(0, Math.min(100, income.wagesSharePct));
  const interestPct = Math.max(0, Math.min(100, income.interestSharePct));
  const otherPct = Math.max(0, Math.min(100, income.otherSharePct));
  const interestSpark = income.interestTimeseries.slice(-12).map((b) => b.interestCents);

  return (
    <section className="up-panel" aria-label="Incoming cashflow breakdown">
      <div className="up-panel-head">
        <div>
          <h2 className="up-panel-title">
            Incoming cashflow ({meta.range.toUpperCase()}):{' '}
            <span className="num" style={{ color: 'var(--up-emerald-strong)' }}>
              {formatCents(income.totalIncomingCents)}
            </span>
          </h2>
          <p className="up-panel-sub">
            External inflows split across wages, Saver interest accrued, and other deposits. Click any card to inspect
          </p>
        </div>

        <button
          type="button"
          className="up-link-btn"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            fontSize: 12.5,
            color: 'var(--up-emerald-strong)',
          }}
          onClick={() => onNavigateTab('savings')}
        >
          <span>View all Savers &amp; Home Loan</span>
          <ArrowRight size={14} />
        </button>
      </div>

      {/* Additive 3-Segment Proportional Bar */}
      <div className="up-allocation-track" role="img" aria-label="Incoming cashflow composition">
        {wagesPct > 0 && (
          <div
            className="up-alloc-seg"
            style={{ width: `${wagesPct}%`, backgroundColor: 'var(--up-emerald)' }}
            title={`Wages & Salary: ${formatCents(income.wagesCents)} (${wagesPct.toFixed(1)}%)`}
          />
        )}
        {interestPct > 0 && (
          <div
            className="up-alloc-seg"
            style={{
              width: `${Math.max(interestPct, income.interestCents > 0 ? 1.2 : 0)}%`,
              backgroundColor: 'var(--up-zap)',
            }}
            title={`Interest Accrued: ${formatExactCents(income.interestCents)} (${interestPct.toFixed(1)}%)`}
          />
        )}
        {otherPct > 0 && (
          <div
            className="up-alloc-seg"
            style={{ width: `${otherPct}%`, backgroundColor: 'var(--up-info)' }}
            title={`Other Incoming: ${formatCents(income.otherIncomingCents)} (${otherPct.toFixed(1)}%)`}
          />
        )}
      </div>

      {/* 3 Interactive Breakdown Sub-Cards */}
      <div className="up-inflow-grid">
        {/* Wages & Salary */}
        <button
          type="button"
          className="up-inflow-card is-wages"
          onClick={() =>
            onOpenDrilldown(
              'Wages & Salary',
              `${income.wagesCount} pay deposits totaling ${formatExactCents(income.wagesCents)}`,
              { onlyInflows: true, inflowKind: 'wages', excludeInvestments: false },
            )
          }
        >
          <div className="up-inflow-card-head">
            <span className="up-inflow-card-title">
              <Briefcase size={14} color="var(--up-emerald-strong)" />
              Wages &amp; salary
            </span>
            <span className="up-delta is-down num">{Math.round(wagesPct)}%</span>
          </div>

          <div className="up-inflow-amount-row">
            <span className="up-inflow-amount num" style={{ color: 'var(--up-emerald-strong)' }}>
              {formatCents(income.wagesCents)}
            </span>
            <span className="up-brand-meta num">
              {income.wagesCount}x · avg {formatCents(income.avgWageCents, { compact: true })}
            </span>
          </div>

          {income.wageSources.length > 0 ? (
            <div className="up-inflow-sources">
              {income.wageSources.slice(0, 2).map((src) => (
                <div key={src.merchantKey} className="up-inflow-source-row num">
                  <span className="up-inflow-source-name" title={src.displayName}>
                    {src.displayName}
                  </span>
                  <span style={{ flexShrink: 0, fontWeight: 600 }}>
                    {formatWageCadence(src.cadence)}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <span className="up-brand-meta">No recurring salary deposits detected in range</span>
          )}
        </button>

        {/* Interest Accrued */}
        <button
          type="button"
          className="up-inflow-card is-interest"
          onClick={() =>
            onOpenDrilldown(
              'Interest Accrued',
              `${income.interestCount} interest payments across ${income.interestSaversCount} Savers`,
              { onlyInflows: true, inflowKind: 'interest', excludeInvestments: false },
            )
          }
        >
          <div className="up-inflow-card-head">
            <span className="up-inflow-card-title">
              <Sparkles size={14} color="var(--up-zap-strong)" />
              Interest accrued
            </span>
            <span className="up-delta is-warn num">
              {interestPct >= 1 ? `${interestPct.toFixed(1)}%` : `${interestPct.toFixed(2)}%`}
            </span>
          </div>

          <div className="up-inflow-amount-row">
            <span className="up-inflow-amount num" style={{ color: 'var(--up-zap-strong)' }}>
              {formatExactCents(income.interestCents)}
            </span>
            <InterestMiniSparkline values={interestSpark} />
          </div>

          <div className="up-inflow-sources">
            <div className="up-inflow-source-row num">
              <span>Monthly avg</span>
              <strong>{formatExactCents(income.monthlyInterestAvgCents)}/mo</strong>
            </div>
            <div className="up-inflow-source-row num">
              <span>{income.interestSaversCount} Savers earning</span>
              <strong>~{formatCents(income.annualisedInterestCents, { decimals: 0 })}/yr</strong>
            </div>
          </div>
        </button>

        {/* Other Incoming */}
        <button
          type="button"
          className="up-inflow-card is-other"
          onClick={() =>
            onOpenDrilldown(
              'Other Incoming',
              `${income.otherCount} external credits totaling ${formatExactCents(income.otherIncomingCents)}`,
              { onlyInflows: true, inflowKind: 'other', excludeInvestments: false },
            )
          }
        >
          <div className="up-inflow-card-head">
            <span className="up-inflow-card-title">
              <Coins size={14} color="var(--up-info)" />
              Other incoming
            </span>
            <span className="up-delta is-neutral num">{Math.round(otherPct)}%</span>
          </div>

          <div className="up-inflow-amount-row">
            <span className="up-inflow-amount num">{formatCents(income.otherIncomingCents)}</span>
            <span className="up-brand-meta num">{income.otherCount} deposits</span>
          </div>

          {income.otherSources.length > 0 ? (
            <div className="up-inflow-sources">
              {income.otherSources.slice(0, 2).map((src) => (
                <div key={src.merchantKey} className="up-inflow-source-row num">
                  <span className="up-inflow-source-name" title={src.displayName}>
                    {src.displayName}
                  </span>
                  <strong style={{ flexShrink: 0 }}>
                    {formatCents(src.totalCents, { compact: true })}
                  </strong>
                </div>
              ))}
            </div>
          ) : (
            <span className="up-brand-meta">Refunds, reimbursements, and other external credits</span>
          )}
        </button>
      </div>
    </section>
  );
};
