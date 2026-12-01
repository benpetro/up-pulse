import React, { useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Info,
  Landmark,
  Mail,
  TrendingUp,
} from 'lucide-react';
import type {
  BetasharesAccountType,
  BetasharesHolding,
  BetasharesPortfolioSummary,
} from '../../shared/types.js';
import {
  formatCents,
  formatExactCents,
  formatPercent,
  formatShortDate,
  formatTimeAgo,
} from '../utils/format.js';

interface BetasharesPortfolioPanelProps {
  betashares: BetasharesPortfolioSummary | null;
  canSendMessage: boolean;
  onSendMessage: (text: string) => Promise<boolean>;
}

const ETF_COLORS = [
  '#10B981', // Emerald
  '#0D9488', // Teal
  '#6366F1', // Indigo
  '#38BDF8', // Sky
  '#F59E0B', // Amber
  '#8B5CF6', // Violet
  '#34D399', // Mint
  '#FB7185', // Rose
];

function formatAccountType(type: BetasharesAccountType): string {
  if (type === 'trust') return 'Trust';
  if (type === 'kids') return 'Kids';
  return 'Personal';
}

function formatUnits(units: number): string {
  if (!Number.isFinite(units)) return '0';
  if (Number.isInteger(units)) return units.toLocaleString('en-AU');
  return Number(units.toFixed(4)).toLocaleString('en-AU', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 4,
  });
}

function formatAudPrice(price: number): string {
  if (!Number.isFinite(price)) return '$0.00';
  const decimals = price < 10 ? 3 : 2;
  return `$${price.toLocaleString('en-AU', {
    minimumFractionDigits: 2,
    maximumFractionDigits: decimals,
  })}`;
}

const SYNC_PROMPT =
  'Please run an incremental Betashares Direct email sync for Up Pulse using get_betashares_sync_status and import_betashares_events, then refresh the Up Pulse dashboard.';

export const BetasharesPortfolioPanel: React.FC<BetasharesPortfolioPanelProps> = ({
  betashares,
  canSendMessage,
  onSendMessage,
}) => {
  const [selectedKey, setSelectedKey] = useState<string>('all');
  const [activityTab, setActivityTab] = useState<'orders' | 'distributions'>('orders');
  const [showActivity, setShowActivity] = useState(false);
  const [syncSending, setSyncSending] = useState(false);

  const handleSyncClick = async () => {
    if (!canSendMessage || syncSending) return;
    setSyncSending(true);
    try {
      await onSendMessage(SYNC_PROMPT);
    } finally {
      setSyncSending(false);
    }
  };

  const activeView = useMemo(() => {
    if (!betashares) return null;
    const match =
      selectedKey !== 'all'
        ? betashares.portfolios.find((p) => p.accountKey === selectedKey) ?? null
        : null;

    if (match) {
      return {
        label: match.accountName,
        marketValueCents: match.marketValueCents,
        costBasisCents: match.costBasisCents,
        unrealisedGainCents: match.unrealisedGainCents,
        unrealisedGainPct: match.unrealisedGainPct,
        dayChangeCents: match.dayChangeCents,
        dayChangePct: match.dayChangePct,
        distributionsCents: match.distributionsCents,
        totalReturnCents: match.totalReturnCents,
        totalReturnPct: match.totalReturnPct,
        holdings: match.holdings,
        orderCount: match.orderCount,
        distributionCount: match.distributionCount,
        orders: betashares.recentOrders.filter((o) => o.accountKey === match.accountKey),
        distributions: betashares.recentDistributions.filter(
          (d) => d.accountKey === match.accountKey,
        ),
      };
    }

    const totalOrders = betashares.portfolios.reduce((sum, p) => sum + p.orderCount, 0);
    const totalDists = betashares.portfolios.reduce((sum, p) => sum + p.distributionCount, 0);
    return {
      label: 'All Portfolios',
      marketValueCents: betashares.totals.marketValueCents,
      costBasisCents: betashares.totals.costBasisCents,
      unrealisedGainCents: betashares.totals.unrealisedGainCents,
      unrealisedGainPct: betashares.totals.unrealisedGainPct,
      dayChangeCents: betashares.totals.dayChangeCents,
      dayChangePct: betashares.totals.dayChangePct,
      distributionsCents: betashares.totals.distributionsCents,
      totalReturnCents: betashares.totals.totalReturnCents,
      totalReturnPct: betashares.totals.totalReturnPct,
      holdings: betashares.consolidatedHoldings,
      orderCount: totalOrders,
      distributionCount: totalDists,
      orders: betashares.recentOrders,
      distributions: betashares.recentDistributions,
    };
  }, [betashares, selectedKey]);

  // Empty state when no Betashares events have been imported yet
  if (!betashares || !activeView) {
    return (
      <section className="up-bs-empty" aria-label="Betashares Direct setup">
        <div className="up-bs-empty-copy">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Landmark size={16} color="var(--up-emerald-strong)" />
            <h2 className="up-panel-title">Track live Betashares Direct holdings &amp; ASX valuations</h2>
          </div>
          <p className="up-panel-sub" style={{ margin: 0 }}>
            {canSendMessage
              ? 'Sync your Betashares order confirmations and distribution statements from Gmail to view live ASX prices, unrealised gains, and portfolio allocations.'
              : 'Ask Antigravity to sync your Betashares emails to view live ASX prices, unrealised gains, and portfolio allocations.'}
          </p>
        </div>

        {canSendMessage && (
          <button
            type="button"
            className="up-wealth-btn"
            onClick={() => void handleSyncClick()}
            disabled={syncSending}
          >
            <Mail size={14} />
            <span>{syncSending ? 'Requesting sync...' : 'Sync from Gmail'}</span>
          </button>
        )}
      </section>
    );
  }

  const dayUp = activeView.dayChangeCents >= 0;
  const gainUp = activeView.unrealisedGainCents >= 0;
  const retUp = activeView.totalReturnCents >= 0;

  const quoteSummary =
    betashares.liveQuoteCount > 0
      ? `${betashares.liveQuoteCount}/${betashares.totalTickerCount} live ASX quotes`
      : 'Last filled prices';

  const syncedSummary = betashares.lastSyncedAt
    ? `Last synced ${formatTimeAgo(betashares.lastSyncedAt)}`
    : 'Synced';

  const renderHoldingRow = (h: BetasharesHolding, idx: number) => {
    const color = ETF_COLORS[idx % ETF_COLORS.length];
    const hGainUp = h.unrealisedGainCents >= 0;
    const hDayUp = (h.dayChangePct ?? 0) >= 0;

    return (
      <tr key={h.ticker}>
        <td>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <span className="up-ticker num">
                <span className="up-cat-dot" style={{ backgroundColor: color, width: 7, height: 7 }} />
                {h.ticker}
              </span>
              {h.unitsAdjustedFromCheckpoint && (
                <span
                  title={`Units reconciled from distribution checkpoint (${h.checkpointDate ?? 'latest'}): ${formatUnits(h.units)} total vs ${formatUnits(h.orderUnits)} from parsed orders`}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 3,
                    fontSize: 11,
                    color: 'var(--up-teal-strong)',
                    fontWeight: 600,
                  }}
                >
                  <Info size={12} />
                  <span>DRP adj</span>
                </span>
              )}
            </div>
            <span
              className="up-brand-meta up-bs-etf-name"
              title={h.etfName}
            >
              {h.etfName}
            </span>
            <span className="up-brand-meta num up-show-narrow">
              {formatUnits(h.units)} u @ {formatAudPrice(h.livePriceAud)}
              {h.priceSource === 'yahoo_asx' && h.dayChangePct !== null ? (
                <span
                  style={{
                    marginLeft: 4,
                    fontWeight: 620,
                    color: hDayUp ? 'var(--up-emerald-strong)' : 'var(--up-coral-strong)',
                  }}
                >
                  ({formatPercent(h.dayChangePct)})
                </span>
              ) : null}
            </span>
          </div>
        </td>

        <td className="is-right num up-hide-narrow">
          <div style={{ fontWeight: 620 }}>{formatUnits(h.units)}</div>
          <div className="up-brand-meta">{Math.round(h.allocationPct)}% wt</div>
        </td>

        <td className="is-right num up-hide-narrow">
          <div>{formatAudPrice(h.avgCostAud)}</div>
          <div className="up-brand-meta">{formatCents(h.costBasisCents, { compact: true })}</div>
        </td>

        <td className="is-right num up-hide-narrow">
          <div style={{ fontWeight: 640 }}>{formatAudPrice(h.livePriceAud)}</div>
          {h.priceSource === 'yahoo_asx' && h.dayChangePct !== null ? (
            <div
              style={{
                fontSize: 11.5,
                fontWeight: 620,
                color: hDayUp ? 'var(--up-emerald-strong)' : 'var(--up-coral-strong)',
              }}
            >
              {formatPercent(h.dayChangePct)}
            </div>
          ) : (
            <div className="up-brand-meta">Last fill</div>
          )}
        </td>

        <td className="is-right num">
          <div style={{ fontWeight: 720 }}>{formatCents(h.marketValueCents)}</div>
          {h.dayChangeCents !== 0 && (
            <div
              style={{
                fontSize: 11.5,
                color: h.dayChangeCents >= 0 ? 'var(--up-emerald-strong)' : 'var(--up-coral-strong)',
              }}
            >
              {formatCents(h.dayChangeCents, { showSign: true, decimals: 0 })} today
            </div>
          )}
        </td>

        <td className="is-right num">
          <div
            style={{
              fontWeight: 700,
              color: hGainUp ? 'var(--up-emerald-strong)' : 'var(--up-coral-strong)',
            }}
          >
            {formatCents(h.unrealisedGainCents, { showSign: true, decimals: 0 })}
          </div>
          {h.unrealisedGainPct !== null && (
            <div
              style={{
                fontSize: 11.5,
                fontWeight: 620,
                color: hGainUp ? 'var(--up-emerald-strong)' : 'var(--up-coral-strong)',
              }}
            >
              {formatPercent(h.unrealisedGainPct)}
            </div>
          )}
        </td>

        <td className="is-right num up-hide-narrow">
          <div style={{ fontWeight: 620 }}>
            {h.distributionsCents > 0 ? formatCents(h.distributionsCents) : '$0'}
          </div>
          {h.totalReturnPct !== null && (
            <div className="up-brand-meta">
              {formatPercent(h.totalReturnPct)} total
            </div>
          )}
        </td>
      </tr>
    );
  };

  return (
    <section className="up-bs-shell" aria-label="Betashares Live Portfolios">
      {/* Header Bar + Sync Controls */}
      <div className="up-bs-header-bar">
        <div>
          <h2 className="up-panel-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <Landmark size={16} color="var(--up-emerald-strong)" />
            Betashares Live Portfolios
          </h2>
          <div className="up-bs-sync-meta num">
            <span>{syncedSummary}</span>
            <span>·</span>
            <span>{quoteSummary}</span>
            {betashares.lastEmailDate && (
              <>
                <span className="up-hide-narrow">·</span>
                <span className="up-hide-narrow">
                  Latest email {formatShortDate(betashares.lastEmailDate)}
                </span>
              </>
            )}
          </div>
        </div>

        {canSendMessage && (
          <button
            type="button"
            className="up-wealth-btn"
            onClick={() => void handleSyncClick()}
            disabled={syncSending}
            title="Ask Antigravity to sync new Betashares order and distribution emails from Gmail"
          >
            <Mail size={14} />
            <span>{syncSending ? 'Requesting sync...' : 'Sync Gmail'}</span>
          </button>
        )}
      </div>

      {/* 4-Card Live Portfolio Hero Strip */}
      <div className="up-kpi-grid">
        <div className="up-kpi-card is-wealth">
          <div className="up-kpi-header">
            <span className="up-kpi-label">Market value</span>
            {activeView.dayChangePct !== null && (
              <span className={`up-delta num ${dayUp ? 'is-down' : 'is-up'}`}>
                {dayUp ? <ArrowUpRight size={12} /> : <ArrowDownRight size={12} />}
                {formatPercent(activeView.dayChangePct)}
              </span>
            )}
          </div>
          <div className="up-kpi-main">
            <span className="up-kpi-value num">{formatCents(activeView.marketValueCents)}</span>
          </div>
          <div className="up-kpi-sub num">
            <span>{activeView.label}</span>
            {activeView.dayChangeCents !== 0 && (
              <span
                style={{
                  color: dayUp ? 'var(--up-emerald-strong)' : 'var(--up-coral-strong)',
                  fontWeight: 620,
                }}
              >
                {formatCents(activeView.dayChangeCents, { showSign: true, decimals: 0 })} today
              </span>
            )}
          </div>
        </div>

        <div className="up-kpi-card">
          <div className="up-kpi-header">
            <span className="up-kpi-label">Cost basis</span>
            <TrendingUp size={15} color="var(--up-text-muted)" />
          </div>
          <div className="up-kpi-main">
            <span className="up-kpi-value num">{formatCents(activeView.costBasisCents)}</span>
          </div>
          <div className="up-kpi-sub num">
            <span>{activeView.holdings.length} ETFs held</span>
            <span>{activeView.orderCount} orders</span>
          </div>
        </div>

        <div className="up-kpi-card">
          <div className="up-kpi-header">
            <span className="up-kpi-label">Unrealised gain</span>
            {activeView.unrealisedGainPct !== null && (
              <span className={`up-delta num ${gainUp ? 'is-down' : 'is-up'}`}>
                {formatPercent(activeView.unrealisedGainPct)}
              </span>
            )}
          </div>
          <div className="up-kpi-main">
            <span
              className="up-kpi-value num"
              style={{ color: gainUp ? 'var(--up-emerald-strong)' : 'var(--up-coral-strong)' }}
            >
              {formatCents(activeView.unrealisedGainCents, { showSign: true, decimals: 0 })}
            </span>
          </div>
          <div className="up-kpi-sub num">
            <span>Capital growth</span>
            <span>Live ASX mark</span>
          </div>
        </div>

        <div className="up-kpi-card is-indigo">
          <div className="up-kpi-header">
            <span className="up-kpi-label">Distributions &amp; return</span>
            {activeView.totalReturnPct !== null && (
              <span className={`up-delta num ${retUp ? 'is-down' : 'is-up'}`}>
                {formatPercent(activeView.totalReturnPct)}
              </span>
            )}
          </div>
          <div className="up-kpi-main">
            <span className="up-kpi-value num" style={{ color: 'var(--up-indigo-strong)' }}>
              {formatCents(activeView.distributionsCents)}
            </span>
          </div>
          <div className="up-kpi-sub num">
            <span>{activeView.distributionCount} payouts</span>
            <span>
              Total {formatCents(activeView.totalReturnCents, { showSign: true, decimals: 0 })}
            </span>
          </div>
        </div>
      </div>

      {/* Account Portfolio Selector Cards */}
      {betashares.portfolios.length > 0 && (
        <div className="up-bs-accounts" role="group" aria-label="Select Betashares portfolio">
          <button
            type="button"
            className={`up-bs-account-card ${selectedKey === 'all' ? 'is-active' : ''}`}
            onClick={() => setSelectedKey('all')}
            aria-pressed={selectedKey === 'all'}
          >
            <div className="up-bs-account-top">
              <span className="up-bs-account-name">All Portfolios</span>
              <span className="up-bs-type-tag num">{betashares.portfolios.length}</span>
            </div>
            <div className="up-bs-account-val num">
              {formatCents(betashares.totals.marketValueCents)}
            </div>
            <div className="up-bs-account-foot num">
              <span>{betashares.consolidatedHoldings.length} ETFs</span>
              {betashares.totals.totalReturnPct !== null && (
                <span
                  style={{
                    color:
                      betashares.totals.totalReturnCents >= 0
                        ? 'var(--up-emerald-strong)'
                        : 'var(--up-coral-strong)',
                    fontWeight: 650,
                  }}
                >
                  {formatPercent(betashares.totals.totalReturnPct)}
                </span>
              )}
            </div>
          </button>

          {betashares.portfolios.map((port) => {
            const isSelected = selectedKey === port.accountKey;
            const pUp = port.totalReturnCents >= 0;
            return (
              <button
                key={port.accountKey}
                type="button"
                className={`up-bs-account-card ${isSelected ? 'is-active' : ''}`}
                onClick={() => setSelectedKey(port.accountKey)}
                aria-pressed={isSelected}
              >
                <div className="up-bs-account-top">
                  <span className="up-bs-account-name" title={port.accountName}>
                    {port.accountName}
                  </span>
                  <span className="up-bs-type-tag">{formatAccountType(port.accountType)}</span>
                </div>
                <div className="up-bs-account-val num">{formatCents(port.marketValueCents)}</div>
                <div className="up-bs-account-foot num">
                  <span>{port.holdings.length} ETFs</span>
                  {port.totalReturnPct !== null && (
                    <span
                      style={{
                        color: pUp ? 'var(--up-emerald-strong)' : 'var(--up-coral-strong)',
                        fontWeight: 650,
                      }}
                    >
                      {formatPercent(port.totalReturnPct)}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Allocation Bar + Holdings Table + Recent Activity */}
      <div className="up-panel">
        <div className="up-panel-head">
          <div>
            <h3 className="up-panel-title">Holdings &amp; ETF allocation ({activeView.label})</h3>
            <p className="up-panel-sub">
              Weighted-average cost basis marked against live ASX prices
            </p>
          </div>
        </div>

        {/* Stacked Allocation Bar */}
        {activeView.holdings.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="up-bs-alloc-bar" role="img" aria-label="ETF portfolio allocation bar">
              {activeView.holdings.map((h, idx) => (
                <div
                  key={h.ticker}
                  className="up-bs-alloc-seg"
                  style={{
                    width: `${Math.max(1.5, h.allocationPct)}%`,
                    backgroundColor: ETF_COLORS[idx % ETF_COLORS.length],
                  }}
                  title={`${h.ticker}: ${formatCents(h.marketValueCents)} (${h.allocationPct.toFixed(1)}%)`}
                />
              ))}
            </div>
            <div className="up-legend-row num">
              {activeView.holdings.map((h, idx) => (
                <span key={h.ticker} className="up-legend-item">
                  <span
                    className="up-legend-swatch"
                    style={{ backgroundColor: ETF_COLORS[idx % ETF_COLORS.length] }}
                  />
                  <strong>{h.ticker}</strong> {Math.round(h.allocationPct)}%
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Holdings Table */}
        {activeView.holdings.length === 0 ? (
          <p className="up-panel-sub">No ETF holdings recorded in this portfolio.</p>
        ) : (
          <div className="up-table-wrap">
            <table className="up-table">
              <thead>
                <tr>
                  <th>ETF</th>
                  <th className="is-right up-hide-narrow">Units</th>
                  <th className="is-right up-hide-narrow">Avg cost</th>
                  <th className="is-right up-hide-narrow">Live price</th>
                  <th className="is-right">Value</th>
                  <th className="is-right">Unrealised</th>
                  <th className="is-right up-hide-narrow">Distributions</th>
                </tr>
              </thead>
              <tbody>{activeView.holdings.map(renderHoldingRow)}</tbody>
            </table>
          </div>
        )}

        {/* Collapsible Recent Orders & Distributions Sub-Strip */}
        {(activeView.orders.length > 0 || activeView.distributions.length > 0) && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="up-bs-activity-head">
              <div className="up-segmented" role="group" aria-label="Betashares activity type">
                <button
                  type="button"
                  className={`up-seg-btn num ${activityTab === 'orders' ? 'is-active' : ''}`}
                  onClick={() => {
                    setActivityTab('orders');
                    setShowActivity(true);
                  }}
                >
                  Recent orders ({activeView.orders.length})
                </button>
                <button
                  type="button"
                  className={`up-seg-btn num ${activityTab === 'distributions' ? 'is-active' : ''}`}
                  onClick={() => {
                    setActivityTab('distributions');
                    setShowActivity(true);
                  }}
                >
                  Distributions ({activeView.distributions.length})
                </button>
              </div>

              <button
                type="button"
                className="up-icon-btn"
                style={{ height: 28, padding: '0 10px', fontSize: 12.5 }}
                onClick={() => setShowActivity((prev) => !prev)}
                aria-expanded={showActivity}
              >
                {showActivity ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                <span>{showActivity ? 'Hide activity' : 'Show activity'}</span>
              </button>
            </div>

            {showActivity && activityTab === 'orders' && (
              <div className="up-merchant-list">
                {activeView.orders.slice(0, 12).map((order) => (
                  <div key={order.id} className="up-tx-row">
                    <div className="up-tx-left">
                      <div className="up-tx-desc" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span className="up-ticker num">{order.ticker}</span>
                        <span>
                          {order.side === 'sell' ? 'Sold' : 'Bought'} {formatUnits(order.quantity)} units
                        </span>
                      </div>
                      <div className="up-tx-meta num">
                        <span>{formatShortDate(order.filledDate)}</span>
                        <span>·</span>
                        <span>{order.accountName}</span>
                        <span>·</span>
                        <span>{formatAudPrice(order.averagePriceAud)}/unit</span>
                        <span>·</span>
                        <span>{order.orderKind}</span>
                      </div>
                    </div>
                    <div
                      className="up-tx-amount num"
                      style={{
                        color:
                          order.side === 'sell'
                            ? 'var(--up-indigo-strong)'
                            : 'var(--up-emerald-strong)',
                      }}
                    >
                      {formatExactCents(order.totalCents)}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {showActivity && activityTab === 'distributions' && (
              <div className="up-merchant-list">
                {activeView.distributions.length === 0 ? (
                  <p className="up-panel-sub">No distribution statements synced for this portfolio yet.</p>
                ) : (
                  activeView.distributions.slice(0, 12).map((dist) => (
                    <div key={dist.id} className="up-tx-row">
                      <div className="up-tx-left">
                        <div className="up-tx-desc" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span className="up-ticker num">{dist.ticker}</span>
                          <span>{dist.reinvested ? 'DRP reinvested' : 'Cash distribution'}</span>
                        </div>
                        <div className="up-tx-meta num">
                          <span>Paid {formatShortDate(dist.paidDate)}</span>
                          <span>·</span>
                          <span>{dist.accountName}</span>
                          <span>·</span>
                          <span>
                            {formatUnits(dist.unitsHeld)} units × {formatAudPrice(dist.distributionPerUnitAud)}
                          </span>
                        </div>
                      </div>
                      <div
                        className="up-tx-amount num"
                        style={{ color: 'var(--up-indigo-strong)' }}
                      >
                        +{formatExactCents(dist.amountCents)}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
};
