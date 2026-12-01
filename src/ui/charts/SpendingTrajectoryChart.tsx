import React, { useMemo, useState } from 'react';
import type { TimeseriesBucket } from '../../shared/types.js';
import { formatCents, formatExactCents, formatPercent } from '../utils/format.js';

interface SpendingTrajectoryChartProps {
  buckets: TimeseriesBucket[];
  onSelectBucket: (bucket: TimeseriesBucket) => void;
}

type ChartMode = 'spend' | 'cashflow';

export const SpendingTrajectoryChart: React.FC<SpendingTrajectoryChartProps> = ({
  buckets,
  onSelectBucket,
}) => {
  const [mode, setMode] = useState<ChartMode>('spend');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const metrics = useMemo(() => {
    if (buckets.length === 0) {
      return { avgSpend: 0, maxVal: 100, peakIdx: -1 };
    }
    const totalSpend = buckets.reduce((acc, b) => acc + b.spendCents, 0);
    const avgSpend = totalSpend / buckets.length;

    let maxVal = 0;
    let peakIdx = -1;
    let peakSpend = 0;

    buckets.forEach((b, idx) => {
      if (b.spendCents > peakSpend) {
        peakSpend = b.spendCents;
        peakIdx = idx;
      }
      const localMax =
        mode === 'cashflow' ? Math.max(b.spendCents, b.inflowCents) : b.spendCents;
      if (localMax > maxVal) maxVal = localMax;
    });

    return {
      avgSpend,
      maxVal: Math.max(maxVal * 1.16, 1000),
      peakIdx: peakSpend > avgSpend * 1.22 ? peakIdx : -1,
    };
  }, [buckets, mode]);

  if (buckets.length === 0) {
    return (
      <section className="up-panel">
        <div className="up-panel-head">
          <div>
            <h2 className="up-panel-title">Spending trajectory</h2>
            <p className="up-panel-sub">No spending activity found for this window.</p>
          </div>
        </div>
      </section>
    );
  }

  const W = 680;
  const H = 232;
  const padL = 54;
  const padR = 14;
  const padT = 18;
  const padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const slotW = plotW / buckets.length;
  const barW = Math.max(6, Math.min(34, slotW * (mode === 'cashflow' ? 0.36 : 0.56)));

  const yFor = (val: number) => padT + plotH - (val / metrics.maxVal) * plotH;
  const xCenter = (i: number) => padL + slotW * i + slotW / 2;

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => ({
    val: metrics.maxVal * ratio,
    y: padT + plotH * (1 - ratio),
  }));

  const avgY = yFor(metrics.avgSpend);

  // Smooth curve points for Spend area overlay
  const spendPoints = buckets.map((b, i) => ({
    x: xCenter(i),
    y: yFor(b.spendCents),
  }));

  const linePath = spendPoints
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(' ');

  const areaPath =
    spendPoints.length > 1
      ? `${linePath} L ${spendPoints[spendPoints.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${spendPoints[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
      : '';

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
          <h2 className="up-panel-title">Spending trajectory</h2>
          <p className="up-panel-sub">Click any period to inspect underlying transactions</p>
        </div>

        <div className="up-segmented" role="group" aria-label="Trajectory mode">
          <button
            type="button"
            className={`up-seg-btn ${mode === 'spend' ? 'is-active' : ''}`}
            onClick={() => setMode('spend')}
          >
            Spend &amp; avg
          </button>
          <button
            type="button"
            className={`up-seg-btn ${mode === 'cashflow' ? 'is-active' : ''}`}
            onClick={() => setMode('cashflow')}
          >
            In vs out
          </button>
        </div>
      </div>

      <div className="up-chart-wrap" onMouseLeave={() => setHoveredIdx(null)}>
        <svg
          className="up-chart-svg"
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label="Interactive spending trajectory chart"
        >
          <defs>
            <linearGradient id="up-spend-area" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#FF7A64" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#FF7A64" stopOpacity="0.01" />
            </linearGradient>
            <linearGradient id="up-bar-coral" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#FF7A64" />
              <stop offset="100%" stopColor="#FF9666" stopOpacity="0.72" />
            </linearGradient>
            <linearGradient id="up-bar-peak" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#FFD84D" />
              <stop offset="100%" stopColor="#FF7A64" />
            </linearGradient>
          </defs>

          {/* Horizontal gridlines & Y ticks */}
          {yTicks.map((tick, idx) => (
            <g key={idx}>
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
            </g>
          ))}

          {/* Spend area underlay in spend mode */}
          {mode === 'spend' && areaPath && <path d={areaPath} fill="url(#up-spend-area)" />}

          {/* Bars */}
          {buckets.map((bucket, idx) => {
            const cx = xCenter(idx);
            const isHovered = hoveredIdx === idx;
            const isPeak = mode === 'spend' && idx === metrics.peakIdx;
            const spendH = Math.max(2, (bucket.spendCents / metrics.maxVal) * plotH);
            const spendY = padT + plotH - spendH;

            if (mode === 'cashflow') {
              const inflowH = Math.max(
                bucket.inflowCents > 0 ? 2 : 0,
                (bucket.inflowCents / metrics.maxVal) * plotH,
              );
              const inflowY = padT + plotH - inflowH;
              const gap = 2;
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
                  <rect
                    x={cx - barW - gap / 2}
                    y={inflowY}
                    width={barW}
                    height={inflowH}
                    rx="3"
                    fill="var(--up-emerald)"
                    opacity={isHovered ? 1 : 0.78}
                  />
                  <rect
                    x={cx + gap / 2}
                    y={spendY}
                    width={barW}
                    height={spendH}
                    rx="3"
                    fill="url(#up-bar-coral)"
                    opacity={isHovered ? 1 : 0.86}
                  />
                </g>
              );
            }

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
                <rect
                  x={cx - barW / 2}
                  y={spendY}
                  width={barW}
                  height={spendH}
                  rx="4"
                  fill={isPeak ? 'url(#up-bar-peak)' : 'url(#up-bar-coral)'}
                  opacity={hoveredIdx === null || isHovered ? 0.94 : 0.52}
                />
                {isPeak && (
                  <circle
                    cx={cx}
                    cy={spendY - 6}
                    r="3.5"
                    fill="#FFD84D"
                    stroke="var(--up-surface)"
                    strokeWidth="1.5"
                  />
                )}
              </g>
            );
          })}

          {/* Crisp spend line + dashed average in spend mode */}
          {mode === 'spend' && (
            <>
              <path
                d={linePath}
                fill="none"
                stroke="#FF7A64"
                strokeWidth="2"
                strokeLinejoin="round"
                pointerEvents="none"
              />
              <line
                x1={padL}
                y1={avgY}
                x2={W - padR}
                y2={avgY}
                stroke="var(--up-zap)"
                strokeWidth="1.5"
                strokeDasharray="5 4"
                pointerEvents="none"
              />
            </>
          )}

          {/* X-axis labels */}
          {buckets.map((bucket, idx) => {
            if (idx % labelStep !== 0 && idx !== buckets.length - 1) return null;
            return (
              <text
                key={`lbl-${bucket.key}`}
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
          <div
            className="up-chart-tooltip"
            style={tooltipStyle}
            role="status"
          >
            <div className="up-tooltip-title">
              {activeBucket.label} ({activeBucket.transactionCount} txns)
            </div>
            <div className="up-tooltip-row">
              <span>
                <span className="up-tooltip-dot" style={{ backgroundColor: '#FF7A64' }} />
                Spend
              </span>
              <strong className="num">{formatExactCents(activeBucket.spendCents)}</strong>
            </div>
            {mode === 'cashflow' ? (
              <>
                <div className="up-tooltip-row">
                  <span>
                    <span
                      className="up-tooltip-dot"
                      style={{ backgroundColor: 'var(--up-emerald)' }}
                    />
                    Inflow
                  </span>
                  <strong className="num">{formatExactCents(activeBucket.inflowCents)}</strong>
                </div>
                <div className="up-tooltip-row">
                  <span>Net</span>
                  <strong className="num">
                    {formatExactCents(activeBucket.netCents, true)}
                  </strong>
                </div>
              </>
            ) : (
              metrics.avgSpend > 0 && (
                <div className="up-tooltip-row">
                  <span>Vs average</span>
                  <strong className="num">
                    {formatPercent(
                      ((activeBucket.spendCents - metrics.avgSpend) / metrics.avgSpend) * 100,
                    )}
                  </strong>
                </div>
              )
            )}
          </div>
        )}
      </div>

      <div className="up-legend-row">
        {mode === 'spend' ? (
          <>
            <span className="up-legend-item">
              <span className="up-legend-swatch" style={{ backgroundColor: '#FF7A64' }} />
              Period spend
            </span>
            <span className="up-legend-item num">
              <span className="up-legend-dashed" />
              Average ({formatCents(metrics.avgSpend, { compact: true })})
            </span>
            {metrics.peakIdx >= 0 && (
              <span className="up-legend-item">
                <span className="up-legend-swatch" style={{ backgroundColor: '#FFD84D' }} />
                Peak spike ({buckets[metrics.peakIdx].label})
              </span>
            )}
          </>
        ) : (
          <>
            <span className="up-legend-item">
              <span
                className="up-legend-swatch"
                style={{ backgroundColor: 'var(--up-emerald)' }}
              />
              Inflow
            </span>
            <span className="up-legend-item">
              <span className="up-legend-swatch" style={{ backgroundColor: '#FF7A64' }} />
              Outflow
            </span>
          </>
        )}
      </div>
    </section>
  );
};
