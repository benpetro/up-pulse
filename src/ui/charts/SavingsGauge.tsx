import React from 'react';
import { clamp, formatCents } from '../utils/format.js';

interface SavingsGaugeProps {
  projectedAnnualCents: number;
  projectedMonthlyCents: number;
  maxAnnualCents: number;
}

export const SavingsGauge: React.FC<SavingsGaugeProps> = ({
  projectedAnnualCents,
  projectedMonthlyCents,
  maxAnnualCents,
}) => {
  const ratio = maxAnnualCents > 0 ? clamp(projectedAnnualCents / maxAnnualCents, 0, 1) : 0;
  const r = 82;
  const arcLen = Math.PI * r; // 180-degree semi-circle
  const filled = arcLen * ratio;

  return (
    <div className="up-gauge-wrap">
      <svg viewBox="0 0 210 116" width="210" height="116" role="img" aria-label="Projected annual savings gauge">
        <defs>
          <linearGradient id="up-gauge-grad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#FFD84D" />
            <stop offset="48%" stopColor="#34D399" />
            <stop offset="100%" stopColor="#10B981" />
          </linearGradient>
        </defs>
        {/* Track */}
        <path
          d="M 23 100 A 82 82 0 0 1 187 100"
          fill="none"
          stroke="var(--up-surface-raised)"
          strokeWidth="13"
          strokeLinecap="round"
        />
        {/* Active savings arc */}
        <path
          d="M 23 100 A 82 82 0 0 1 187 100"
          fill="none"
          stroke="url(#up-gauge-grad)"
          strokeWidth="13"
          strokeLinecap="round"
          strokeDasharray={`${filled} ${arcLen}`}
          style={{ transition: 'stroke-dasharray 240ms cubic-bezier(0.22, 1, 0.36, 1)' }}
        />
        <text
          x="105"
          y="76"
          textAnchor="middle"
          className="num"
          style={{ fontSize: 20, fontWeight: 760, fill: 'var(--up-text)' }}
        >
          {Math.round(ratio * 100)}%
        </text>
        <text
          x="105"
          y="96"
          textAnchor="middle"
          className="up-chart-axis-text"
          style={{ fontSize: 11, fontWeight: 550 }}
        >
          of leaks trimmed
        </text>
      </svg>

      <div className="up-gauge-figure num">
        {formatCents(projectedAnnualCents, { decimals: 0 })}/yr
      </div>
      <div className="up-gauge-sub num">
        {formatCents(projectedMonthlyCents, { decimals: 0 })} per month back in your pocket
      </div>
    </div>
  );
};
