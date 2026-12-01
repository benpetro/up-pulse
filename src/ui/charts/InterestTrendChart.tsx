import React, { useMemo, useState } from 'react';
import type { IncomeInterestTimeseriesBucket } from '../../shared/types.js';
import { formatCents, formatExactCents } from '../utils/format.js';

interface InterestTrendChartProps {
  buckets: IncomeInterestTimeseriesBucket[];
  monthlyAvgCents: number;
  onSelectBucket: (bucket: IncomeInterestTimeseriesBucket) => void;
}

export const InterestTrendChart: React.FC<InterestTrendChartProps> = ({
  buckets,
  monthlyAvgCents,
  onSelectBucket,
}) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const maxVal = useMemo(() => {
    const peak = buckets.reduce((m, b) => Math.max(m, b.interestCents), 0);
    return Math.max(peak * 1.18, monthlyAvgCents * 1.15, 500);
  }, [buckets, monthlyAvgCents]);

  if (buckets.length === 0) {
    return (
      <section className="up-panel">
        <div className="up-panel-head">
          <div>
            <h2 className="up-panel-title">Interest accrued trend</h2>
            <p className="up-panel-sub">No Saver interest payments recorded in this window.</p>
          </div>
        </div>
      </section>
    );
  }

  const W = 620;
  const H = 220;
  const padL = 52;
  const padR = 14;
  const padT = 18;
  const padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const slotW = plotW / buckets.length;
  const barW = Math.max(10, Math.min(38, slotW * 0.56));
  const yFor = (val: number) => padT + plotH - (Math.max(0, val) / maxVal) * plotH;
  const xCenter = (i: number) => padL + slotW * i + slotW / 2;

  const yTicks = [0, 0.5, 1].map((ratio) => ({
    val: maxVal * ratio,
    y: padT + plotH * (1 - ratio),
  }));

  const avgY = yFor(monthlyAvgCents);
  const labelStep = Math.max(1, Math.ceil(buckets.length / 8));
  const activeBucket = hoveredIdx !== null ? buckets[hoveredIdx] : null;
  const tooltipOnRight = hoveredIdx !== null && hoveredIdx < buckets.length / 2;
  const tooltipStyle: React.CSSProperties = tooltipOnRight
    ? { right: 8, left: 'auto' }
    : { left: 8, right: 'auto' };

  return (
    <section className="up-panel">
      <div className="up-panel-head">
        <div>
          <h2 className="up-panel-title">Interest accrued by month</h2>
          <p className="up-panel-sub">Click any month to inspect individual Saver interest payouts</p>
        </div>
      </div>

      <div className="up-chart-wrap" onMouseLeave={() => setHoveredIdx(null)}>
        <svg
          className="up-chart-svg"
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label="Monthly interest accrued bar chart"
        >
          <defs>
            <linearGradient id="up-interest-bar" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#FFD84D" />
              <stop offset="100%" stopColor="#10B981" stopOpacity="0.82" />
            </linearGradient>
          </defs>

          {yTicks.map((tick, idx) => (
            <g key={`int-y-${idx}`}>
              <line
                x1={padL}
                y1={tick.y}
                x2={W - padR}
                y2={tick.y}
                stroke="var(--up-grid-line)"
                strokeWidth="1"
              />
              <text
                x={padL - 8}
                y={tick.y + 4}
                textAnchor="end"
                className="up-chart-axis-text"
              >
                {formatCents(tick.val, { decimals: 0 })}
              </text>
            </g>
          ))}

          {buckets.map((bucket, idx) => {
            const cx = xCenter(idx);
            const isHovered = hoveredIdx === idx;
            const barH =
              bucket.interestCents > 0
                ? Math.max(3, (bucket.interestCents / maxVal) * plotH)
                : 0;
            const barY = yFor(bucket.interestCents);

            return (
              <g
                key={bucket.key}
                style={{ cursor: 'pointer' }}
                onMouseEnter={() => setHoveredIdx(idx)}
                onClick={() => onSelectBucket(bucket)}
              >
                <rect
                  x={padL + slotW * idx}
                  y={padT}
                  width={slotW}
                  height={plotH}
                  fill={isHovered ? 'var(--up-surface-hover)' : 'transparent'}
                  rx="4"
                />
                {barH > 0 && (
                  <rect
                    x={cx - barW / 2}
                    y={barY}
                    width={barW}
                    height={barH}
                    rx="4"
                    fill="url(#up-interest-bar)"
                    opacity={hoveredIdx === null || isHovered ? 0.95 : 0.52}
                  />
                )}
              </g>
            );
          })}

          {monthlyAvgCents > 0 && (
            <line
              x1={padL}
              y1={avgY}
              x2={W - padR}
              y2={avgY}
              stroke="var(--up-emerald)"
              strokeWidth="1.5"
              strokeDasharray="5 4"
              pointerEvents="none"
            />
          )}

          {buckets.map((bucket, idx) => {
            if (idx % labelStep !== 0 && idx !== buckets.length - 1) return null;
            return (
              <text
                key={`int-lbl-${bucket.key}`}
                x={xCenter(idx)}
                y={H - 8}
                textAnchor="middle"
                className="up-chart-axis-text"
              >
                {bucket.label}
              </text>
            );
          })}
        </svg>

        {activeBucket && (
          <div className="up-chart-tooltip" style={tooltipStyle} role="status">
            <div className="up-tooltip-title">
              {activeBucket.label} ({activeBucket.transactionCount}{' '}
              {activeBucket.transactionCount === 1 ? 'payout' : 'payouts'})
            </div>
            <div className="up-tooltip-row">
              <span>
                <span className="up-tooltip-dot" style={{ backgroundColor: '#FFD84D' }} />
                Interest
              </span>
              <strong className="num">{formatExactCents(activeBucket.interestCents)}</strong>
            </div>
          </div>
        )}
      </div>

      <div className="up-legend-row num">
        <span className="up-legend-item">
          <span className="up-legend-swatch" style={{ backgroundColor: '#FFD84D' }} />
          Monthly interest earned
        </span>
        {monthlyAvgCents > 0 && (
          <span className="up-legend-item">
            <span
              className="up-legend-dashed"
              style={{ borderTopColor: 'var(--up-emerald)' }}
            />
            Monthly avg ({formatExactCents(monthlyAvgCents)})
          </span>
        )}
      </div>
    </section>
  );
};
