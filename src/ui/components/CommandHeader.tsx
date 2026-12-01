import React from 'react';
import {
  Activity,
  CalendarClock,
  Flame,
  PiggyBank,
  RefreshCw,
  TrendingUp,
} from 'lucide-react';
import type {
  AccountScope,
  DashboardSnapshot,
  DashboardTab,
  DateRangePreset,
} from '../../shared/types.js';
import { formatTimeAgo } from '../utils/format.js';
import { BrandMark } from './BrandMark.js';

interface CommandHeaderProps {
  tab: DashboardTab;
  onTabChange: (tab: DashboardTab) => void;
  accountScope: AccountScope;
  onScopeChange: (scope: AccountScope) => void;
  range: DateRangePreset;
  onRangeChange: (range: DateRangePreset) => void;
  excludeInvestments: boolean;
  onExcludeInvestmentsChange: (exclude: boolean) => void;
  onRefresh: () => void;
  refreshing: boolean;
  snapshot: DashboardSnapshot | null;
}

const SCOPES: Array<{ value: AccountScope; label: string; shortLabel: string }> = [
  { value: 'all', label: 'All Accounts', shortLabel: 'All' },
  { value: 'joint', label: '2Up Joint', shortLabel: '2Up' },
  { value: 'personal', label: 'Personal', shortLabel: 'Personal' },
];

const RANGES: Array<{ value: DateRangePreset; label: string }> = [
  { value: '30d', label: '30D' },
  { value: '3m', label: '3M' },
  { value: '6m', label: '6M' },
  { value: '12m', label: '12M' },
];

export const CommandHeader: React.FC<CommandHeaderProps> = ({
  tab,
  onTabChange,
  accountScope,
  onScopeChange,
  range,
  onRangeChange,
  excludeInvestments,
  onExcludeInvestmentsChange,
  onRefresh,
  refreshing,
  snapshot,
}) => {
  const upcomingCount = snapshot
    ? snapshot.bills.items.filter(
        (b) => b.triageStatus !== 'cancelled' && b.daysUntilDue <= 30,
      ).length
    : 0;
  const activeLeaksCount = snapshot
    ? snapshot.leaks.candidates.filter(
        (c) => c.triageStatus !== 'essential' && c.triageStatus !== 'cancelled',
      ).length
    : 0;

  const metaLine = snapshot
    ? `${snapshot.meta.transactionCountAnalyzed.toLocaleString('en-AU')} txns · Synced ${formatTimeAgo(snapshot.meta.fetchedAt)}`
    : 'Connecting to Up Bank...';

  return (
    <header className="up-header">
      <div className="up-header-top">
        <div className="up-brand">
          <BrandMark className="up-brand-mark" />
          <div className="up-brand-text">
            <h1 className="up-brand-title">Up Pulse</h1>
            <span className="up-brand-meta num">{metaLine}</span>
          </div>
        </div>

        <div className="up-header-controls">
          <div className="up-segmented" role="group" aria-label="Account scope">
            {SCOPES.map((item) => (
              <button
                key={item.value}
                type="button"
                className={`up-seg-btn ${accountScope === item.value ? 'is-active' : ''}`}
                onClick={() => onScopeChange(item.value)}
                aria-pressed={accountScope === item.value}
              >
                <span className="up-label-full">{item.label}</span>
                <span className="up-label-short">{item.shortLabel}</span>
              </button>
            ))}
          </div>

          <div className="up-segmented" role="group" aria-label="Time range">
            {RANGES.map((item) => (
              <button
                key={item.value}
                type="button"
                className={`up-seg-btn num ${range === item.value ? 'is-active' : ''}`}
                onClick={() => onRangeChange(item.value)}
                aria-pressed={range === item.value}
              >
                {item.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="up-icon-btn"
            onClick={onRefresh}
            disabled={refreshing}
            title="Force refresh live Up Bank data"
            aria-label="Refresh Up Bank data"
          >
            <RefreshCw size={14} className={refreshing ? 'up-spin' : ''} />
            <span className="up-hide-narrow">{refreshing ? 'Syncing' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      <div className="up-header-nav-row">
        <nav className="up-segmented up-nav-tabs" role="tablist" aria-label="Dashboard views">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'overview'}
            className={`up-seg-btn ${tab === 'overview' ? 'is-active' : ''}`}
            onClick={() => onTabChange('overview')}
          >
            <Activity size={14} className="up-tab-icon" />
            <span className="up-label-full">Pulse Overview</span>
            <span className="up-label-short">Overview</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={tab === 'bills'}
            className={`up-seg-btn ${tab === 'bills' ? 'is-active' : ''}`}
            onClick={() => onTabChange('bills')}
          >
            <CalendarClock size={14} className="up-tab-icon" />
            <span className="up-label-full">Bills Radar</span>
            <span className="up-label-short">Bills</span>
            {upcomingCount > 0 && <span className="up-seg-count num">{upcomingCount}</span>}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={tab === 'leaks'}
            className={`up-seg-btn ${tab === 'leaks' ? 'is-active' : ''}`}
            onClick={() => onTabChange('leaks')}
          >
            <Flame size={14} className="up-tab-icon" />
            <span className="up-label-full">Leak Hunter</span>
            <span className="up-label-short">Leaks</span>
            {activeLeaksCount > 0 && <span className="up-seg-count num">{activeLeaksCount}</span>}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={tab === 'investments'}
            className={`up-seg-btn ${tab === 'investments' ? 'is-active' : ''}`}
            onClick={() => onTabChange('investments')}
          >
            <TrendingUp size={14} className="up-tab-icon is-wealth" />
            <span className="up-label-full">Investments</span>
            <span className="up-label-short">Invest</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={tab === 'savings'}
            className={`up-seg-btn ${tab === 'savings' ? 'is-active' : ''}`}
            onClick={() => onTabChange('savings')}
          >
            <PiggyBank size={14} className="up-tab-icon is-wealth" />
            <span className="up-label-full">Savings</span>
            <span className="up-label-short">Save</span>
          </button>
        </nav>

        <div className="up-header-nav-right">
          <label
            className={`up-exclude-toggle ${excludeInvestments ? 'is-checked' : ''}`}
            title="Exclude investments category from spending totals, leaks, and recurring bills"
          >
            <input
              type="checkbox"
              checked={excludeInvestments}
              onChange={(e) => onExcludeInvestmentsChange(e.target.checked)}
            />
            <span>Exclude investments</span>
          </label>

          {snapshot && (
            <div className="up-brand-meta num up-hide-narrow">
              {snapshot.meta.rangeStart} to {snapshot.meta.rangeEnd}
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
