import React, { useMemo, useState } from 'react';
import type { InvestmentTimeseriesBucket } from '../../shared/types.js';
import { formatCents, formatExactCents } from '../utils/format.js';

interface InvestmentGrowthChartProps {
  buckets: InvestmentTimeseriesBucket[];
  onSelectBucket: (bucket: InvestmentTimeseriesBucket) => void;
}

export const InvestmentGrowthChart: React.FC<InvestmentGrowthChartProps> = ({
  buckets,
  onSelectBucket,
}) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const metrics = useMemo(() => {
    if (buckets.length === 0) {
      return { maxBar: 1000, maxCum: 1000, totalDeployed: 0 };
    }
    let maxBar = 0;
    let maxCum = 0;
    for (const b of buckets) {
      if (b.contributedCents > maxBar) maxBar = b.contributedCents;
      if (b.cumulativeDeployedCents > maxCum) maxCum = b.cumulativeDeployedCents;
    }
    return {
      maxBar: Math.max(maxBar * 1.22, 1000),
      maxCum: Math.max(maxCum * 1.14, 1000),
      totalDeployed: buckets[buckets.length - 1]?.cumulativeDeployedCents ?? 0,
    };
  }, [buckets]);

  if (buckets.length === 0) {
    return (
      <section className="up-panel">
        <div className="up-panel-head">
          <div>
            <h2 className="up-panel-title">Capital accumulation</h2>
            <p className="up-panel-sub">No investment contributions recorded in this window.</p>
          </div>
        </div>
      </section>
    );
  }

  const W = 680;
  const H = 240;
  const padL = 54;
  const padR = 54;
  const padT = 18;
  const padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const slotW = plotW / buckets.length;
  const barW = Math.max(6, Math.min(34, slotW * 0.54));

  const yForBar = (val: number) => padT + plotH - (Math.max(0, val) / metrics.maxBar) * plotH;
  const yForCum = (val: number) => padT + plotH - (Math.max(0, val) / metrics.maxCum) * plotH;
  const xCenter = (i: number) => padL + slotW * i + slotW / 2;

  const leftTicks = [0, 0.5, 1].map((ratio) => ({
    val: metrics.maxBar * ratio,
    y: padT + plotH * (1 - ratio),
  }));

  const rightTicks = [0, 0.5, 1].map((ratio) => ({
    val: metrics.maxCum * ratio,
    y: padT + plotH * (1 - ratio),
  }));

  const cumPoints = buckets.map((b, i) => ({
    x: xCenter(i),
    y: yForCum(b.cumulativeDeployedCents),
  }));

  const linePath = cumPoints
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(' ');

  const areaPath =
    cumPoints.length > 1
      ? `${linePath} L ${cumPoints[cumPoints.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${cumPoints[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
      : '';

  const labelStep = Math.max(1, Math.ceil(buckets.length / 8));
  const activeBucket = hoveredIdx !== null ? buckets[hoveredIdx] : null;
  const tooltipOnRight = hoveredIdx !== null && hoveredIdx < buckets.length / 2;
  const tooltipStyle: React.CSSProperties = tooltipOnRight
    ? { right: 8, left: 'auto' }
    : { left: 8, right: 'auto' };

  const lastPt = cumPoints[cumPoints.length - 1];

  return (
    <section className="up-panel">
      <div className="up-panel-head">
        <div>
          <h2 className="up-panel-title">Capital accumulation</h2>
          <p className="up-panel-sub">
            Periodic deposits paired with cumulative capital deployed. Click any period to inspect
          </p>
        </div>
      </div>

      <div className="up-chart-wrap" onMouseLeave={() => setHoveredIdx(null)}>
        <svg
          className="up-chart-svg"
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label="Interactive capital accumulation chart"
        >
          <defs>
            <linearGradient id="up-inv-area" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#14B8A6" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#6366F1" stopOpacity="0.01" />
            </linearGradient>
            <linearGradient id="up-inv-bar" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#10B981" />
              <stop offset="100%" stopColor="#0D9488" stopOpacity="0.72" />
            </linearGradient>
            <linearGradient id="up-inv-line" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#2DD4BF" />
              <stop offset="100%" stopColor="#6366F1" />
            </linearGradient>
          </defs>

          {/* Horizontal gridlines + Left (periodic) & Right (cumulative) Y ticks */}
          {leftTicks.map((tick, idx) => (
            <g key={`grid-${idx}`}>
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
                {formatCents(tick.val, { compact: true, decimals: 0 })}
              </text>
              <text
                x={W - padR + 8}
                y={rightTicks[idx].y + 4}
                textAnchor="start"
                className="up-chart-axis-text"
              >
                {formatCents(rightTicks[idx].val, { compact: true, decimals: 0 })}
              </text>
            </g>
          ))}

          {/* Cumulative area */}
          {areaPath && <path d={areaPath} fill="url(#up-inv-area)" />}

          {/* Periodic deposit bars */}
          {buckets.map((bucket, idx) => {
            const cx = xCenter(idx);
            const isHovered = hoveredIdx === idx;
            const barH =
              bucket.contributedCents > 0
                ? Math.max(3, (bucket.contributedCents / metrics.maxBar) * plotH)
                : 0;
            const barY = yForBar(bucket.contributedCents);

            return (
              <g
                key={bucket.periodKey}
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
                    fill="url(#up-inv-bar)"
                    opacity={hoveredIdx === null || isHovered ? 0.92 : 0.48}
                  />
                )}
              </g>
            );
          })}

          {/* Cumulative wealth curve */}
          {linePath && (
            <path
              d={linePath}
              fill="none"
              stroke="url(#up-inv-line)"
              strokeWidth="2.5"
              strokeLinejoin="round"
              strokeLinecap="round"
              pointerEvents="none"
            />
          )}

          {/* Active hover dot or final terminal node */}
          {hoveredIdx !== null ? (
            <circle
              cx={cumPoints[hoveredIdx].x}
              cy={cumPoints[hoveredIdx].y}
              r="4.5"
              fill="var(--up-indigo)"
              stroke="var(--up-surface)"
              strokeWidth="2"
              pointerEvents="none"
            />
          ) : (
            lastPt && (
              <circle
                cx={lastPt.x}
                cy={lastPt.y}
                r="4"
                fill="var(--up-indigo)"
                stroke="var(--up-surface)"
                strokeWidth="2"
                pointerEvents="none"
              />
            )
          )}

          {/* X-axis labels */}
          {buckets.map((bucket, idx) => {
            if (idx % labelStep !== 0 && idx !== buckets.length - 1) return null;
            return (
              <text
                key={`inv-lbl-${bucket.periodKey}`}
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
              {activeBucket.transactionCount === 1 ? 'deposit' : 'deposits'})
            </div>
            <div className="up-tooltip-row">
              <span>
                <span className="up-tooltip-dot" style={{ backgroundColor: '#10B981' }} />
                Deposited
              </span>
              <strong className="num">{formatExactCents(activeBucket.contributedCents)}</strong>
            </div>
            {activeBucket.returnedCents > 0 && (
              <div className="up-tooltip-row">
                <span>Returned</span>
                <strong className="num">{formatExactCents(activeBucket.returnedCents)}</strong>
              </div>
            )}
            <div className="up-tooltip-row">
              <span>
                <span className="up-tooltip-dot" style={{ backgroundColor: '#818CF8' }} />
                Cumulative
              </span>
              <strong className="num">
                {formatExactCents(activeBucket.cumulativeDeployedCents)}
              </strong>
            </div>
          </div>
        )}
      </div>

      <div className="up-legend-row">
        <span className="up-legend-item">
          <span className="up-legend-swatch" style={{ backgroundColor: '#10B981' }} />
          Periodic deposit (left axis)
        </span>
        <span className="up-legend-item num">
          <span className="up-legend-swatch" style={{ backgroundColor: 'var(--up-indigo)' }} />
          Cumulative deployed ({formatCents(metrics.totalDeployed, { compact: true })}, right axis)
        </span>
      </div>
    </section>
  );
};
