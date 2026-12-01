import React, { useEffect, useMemo, useState } from 'react';
import { ChevronUp, Coffee, HelpCircle, RotateCcw, Sparkles } from 'lucide-react';
import type {
  DashboardSnapshot,
  LeakCandidate,
  LeakKind,
  SaveTriageStateInput,
  TransactionsDrilldownInput,
  TriageStatus,
} from '../../shared/types.js';
import { SavingsGauge } from '../charts/SavingsGauge.js';
import {
  formatCents,
  formatExactCents,
  formatLeakKind,
  formatPercent,
} from '../utils/format.js';

interface LeakHunterProps {
  snapshot: DashboardSnapshot;
  onOpenDrilldown: (title: string, subtitle: string, query: TransactionsDrilldownInput) => void;
  onSaveTriage: (input: SaveTriageStateInput) => Promise<unknown>;
}

type KindFilter = 'all' | 'subscriptions' | 'convenience_drain' | 'merchant_spike' | 'category_overlap';

const FILTER_HELPERS: Record<KindFilter, string> = {
  all: 'All detected patterns sorted by highest yearly savings potential. Mark essentials to sharpen your total.',
  subscriptions:
    'Recurring charges that look discretionary or jumped in price. Flip a toggle to simulate cancelling, or trim price-creeping plans.',
  convenience_drain:
    'Frequent discretionary categories like takeaway, cafes, or rideshare. Drag Trim % sliders to see what cutting back saves.',
  merchant_spike:
    'Merchants whose recent spend jumped compared to the prior period. Mark essential stores like groceries to clear them out.',
  category_overlap:
    'Multiple active services in the same category. Use the slider to model consolidating down to fewer providers.',
};

export const LeakHunter: React.FC<LeakHunterProps> = ({
  snapshot,
  onOpenDrilldown,
  onSaveTriage,
}) => {
  const { leaks, balances } = snapshot;
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [showTriagedOut, setShowTriagedOut] = useState(false);
  const [showGuide, setShowGuide] = useState(true);

  // Map of leak.id -> reduction % (0..100) for live What-If Savings Simulator
  const [reductions, setReductions] = useState<Record<string, number>>({});

  // Seed default reductions when new leak IDs arrive without overwriting user edits
  useEffect(() => {
    setReductions((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const c of leaks.candidates) {
        if (next[c.id] === undefined) {
          const excluded = c.triageStatus === 'essential' || c.triageStatus === 'cancelled';
          next[c.id] = excluded ? 0 : c.defaultReductionPct;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [leaks.candidates]);

  const activeCandidates = useMemo(
    () =>
      leaks.candidates.filter(
        (c) => c.triageStatus !== 'essential' && c.triageStatus !== 'cancelled',
      ),
    [leaks.candidates],
  );

  const visibleCandidates = useMemo(() => {
    return leaks.candidates.filter((c) => {
      const excluded = c.triageStatus === 'essential' || c.triageStatus === 'cancelled';
      if (!showTriagedOut && excluded) return false;
      if (kindFilter === 'all') return true;
      if (kindFilter === 'subscriptions') {
        return c.kind === 'subscription' || c.kind === 'price_creep';
      }
      return c.kind === kindFilter;
    });
  }, [leaks.candidates, kindFilter, showTriagedOut]);

  const simulatorTotals = useMemo(() => {
    let projectedAnnualCents = 0;
    let maxAnnualCents = 0;
    let activeTweakedCount = 0;

    for (const c of activeCandidates) {
      maxAnnualCents += c.annualCostCents;
      const pct = reductions[c.id] ?? c.defaultReductionPct;
      if (pct > 0) {
        activeTweakedCount += 1;
        projectedAnnualCents += Math.round((c.annualCostCents * pct) / 100);
      }
    }

    return {
      projectedAnnualCents,
      projectedMonthlyCents: Math.round(projectedAnnualCents / 12),
      maxAnnualCents,
      activeTweakedCount,
    };
  }, [activeCandidates, reductions]);

  const applyPreset = (mode: 'recommended' | 'half' | 'all' | 'reset') => {
    const next: Record<string, number> = {};
    for (const c of leaks.candidates) {
      const excluded = c.triageStatus === 'essential' || c.triageStatus === 'cancelled';
      if (excluded || mode === 'reset') {
        next[c.id] = 0;
      } else if (mode === 'recommended') {
        next[c.id] = c.defaultReductionPct;
      } else if (mode === 'half') {
        next[c.id] = 50;
      } else {
        next[c.id] = 100;
      }
    }
    setReductions(next);
  };

  const handleTriage = (cand: LeakCandidate, target: TriageStatus) => {
    const resolved = cand.triageStatus === target ? 'default' : target;
    if (resolved === 'essential' || resolved === 'cancelled') {
      setReductions((prev) => ({ ...prev, [cand.id]: 0 }));
    } else if (resolved === 'avoidable') {
      setReductions((prev) => ({
        ...prev,
        [cand.id]: prev[cand.id] > 0 ? prev[cand.id] : cand.defaultReductionPct || 50,
      }));
    }
    void onSaveTriage({ itemId: cand.id, status: resolved });
  };

  const handleInspectCandidate = (cand: LeakCandidate) => {
    if (cand.merchantName) {
      onOpenDrilldown(cand.title, cand.reason, {
        merchantName: cand.merchantName,
        onlySpending: true,
      });
    } else if (cand.categoryId) {
      onOpenDrilldown(cand.title, cand.reason, {
        categoryId: cand.categoryId,
        onlySpending: true,
      });
    } else {
      onOpenDrilldown(cand.title, cand.reason, { onlySpending: true });
    }
  };

  const isBinaryKind = (kind: LeakKind) => kind === 'subscription';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Collapsible 3-Step Guide Strip */}
      {showGuide ? (
        <section className="up-guide-panel" aria-label="How Leak Hunter works">
          <div className="up-panel-head" style={{ alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <HelpCircle size={16} color="var(--up-coral-strong)" />
              <h2 className="up-panel-title">How Leak Hunter works</h2>
            </div>
            <button
              type="button"
              className="up-icon-btn"
              style={{ height: 28, padding: '0 10px', fontSize: 12.5 }}
              onClick={() => setShowGuide(false)}
              aria-expanded={true}
            >
              <ChevronUp size={14} />
              <span>Hide guide</span>
            </button>
          </div>

          <p className="up-guide-intro">
            Leak Hunter scans your Up history for recurring charges, spending spikes, overlapping services, and frequent small purchases that may be avoidable.
          </p>

          <div className="up-guide-steps">
            <div className="up-guide-step">
              <span className="up-guide-num num" aria-hidden="true">1</span>
              <div className="up-guide-step-body">
                <span className="up-guide-step-title">Triage real costs</span>
                <p className="up-guide-step-desc">
                  Click <strong>Essential</strong> (e.g. groceries, insurance) or <strong>Dismiss</strong> (one-offs) to exclude items from your savings total. Choices save automatically; tick <strong>Show triaged</strong> to undo anytime.
                </p>
              </div>
            </div>

            <div className="up-guide-step">
              <span className="up-guide-num num" aria-hidden="true">2</span>
              <div className="up-guide-step-body">
                <span className="up-guide-step-title">Simulate cuts</span>
                <p className="up-guide-step-desc">
                  Drag any <strong>Trim %</strong> slider, flip subscription toggles, or use <strong>Smart trim / 50% cut / Cut all</strong> to test savings. Read-only: nothing changes in Up Bank.
                </p>
              </div>
            </div>

            <div className="up-guide-step">
              <span className="up-guide-num num" aria-hidden="true">3</span>
              <div className="up-guide-step-body">
                <span className="up-guide-step-title">Inspect &amp; plan</span>
                <p className="up-guide-step-desc">
                  Click any leak card or small-purchase pill to inspect the actual Up transactions, and see how simulated savings boost your <strong>Up Savers</strong>.
                </p>
              </div>
            </div>
          </div>
        </section>
      ) : (
        <div className="up-guide-collapsed">
          <span className="up-brand-meta">
            Model cuts safely (read-only) and triage essentials out of your savings total.
          </span>
          <button
            type="button"
            className="up-icon-btn"
            style={{ height: 28, padding: '0 10px', fontSize: 12.5, flexShrink: 0 }}
            onClick={() => setShowGuide(true)}
            aria-expanded={false}
          >
            <HelpCircle size={14} />
            <span>How it works</span>
          </button>
        </div>
      )}

      <div className="up-sim-layout">
      {/* Left Column: Micro-Spend Banner + Categorized Leak Cards */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 }}>
        {/* Micro-Spend & Convenience Drain Spotlight */}
        {leaks.microSpend.count > 0 && (
          <section className="up-panel">
            <div className="up-panel-head">
              <div>
                <h2 className="up-panel-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                  <Coffee size={16} color="var(--up-coral-strong)" />
                  Small purchase drain (under {formatCents(leaks.microSpend.thresholdCents, { decimals: 0 })})
                </h2>
                <p className="up-panel-sub num">
                  {leaks.microSpend.count} trips × {formatExactCents(leaks.microSpend.avgTicketCents)} avg ={' '}
                  <strong>{formatCents(leaks.microSpend.annualCents, { decimals: 0 })}/yr</strong>{' '}
                  ({formatCents(leaks.microSpend.monthlyCents, { decimals: 0 })}/mo)
                </p>
              </div>
            </div>

            {leaks.microSpend.topCategories.length > 0 && (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {leaks.microSpend.topCategories.slice(0, 5).map((cat) => (
                  <button
                    key={cat.categoryId}
                    type="button"
                    className="up-icon-btn num"
                    onClick={() =>
                      onOpenDrilldown(
                        `${cat.categoryName} micro-spend`,
                        `${cat.count} small purchases totaling ${formatExactCents(cat.totalCents)}`,
                        { categoryId: cat.categoryId, onlySpending: true },
                      )
                    }
                  >
                    <span>{cat.categoryName}</span>
                    <strong style={{ color: 'var(--up-coral-strong)' }}>
                      {formatCents(cat.totalCents)}
                    </strong>
                    <span style={{ color: 'var(--up-text-muted)' }}>({cat.count}x)</span>
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Filter Controls + Dynamic Helper */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap',
            }}
          >
            <div className="up-segmented" role="group" aria-label="Filter leaks by type">
              {[
                { id: 'all', label: 'All leaks' },
                { id: 'subscriptions', label: 'Subscriptions & creep' },
                { id: 'convenience_drain', label: 'Convenience' },
                { id: 'merchant_spike', label: 'Spikes' },
                { id: 'category_overlap', label: 'Overlaps' },
              ].map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`up-seg-btn ${kindFilter === item.id ? 'is-active' : ''}`}
                  onClick={() => setKindFilter(item.id as KindFilter)}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <label
              title="Show items you marked as Essential or Dismissed so you can review or undo them"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 12.5,
                color: 'var(--up-text-secondary)',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={showTriagedOut}
                onChange={(e) => setShowTriagedOut(e.target.checked)}
              />
              Show triaged
            </label>
          </div>

          <p className="up-filter-helper" role="status">
            {FILTER_HELPERS[kindFilter]}
          </p>
        </div>

        {/* Leak Cards List */}
        {visibleCandidates.length === 0 ? (
          <div className="up-state-box">
            <Sparkles size={22} color="var(--up-emerald-strong)" />
            <div style={{ fontWeight: 650 }}>No avoidable leaks in this filter</div>
            <p className="up-panel-sub" style={{ maxWidth: 360 }}>
              Try expanding your time range to 6M or 12M, or switch account scopes to uncover more patterns.
            </p>
          </div>
        ) : (
          <div className="up-leak-list">
            {visibleCandidates.map((cand) => {
              const excluded =
                cand.triageStatus === 'essential' || cand.triageStatus === 'cancelled';
              const pct = excluded ? 0 : (reductions[cand.id] ?? cand.defaultReductionPct);
              const savedAnnualCents = Math.round((cand.annualCostCents * pct) / 100);
              const binary = isBinaryKind(cand.kind);

              return (
                <article
                  key={cand.id}
                  className={`up-leak-row ${pct > 0 && !excluded ? 'is-simulated' : ''} ${
                    excluded ? 'is-muted' : ''
                  }`}
                >
                  <div className="up-leak-top">
                    <div className="up-leak-title-col">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="up-link-btn"
                          style={{ fontSize: 14.5 }}
                          onClick={() => handleInspectCandidate(cand)}
                        >
                          {cand.title}
                        </button>
                        <span
                          className={`up-delta ${
                            cand.severity === 'high'
                              ? 'is-up'
                              : cand.severity === 'medium'
                                ? 'is-warn'
                                : 'is-neutral'
                          }`}
                        >
                          {formatLeakKind(cand.kind)}
                        </span>
                      </div>
                      <p className="up-leak-detail">{cand.reason}</p>
                      <span className="up-brand-meta num">
                        {cand.frequencyLabel}
                        {cand.evidence.transactionCount > 0
                          ? ` · ${cand.evidence.transactionCount} txns × ${formatExactCents(cand.evidence.avgTicketCents)} avg`
                          : ''}
                        {cand.evidence.changePct !== null
                          ? ` · ${formatPercent(cand.evidence.changePct)} trend`
                          : ''}
                      </span>
                    </div>

                    <div className="up-leak-cost-col num">
                      <div className="up-leak-annual">
                        {formatCents(cand.annualCostCents, { decimals: 0 })}/yr
                      </div>
                      <div className="up-leak-monthly">
                        {formatCents(cand.monthlyCostCents, { decimals: 0 })}/mo
                      </div>
                    </div>
                  </div>

                  {/* Interactive What-If Control + Triage */}
                  <div className="up-leak-controls">
                    {!excluded && binary ? (
                      <label className="up-switch">
                        <input
                          type="checkbox"
                          checked={pct === 100}
                          onChange={(e) =>
                            setReductions((prev) => ({
                              ...prev,
                              [cand.id]: e.target.checked ? 100 : 0,
                            }))
                          }
                          style={{ position: 'absolute', opacity: 0, width: 1, height: 1 }}
                        />
                        <span className={`up-switch-track ${pct === 100 ? 'is-on' : ''}`}>
                          <span className="up-switch-thumb" />
                        </span>
                        <span>
                          {pct === 100
                            ? `Cut saves ${formatCents(savedAnnualCents, { decimals: 0 })}/yr`
                            : 'Simulate cutting'}
                        </span>
                      </label>
                    ) : !excluded ? (
                      <div className="up-slider-group">
                        <span style={{ fontSize: 12, color: 'var(--up-text-muted)', whiteSpace: 'nowrap' }}>
                          Trim {pct}%
                        </span>
                        <input
                          type="range"
                          className="up-range"
                          min={0}
                          max={100}
                          step={1}
                          value={pct}
                          aria-label={`Trim ${cand.title} by percentage`}
                          onChange={(e) =>
                            setReductions((prev) => ({
                              ...prev,
                              [cand.id]: Number(e.target.value),
                            }))
                          }
                        />
                        <span className="up-range-label num">
                          +{formatCents(savedAnnualCents, { decimals: 0 })}/yr
                        </span>
                      </div>
                    ) : (
                      <span className="up-brand-meta">Excluded from savings simulation</span>
                    )}

                    <div className="up-triage-group" role="group" aria-label={`Triage ${cand.title}`}>
                      <button
                        type="button"
                        title="Mark as an essential living cost to exclude from savings calculations"
                        className={`up-triage-btn ${cand.triageStatus === 'essential' ? 'is-essential' : ''}`}
                        onClick={() => handleTriage(cand, 'essential')}
                      >
                        Essential
                      </button>
                      <button
                        type="button"
                        title="Confirm this spend is avoidable and include it in your savings plan"
                        className={`up-triage-btn ${cand.triageStatus === 'avoidable' ? 'is-avoidable' : ''}`}
                        onClick={() => handleTriage(cand, 'avoidable')}
                      >
                        Avoidable
                      </button>
                      <button
                        type="button"
                        title="Dismiss one-off or false-positive items from this list"
                        className={`up-triage-btn ${cand.triageStatus === 'cancelled' ? 'is-dismissed' : ''}`}
                        onClick={() => handleTriage(cand, 'cancelled')}
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Right Column (Sticky): Live What-If Savings Simulator */}
      <aside className="up-sim-sticky" aria-label="What-If Savings Simulator">
        <div className="up-panel-head">
          <div>
            <h2 className="up-panel-title">What-if savings simulator</h2>
            <p className="up-panel-sub">
              Adjust sliders on the left to model annual savings. Read-only, never moves money.
            </p>
            <p className="up-brand-meta num" style={{ marginTop: 3 }}>
              {simulatorTotals.activeTweakedCount} of {activeCandidates.length} active leaks trimmed
            </p>
          </div>
          <button
            type="button"
            className="up-icon-btn"
            style={{ height: 28, padding: '0 8px' }}
            onClick={() => applyPreset('reset')}
            title="Reset all sliders to 0%"
          >
            <RotateCcw size={13} />
          </button>
        </div>

        <SavingsGauge
          projectedAnnualCents={simulatorTotals.projectedAnnualCents}
          projectedMonthlyCents={simulatorTotals.projectedMonthlyCents}
          maxAnnualCents={simulatorTotals.maxAnnualCents}
        />

        <div className="up-segmented" style={{ width: '100%', justifyContent: 'space-between' }}>
          <button
            type="button"
            title="Apply recommended realistic reduction percentages to each active leak"
            className="up-seg-btn"
            style={{ flex: 1, justifyContent: 'center' }}
            onClick={() => applyPreset('recommended')}
          >
            Smart trim
          </button>
          <button
            type="button"
            title="Simulate cutting every active leak in half"
            className="up-seg-btn"
            style={{ flex: 1, justifyContent: 'center' }}
            onClick={() => applyPreset('half')}
          >
            50% cut
          </button>
          <button
            type="button"
            title="Simulate eliminating 100% of all active leaks"
            className="up-seg-btn"
            style={{ flex: 1, justifyContent: 'center' }}
            onClick={() => applyPreset('all')}
          >
            Cut all
          </button>
        </div>

        {/* Live Saver Impact using real Up Savers */}
        <div className="up-saver-impact">
          <div>
            <div style={{ fontSize: 13, fontWeight: 650, color: 'var(--up-text)' }}>
              What that funds in your Up Savers
            </div>
            <p className="up-brand-meta" style={{ margin: '2px 0 0', whiteSpace: 'normal' }}>
              How your simulated yearly savings compare to your current Saver targets and balances.
            </p>
          </div>

          {balances.topSavers.length > 0 ? (
            balances.topSavers.slice(0, 4).map((saver) => {
              const projected = simulatorTotals.projectedAnnualCents;
              const remainingToGoal =
                saver.goalAmountCents !== null
                  ? Math.max(0, saver.goalAmountCents - saver.balanceCents)
                  : null;
              let impactText = `+${formatCents(projected, { decimals: 0 })}/yr`;
              if (projected === 0) {
                impactText = 'Adjust sliders above';
              } else if (remainingToGoal !== null && remainingToGoal > 0) {
                const monthsToFill = Math.max(
                  1,
                  Math.ceil(remainingToGoal / Math.max(1, simulatorTotals.projectedMonthlyCents)),
                );
                impactText =
                  projected >= remainingToGoal
                    ? `Hits goal in ${monthsToFill} mo`
                    : `Covers ${Math.round((projected / remainingToGoal) * 100)}% of gap`;
              } else if (saver.balanceCents > 0) {
                impactText = `+${Math.round((projected / saver.balanceCents) * 100)}% boost`;
              }

              return (
                <div key={saver.id} className="up-saver-row num">
                  <span className="up-saver-name">
                    {saver.name} ({formatCents(saver.balanceCents, { compact: true })})
                  </span>
                  <span className="up-saver-boost">{impactText}</span>
                </div>
              );
            })
          ) : (
            <p className="up-panel-sub" style={{ margin: 0 }}>
              Every {formatCents(simulatorTotals.projectedMonthlyCents, { decimals: 0 })}/mo redirected builds{' '}
              <strong>{formatCents(simulatorTotals.projectedAnnualCents, { decimals: 0 })}</strong> in a single year.
            </p>
          )}
        </div>
      </aside>
      </div>
    </div>
  );
};
