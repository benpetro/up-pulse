import React, { useEffect, useMemo, useState } from 'react';
import { ExternalLink, Search, X } from 'lucide-react';
import type {
  TransactionsDrilldownInput,
  TransactionsDrilldownResult,
} from '../../shared/types.js';
import { formatExactCents, formatFullDate } from '../utils/format.js';

export interface DrawerRequest {
  title: string;
  subtitle: string;
  query: TransactionsDrilldownInput;
}

interface TransactionDrawerProps {
  request: DrawerRequest | null;
  onClose: () => void;
  fetchDrilldown: (input: TransactionsDrilldownInput) => Promise<TransactionsDrilldownResult>;
  canOpenLinks: boolean;
  onOpenLink: (url: string) => void;
}

export const TransactionDrawer: React.FC<TransactionDrawerProps> = ({
  request,
  onClose,
  fetchDrilldown,
  canOpenLinks,
  onOpenLink,
}) => {
  const [data, setData] = useState<TransactionsDrilldownResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchText, setSearchText] = useState('');

  useEffect(() => {
    if (!request) return;
    let cancelled = false;
    setSearchText('');
    setLoading(true);
    setError(null);

    void fetchDrilldown({ ...request.query, limit: 100 })
      .then((res) => {
        if (!cancelled) {
          setData(res);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load transactions.');
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [request, fetchDrilldown]);

  useEffect(() => {
    if (!request) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [request, onClose]);

  const filteredTx = useMemo(() => {
    if (!data) return [];
    const q = searchText.trim().toLowerCase();
    if (!q) return data.transactions;
    return data.transactions.filter(
      (tx) =>
        tx.description.toLowerCase().includes(q) ||
        tx.categoryName.toLowerCase().includes(q) ||
        tx.accountName.toLowerCase().includes(q) ||
        (tx.message && tx.message.toLowerCase().includes(q)),
    );
  }, [data, searchText]);

  if (!request) return null;

  return (
    <div
      className="up-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={request.title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="up-drawer">
        <div className="up-drawer-head">
          <div style={{ minWidth: 0 }}>
            <h2 className="up-drawer-title">{request.title}</h2>
            <p className="up-drawer-sub">{data?.filterSummary || request.subtitle}</p>
          </div>
          <button
            type="button"
            className="up-icon-btn"
            style={{ height: 30, padding: '0 8px' }}
            onClick={onClose}
            aria-label="Close transaction drawer"
          >
            <X size={15} />
          </button>
        </div>

        <div className="up-drawer-search">
          <Search size={15} color="var(--up-text-muted)" />
          <input
            type="search"
            className="up-search-input"
            placeholder="Filter merchant, category, or note..."
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
          />
        </div>

        <div className="up-drawer-body">
          {loading ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 8 }}>
              {Array.from({ length: 7 }).map((_, i) => (
                <div key={i} className="up-skeleton" style={{ height: 48 }} />
              ))}
            </div>
          ) : error ? (
            <div className="up-state-box" style={{ marginTop: 16 }}>
              <div style={{ fontWeight: 650 }}>Could not load transactions</div>
              <p className="up-panel-sub">{error}</p>
              <button
                type="button"
                className="up-primary-btn"
                onClick={() => {
                  setLoading(true);
                  setError(null);
                  void fetchDrilldown({ ...request.query, limit: 100 })
                    .then((res) => {
                      setData(res);
                      setLoading(false);
                    })
                    .catch((err) => {
                      setError(err instanceof Error ? err.message : 'Retry failed');
                      setLoading(false);
                    });
                }}
              >
                Retry
              </button>
            </div>
          ) : filteredTx.length === 0 ? (
            <div className="up-state-box" style={{ marginTop: 16 }}>
              <div style={{ fontWeight: 650 }}>No matching transactions</div>
              <p className="up-panel-sub">Try clearing the filter text or widening the date range.</p>
            </div>
          ) : (
            filteredTx.map((tx) => {
              const isCredit = tx.amountCents > 0;
              return (
                <div key={tx.id} className="up-tx-row">
                  <div className="up-tx-left">
                    <div className="up-tx-desc">
                      {tx.description}
                      {tx.status === 'HELD' && (
                        <span
                          className="up-delta is-warn"
                          style={{ marginLeft: 6, fontSize: 10.5 }}
                        >
                          Pending
                        </span>
                      )}
                    </div>
                    <div className="up-tx-meta num">
                      <span>{formatFullDate(tx.date)}</span>
                      <span>·</span>
                      <span>{tx.categoryName}</span>
                      <span>·</span>
                      <span>{tx.ownershipType === 'JOINT' ? '2Up Joint' : tx.accountName}</span>
                    </div>
                    {tx.message && (
                      <div className="up-brand-meta" style={{ fontStyle: 'italic' }}>
                        {tx.message}
                      </div>
                    )}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                    <span className={`up-tx-amount num ${isCredit ? 'is-credit' : ''}`}>
                      {formatExactCents(tx.amountCents, isCredit)}
                    </span>
                    {canOpenLinks && tx.deepLinkURL && /^https?:\/\//i.test(tx.deepLinkURL) && (
                      <button
                        type="button"
                        className="up-icon-btn"
                        style={{ height: 26, padding: '0 6px' }}
                        title="Open in Up"
                        onClick={() => onOpenLink(tx.deepLinkURL!)}
                      >
                        <ExternalLink size={12} />
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {data && !loading && (
          <div className="up-drawer-foot num">
            <span>
              Showing {filteredTx.length} of {data.totalMatching} matching
            </span>
            {data.totalInflowCents > 0 && data.totalSpendCents === 0 ? (
              <strong style={{ color: 'var(--up-emerald-strong)' }}>
                Inflow +{formatExactCents(data.totalInflowCents)}
              </strong>
            ) : data.totalInflowCents > 0 && data.totalSpendCents > 0 ? (
              <strong>
                In +{formatExactCents(data.totalInflowCents)} · Out {formatExactCents(data.totalSpendCents)}
              </strong>
            ) : (
              <strong>Spend {formatExactCents(data.totalSpendCents)}</strong>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
