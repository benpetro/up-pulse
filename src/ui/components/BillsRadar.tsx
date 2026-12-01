import React, { useMemo, useState } from 'react';
import { ArrowUpDown, Plus, Trash2 } from 'lucide-react';
import type {
  BillCadence,
  DashboardSnapshot,
  RecurringBillItem,
  SaveTriageStateInput,
  TransactionsDrilldownInput,
  TriageStatus,
} from '../../shared/types.js';
import {
  clamp,
  formatCadence,
  formatCents,
  formatExactCents,
  formatPercent,
  formatRelativeDays,
  formatShortDate,
} from '../utils/format.js';

interface BillsRadarProps {
  snapshot: DashboardSnapshot;
  onOpenDrilldown: (title: string, subtitle: string, query: TransactionsDrilldownInput) => void;
  onSaveTriage: (input: SaveTriageStateInput) => Promise<unknown>;
}

type SortField = 'due' | 'amount' | 'annual' | 'name';

export const BillsRadar: React.FC<BillsRadarProps> = ({
  snapshot,
  onOpenDrilldown,
  onSaveTriage,
}) => {
  const { bills, balances } = snapshot;
  const [sortField, setSortField] = useState<SortField>('due');
  const [sortAsc, setSortAsc] = useState(true);
  const [showDismissed, setShowDismissed] = useState(false);
  const [addingBill, setAddingBill] = useState(false);
  const [newName, setNewName] = useState('');
  const [newAmount, setNewAmount] = useState('');
  const [newCadence, setNewCadence] = useState<BillCadence>('monthly');
  const [newDueDate, setNewDueDate] = useState(() => {
    const d = new Date(Date.now() + 7 * 86400_000);
    return d.toISOString().slice(0, 10);
  });
  const [hoveredDay, setHoveredDay] = useState<string | null>(null);

  const timelineDays = bills.timeline.slice(0, 30);
  const maxDayCents = useMemo(
    () => Math.max(...timelineDays.map((d) => d.totalCents), 1),
    [timelineDays],
  );
  const activeTimelineDay =
    timelineDays.find((d) => d.date === hoveredDay) ??
    timelineDays.find((d) => d.totalCents > 0) ??
    null;

  const upcoming30Items = useMemo(
    () =>
      bills.items
        .filter((b) => b.triageStatus !== 'cancelled' && b.daysUntilDue <= 30)
        .sort((a, b) => a.daysUntilDue - b.daysUntilDue),
    [bills.items],
  );

  const sortedItems = useMemo(() => {
    const filtered = bills.items.filter(
      (item) => showDismissed || item.triageStatus !== 'cancelled',
    );
    return [...filtered].sort((a, b) => {
      let cmp = 0;
      if (sortField === 'due') cmp = a.daysUntilDue - b.daysUntilDue;
      else if (sortField === 'amount') cmp = b.expectedAmountCents - a.expectedAmountCents;
      else if (sortField === 'annual') cmp = b.annualEquivalentCents - a.annualEquivalentCents;
      else cmp = a.displayName.localeCompare(b.displayName);
      return sortAsc ? cmp : -cmp;
    });
  }, [bills.items, showDismissed, sortField, sortAsc]);

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortAsc((prev) => !prev);
    } else {
      setSortField(field);
      setSortAsc(field === 'due' || field === 'name');
    }
  };

  const handleTriage = (item: RecurringBillItem, nextStatus: TriageStatus) => {
    const resolved = item.triageStatus === nextStatus ? 'default' : nextStatus;
    void onSaveTriage({ itemId: item.id, status: resolved });
  };

  const handleCreateCustomBill = async (e: React.FormEvent) => {
    e.preventDefault();
    const dollars = Number.parseFloat(newAmount);
    if (!newName.trim() || !Number.isFinite(dollars) || dollars <= 0) return;

    await onSaveTriage({
      upsertCustomBill: {
        id: `custom-${Date.now()}`,
        displayName: newName.trim(),
        amountCents: Math.round(dollars * 100),
        cadence: newCadence,
        nextDueAt: newDueDate,
        categoryName: 'Custom Bill',
      },
    });
    setNewName('');
    setNewAmount('');
    setAddingBill(false);
  };

  const cashBufferCents = balances.transactionalTotalCents + balances.billSaversTotalCents;
  const due30Cents = bills.summary.due30dCents;
  const billsBarPct =
    cashBufferCents > 0 ? clamp((due30Cents / cashBufferCents) * 100, 0, 100) : due30Cents > 0 ? 100 : 0;
  const safeBarPct = Math.max(0, 100 - billsBarPct);

  return (
    <>
      {/* Cash Runway Banner */}
      <section className="up-runway-banner" aria-label="Cash runway and upcoming bills">
        <div className="up-panel-head">
          <div>
            <h2 className="up-panel-title">Cash runway against upcoming bills</h2>
            <p className="up-panel-sub">
              Comparing scheduled commitments against live Transactional + Bill Saver balances
            </p>
          </div>
          {bills.summary.coverageRatio !== null && (
            <span
              className={`up-delta num ${
                bills.summary.coverageRatio >= 1.5
                  ? 'is-down'
                  : bills.summary.coverageRatio >= 1
                    ? 'is-warn'
                    : 'is-up'
              }`}
            >
              {bills.summary.coverageRatio.toFixed(1)}x covered
            </span>
          )}
        </div>

        <div className="up-runway-stats">
          <div className="up-runway-stat">
            <span className="up-runway-label">Due in 7 days</span>
            <span className="up-runway-value num">{formatCents(bills.summary.due7dCents)}</span>
          </div>
          <div className="up-runway-stat">
            <span className="up-runway-label">Due in 14 days</span>
            <span className="up-runway-value num">{formatCents(bills.summary.due14dCents)}</span>
          </div>
          <div className="up-runway-stat">
            <span className="up-runway-label">Due in 30 days</span>
            <span className="up-runway-value num" style={{ color: 'var(--up-coral-strong)' }}>
              {formatCents(due30Cents)}
            </span>
          </div>
          <div className="up-runway-stat">
            <span className="up-runway-label">Buffer after 30d bills</span>
            <span
              className="up-runway-value num"
              style={{
                color:
                  bills.summary.liquidBufferAfter30dBillsCents >= 0
                    ? 'var(--up-emerald-strong)'
                    : 'var(--up-danger)',
              }}
            >
              {formatCents(bills.summary.liquidBufferAfter30dBillsCents, { showSign: true })}
            </span>
          </div>
        </div>

        <div className="up-runway-bar-wrap">
          <div className="up-runway-track" role="img" aria-label="Bills vs cash buffer ratio">
            <div className="up-runway-seg-bills" style={{ width: `${billsBarPct}%` }} />
            <div className="up-runway-seg-safe" style={{ width: `${safeBarPct}%` }} />
          </div>
          <div className="up-runway-caption num">
            <span>
              30d bills: <strong>{formatCents(due30Cents)}</strong> (
              {formatCents(bills.summary.annualCommittedCents, { decimals: 0 })}/yr recurring load)
            </span>
            <span>
              Available buffer: <strong>{formatCents(cashBufferCents)}</strong>
            </span>
          </div>
        </div>
      </section>

      {/* 30-Day Bill Timeline */}
      <section className="up-panel">
        <div className="up-panel-head">
          <div>
            <h2 className="up-panel-title">Next 30 days timeline</h2>
            <p className="up-panel-sub">
              Click any upcoming bill to inspect past charges
            </p>
          </div>
          <span className="up-brand-meta num">{upcoming30Items.length} bills coming up</span>
        </div>

        {timelineDays.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: `repeat(${timelineDays.length}, minmax(0, 1fr))`,
                gap: 3,
                alignItems: 'end',
                height: 46,
                padding: '6px 8px',
                backgroundColor: 'var(--up-surface-raised)',
                borderRadius: 10,
              }}
              role="img"
              aria-label="30-day bill density strip"
            >
              {timelineDays.map((day) => {
                const hasBills = day.totalCents > 0;
                const hPct = hasBills
                  ? Math.max(22, Math.round((day.totalCents / maxDayCents) * 100))
                  : 10;
                const isActive = activeTimelineDay?.date === day.date;
                return (
                  <button
                    key={day.date}
                    type="button"
                    title={`${day.label}: ${hasBills ? formatExactCents(day.totalCents) : 'No bills'}`}
                    onMouseEnter={() => setHoveredDay(day.date)}
                    onFocus={() => setHoveredDay(day.date)}
                    onClick={() => {
                      if (day.bills.length > 0) {
                        onOpenDrilldown(
                          day.bills[0].displayName,
                          `Due ${day.label} · ${formatExactCents(day.bills[0].amountCents)}`,
                          { merchantName: day.bills[0].displayName, onlySpending: true },
                        );
                      }
                    }}
                    style={{
                      appearance: 'none',
                      border: 'none',
                      padding: 0,
                      width: '100%',
                      height: `${hPct}%`,
                      borderRadius: 3,
                      cursor: hasBills ? 'pointer' : 'default',
                      backgroundColor: hasBills
                        ? isActive
                          ? 'var(--up-zap)'
                          : 'var(--up-coral)'
                        : 'var(--up-border)',
                      opacity: hasBills ? 1 : 0.45,
                      transition: 'background-color 140ms ease, height 180ms ease',
                    }}
                  />
                );
              })}
            </div>
            {activeTimelineDay && activeTimelineDay.totalCents > 0 && (
              <div className="up-runway-caption num" style={{ fontSize: 12 }}>
                <span>
                  <strong>{activeTimelineDay.label}</strong>:{' '}
                  {activeTimelineDay.bills.map((b) => b.displayName).join(', ')}
                </span>
                <strong style={{ color: 'var(--up-coral-strong)' }}>
                  {formatExactCents(activeTimelineDay.totalCents)}
                </strong>
              </div>
            )}
          </div>
        )}

        {upcoming30Items.length === 0 ? (
          <p className="up-panel-sub">
            No recurring bills detected within the next 30 days for this account scope.
          </p>
        ) : (
          <div className="up-timeline-strip">
            {upcoming30Items.map((bill) => {
              const isSoon = bill.daysUntilDue <= 7;
              return (
                <button
                  key={bill.id}
                  type="button"
                  className={`up-bill-card ${isSoon ? 'is-soon' : ''}`}
                  onClick={() =>
                    onOpenDrilldown(
                      bill.displayName,
                      `${formatCadence(bill.cadence)} · Last paid ${formatShortDate(bill.lastPaidAt)}`,
                      { merchantName: bill.displayName, onlySpending: true },
                    )
                  }
                >
                  <div className="up-bill-card-top">
                    <span className="up-bill-due num">{formatRelativeDays(bill.daysUntilDue)}</span>
                    <span className="up-bill-date num">{formatShortDate(bill.nextDueAt)}</span>
                  </div>
                  <div className="up-bill-merchant">{bill.displayName}</div>
                  <div className="up-bill-amount num">
                    {formatExactCents(bill.expectedAmountCents)}
                  </div>
                  <div className="up-bill-foot num">
                    <span>{formatCadence(bill.cadence)}</span>
                    <span>{Math.round(bill.confidence * 100)}% conf</span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Recurring Commitments Matrix */}
      <section className="up-panel">
        <div className="up-panel-head">
          <div>
            <h2 className="up-panel-title">Recurring commitments matrix</h2>
            <p className="up-panel-sub">
              {bills.summary.activeCount} recurring charges tracked
              {bills.summary.priceCreepCount > 0
                ? ` · ${bills.summary.priceCreepCount} with recent price increases`
                : ''}
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <label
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
                checked={showDismissed}
                onChange={(e) => setShowDismissed(e.target.checked)}
              />
              Show dismissed
            </label>

            <button
              type="button"
              className="up-icon-btn"
              onClick={() => setAddingBill((prev) => !prev)}
            >
              <Plus size={14} />
              <span>Add bill</span>
            </button>
          </div>
        </div>

        {addingBill && (
          <form
            onSubmit={handleCreateCustomBill}
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
              gap: 8,
              padding: 12,
              backgroundColor: 'var(--up-surface-raised)',
              borderRadius: 10,
              alignItems: 'end',
            }}
          >
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              Merchant or bill name
              <input
                className="up-search-input"
                type="text"
                required
                placeholder="e.g. Council Rates"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              Amount (AUD)
              <input
                className="up-search-input num"
                type="number"
                step="0.01"
                min="0.01"
                required
                placeholder="145.00"
                value={newAmount}
                onChange={(e) => setNewAmount(e.target.value)}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              Cadence
              <select
                className="up-search-input"
                value={newCadence}
                onChange={(e) => setNewCadence(e.target.value as BillCadence)}
              >
                <option value="weekly">Weekly</option>
                <option value="fortnightly">Fortnightly</option>
                <option value="monthly">Monthly</option>
                <option value="quarterly">Quarterly</option>
                <option value="annual">Annual</option>
              </select>
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              Next due date
              <input
                className="up-search-input num"
                type="date"
                required
                value={newDueDate}
                onChange={(e) => setNewDueDate(e.target.value)}
              />
            </label>
            <button type="submit" className="up-primary-btn" style={{ justifyContent: 'center' }}>
              Save reminder
            </button>
          </form>
        )}

        {sortedItems.length === 0 ? (
          <p className="up-panel-sub">No recurring bills match the current filter.</p>
        ) : (
          <div className="up-table-wrap">
            <table className="up-table">
              <thead>
                <tr>
                  <th>
                    <button type="button" className="up-sort-btn" onClick={() => toggleSort('name')}>
                      Merchant <ArrowUpDown size={12} />
                    </button>
                  </th>
                  <th className="up-hide-narrow">Cadence</th>
                  <th>
                    <button type="button" className="up-sort-btn" onClick={() => toggleSort('due')}>
                      Next due <ArrowUpDown size={12} />
                    </button>
                  </th>
                  <th className="is-right">
                    <button
                      type="button"
                      className="up-sort-btn"
                      onClick={() => toggleSort('amount')}
                    >
                      Charge <ArrowUpDown size={12} />
                    </button>
                  </th>
                  <th className="is-right up-hide-narrow">
                    <button
                      type="button"
                      className="up-sort-btn"
                      onClick={() => toggleSort('annual')}
                    >
                      Annualised <ArrowUpDown size={12} />
                    </button>
                  </th>
                  <th className="is-right">Triage</th>
                </tr>
              </thead>
              <tbody>
                {sortedItems.map((bill) => {
                  const isDismissed = bill.triageStatus === 'cancelled';
                  return (
                    <tr key={bill.id} className={isDismissed ? 'is-dismissed' : ''}>
                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                          <button
                            type="button"
                            className="up-link-btn"
                            onClick={() =>
                              onOpenDrilldown(
                                bill.displayName,
                                `${bill.occurrences} detected charges · ${bill.accountName}`,
                                { merchantName: bill.displayName, onlySpending: true },
                              )
                            }
                          >
                            {bill.displayName}
                          </button>
                          <span className="up-brand-meta">
                            {bill.categoryName} · Last {formatShortDate(bill.lastPaidAt)}
                          </span>
                        </div>
                      </td>

                      <td className="up-hide-narrow">
                        <span>{formatCadence(bill.cadence)}</span>
                      </td>

                      <td className="num">
                        <div style={{ fontWeight: 600 }}>{formatShortDate(bill.nextDueAt)}</div>
                        <div className="up-brand-meta">{formatRelativeDays(bill.daysUntilDue)}</div>
                      </td>

                      <td className="is-right num">
                        <div style={{ fontWeight: 680 }}>
                          {formatExactCents(bill.expectedAmountCents)}
                        </div>
                        {bill.priceChangePct !== null && Math.abs(bill.priceChangePct) >= 4 && (
                          <span
                            className={`up-delta ${
                              bill.priceChangePct > 0 ? 'is-up' : 'is-down'
                            }`}
                            style={{ marginTop: 2 }}
                          >
                            {formatPercent(bill.priceChangePct)} creep
                          </span>
                        )}
                      </td>

                      <td className="is-right num up-hide-narrow">
                        <strong>{formatCents(bill.annualEquivalentCents, { decimals: 0 })}</strong>
                      </td>

                      <td className="is-right">
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <div className="up-triage-group" role="group" aria-label={`Triage ${bill.displayName}`}>
                            <button
                              type="button"
                              className={`up-triage-btn ${bill.triageStatus === 'essential' ? 'is-essential' : ''}`}
                              onClick={() => handleTriage(bill, 'essential')}
                            >
                              Essential
                            </button>
                            <button
                              type="button"
                              className={`up-triage-btn ${bill.triageStatus === 'avoidable' ? 'is-review' : ''}`}
                              onClick={() => handleTriage(bill, 'avoidable')}
                            >
                              Review
                            </button>
                            <button
                              type="button"
                              className={`up-triage-btn ${bill.triageStatus === 'cancelled' ? 'is-dismissed' : ''}`}
                              onClick={() => handleTriage(bill, 'cancelled')}
                            >
                              Dismiss
                            </button>
                          </div>

                          {bill.isCustom && (
                            <button
                              type="button"
                              className="up-icon-btn"
                              style={{ height: 26, padding: '0 6px' }}
                              title="Delete custom bill"
                              onClick={() =>
                                void onSaveTriage({
                                  deleteCustomBillId: bill.id.replace(/^custom:/, ''),
                                })
                              }
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
};
