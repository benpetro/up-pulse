import React, { useCallback, useState } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import type { TransactionsDrilldownInput } from '../shared/types.js';
import { BillsRadar } from './components/BillsRadar.js';
import { CommandHeader } from './components/CommandHeader.js';
import { InvestmentsView } from './components/InvestmentsView.js';
import { LeakHunter } from './components/LeakHunter.js';
import { PulseOverview } from './components/PulseOverview.js';
import { SavingsView } from './components/SavingsView.js';
import { SkeletonView } from './components/SkeletonView.js';
import { type DrawerRequest, TransactionDrawer } from './components/TransactionDrawer.js';
import { useUpPulseApp } from './hooks/useUpPulseApp.js';

export const App: React.FC = () => {
  const {
    capabilities,
    tab,
    setTab,
    accountScope,
    changeScope,
    range,
    changeRange,
    excludeInvestments,
    changeExcludeInvestments,
    snapshot,
    launchHeadline,
    loading,
    refreshing,
    error,
    toast,
    refresh,
    fetchDrilldown,
    saveTriage,
    openExternalLink,
    sendChatMessage,
  } = useUpPulseApp();

  const [drawerRequest, setDrawerRequest] = useState<DrawerRequest | null>(null);

  const handleOpenDrilldown = useCallback(
    (title: string, subtitle: string, query: TransactionsDrilldownInput) => {
      setDrawerRequest({ title, subtitle, query });
    },
    [],
  );

  return (
    <div className="up-app">
      <div className="up-shell">
        <CommandHeader
          tab={tab}
          onTabChange={setTab}
          accountScope={accountScope}
          onScopeChange={changeScope}
          range={range}
          onRangeChange={changeRange}
          excludeInvestments={excludeInvestments}
          onExcludeInvestmentsChange={changeExcludeInvestments}
          onRefresh={refresh}
          refreshing={refreshing || loading}
          snapshot={snapshot}
        />

        {error && !snapshot ? (
          <section className="up-state-box" role="alert">
            <AlertTriangle size={24} color="var(--up-coral-strong)" />
            <h2 className="up-panel-title">Could not load live Up Bank data</h2>
            <p className="up-panel-sub" style={{ maxWidth: 460 }}>
              {error}
            </p>
            <button type="button" className="up-primary-btn" onClick={refresh}>
              <RefreshCw size={14} />
              <span>Retry sync</span>
            </button>
          </section>
        ) : loading && !snapshot ? (
          <SkeletonView headline={launchHeadline} />
        ) : snapshot ? (
          <>
            {error && (
              <div
                className="up-panel"
                role="alert"
                style={{
                  borderColor: 'var(--up-coral-border)',
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '10px 14px',
                }}
              >
                <span style={{ fontSize: 13, color: 'var(--up-coral-strong)' }}>{error}</span>
                <button type="button" className="up-icon-btn" onClick={refresh}>
                  Retry
                </button>
              </div>
            )}

            <main style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              {tab === 'overview' && (
                <PulseOverview
                  snapshot={snapshot}
                  onNavigateTab={setTab}
                  onOpenDrilldown={handleOpenDrilldown}
                />
              )}
              {tab === 'bills' && (
                <BillsRadar
                  snapshot={snapshot}
                  onOpenDrilldown={handleOpenDrilldown}
                  onSaveTriage={saveTriage}
                />
              )}
              {tab === 'leaks' && (
                <LeakHunter
                  snapshot={snapshot}
                  onOpenDrilldown={handleOpenDrilldown}
                  onSaveTriage={saveTriage}
                />
              )}
              {tab === 'investments' && (
                <InvestmentsView
                  snapshot={snapshot}
                  onOpenDrilldown={handleOpenDrilldown}
                  canSendMessage={capabilities.message}
                  onSendMessage={sendChatMessage}
                />
              )}
              {tab === 'savings' && (
                <SavingsView
                  snapshot={snapshot}
                  onOpenDrilldown={handleOpenDrilldown}
                />
              )}
            </main>
          </>
        ) : null}
      </div>

      <TransactionDrawer
        request={drawerRequest}
        onClose={() => setDrawerRequest(null)}
        fetchDrilldown={fetchDrilldown}
        canOpenLinks={capabilities.openLinks}
        onOpenLink={openExternalLink}
      />

      {toast && (
        <div className="up-toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
};
