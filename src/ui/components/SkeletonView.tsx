import React from 'react';
import type { LaunchPayload } from '../../shared/types.js';
import { formatCents } from '../utils/format.js';

interface SkeletonViewProps {
  headline?: LaunchPayload['headline'] | null;
}

export const SkeletonView: React.FC<SkeletonViewProps> = ({ headline }) => (
  <>
    <section className="up-kpi-grid" aria-label="Loading spending metrics">
      {headline ? (
        <>
          <div className="up-kpi-card">
            <span className="up-kpi-label">Total spend</span>
            <span className="up-kpi-value num">{formatCents(headline.totalSpendCents)}</span>
            <div className="up-skeleton" style={{ height: 14, width: '65%' }} />
          </div>
          <div className="up-kpi-card">
            <span className="up-kpi-label">Transactional balance</span>
            <span className="up-kpi-value num">
              {formatCents(headline.transactionalBalanceCents)}
            </span>
            <div className="up-skeleton" style={{ height: 14, width: '60%' }} />
          </div>
          <div className="up-kpi-card">
            <span className="up-kpi-label">Upcoming 30d bills</span>
            <span className="up-kpi-value num">
              {formatCents(headline.upcomingBills30dCents)}
            </span>
            <div className="up-skeleton" style={{ height: 14, width: '55%' }} />
          </div>
          <div className="up-kpi-card is-highlight">
            <span className="up-kpi-label">Avoidable potential</span>
            <span className="up-kpi-value num">
              {formatCents(headline.avoidableAnnualCents, { decimals: 0 })}/yr
            </span>
            <div className="up-skeleton" style={{ height: 14, width: '65%' }} />
          </div>
        </>
      ) : (
        Array.from({ length: 4 }).map((_, idx) => (
          <div key={idx} className="up-kpi-card">
            <div className="up-skeleton" style={{ height: 14, width: '52%' }} />
            <div className="up-skeleton" style={{ height: 30, width: '74%' }} />
            <div className="up-skeleton" style={{ height: 13, width: '85%' }} />
          </div>
        ))
      )}
    </section>

    <div className="up-overview-grid">
      <div className="up-panel">
        <div className="up-skeleton" style={{ height: 18, width: 180 }} />
        <div className="up-skeleton" style={{ height: 215, width: '100%' }} />
      </div>
      <div className="up-panel">
        <div className="up-skeleton" style={{ height: 18, width: 150 }} />
        <div className="up-skeleton" style={{ height: 215, width: '100%' }} />
      </div>
    </div>
  </>
);
