import React, { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { CategoryBreakdownItem } from '../../shared/types.js';
import { formatCents, formatPercent, getCategoryColor } from '../utils/format.js';

interface CategoryDonutPanelProps {
  categories: CategoryBreakdownItem[];
  totalSpendCents: number;
  onSelectCategory: (cat: { id: string; name: string; isParent: boolean }) => void;
}

export const CategoryDonutPanel: React.FC<CategoryDonutPanelProps> = ({
  categories,
  totalSpendCents,
  onSelectCategory,
}) => {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const visible = categories.slice(0, 7);
  const radius = 58;
  const strokeWidth = 18;
  const circumference = 2 * Math.PI * radius;

  let cumulativePct = 0;
  const slices = visible.map((cat, idx) => {
    const pct = Math.max(0, cat.sharePct) / 100;
    const dash = Math.max(0, pct * circumference - 2);
    const offset = -cumulativePct * circumference;
    cumulativePct += pct;
    return {
      cat,
      color: getCategoryColor(idx, cat.colorHint),
      dash,
      offset,
    };
  });

  const hoveredCat = visible.find((c) => c.id === hoveredId) ?? null;

  return (
    <section className="up-panel">
      <div className="up-panel-head">
        <div>
          <h2 className="up-panel-title">Where it goes</h2>
          <p className="up-panel-sub">Click a category to expand or inspect transactions</p>
        </div>
      </div>

      {visible.length === 0 ? (
        <p className="up-panel-sub">No categorized spending found in this range.</p>
      ) : (
        <div className="up-cat-layout">
          <div className="up-donut-box">
            <svg viewBox="0 0 156 156" width="100%" height="100%" role="img" aria-label="Category share donut chart">
              <circle
                cx="78"
                cy="78"
                r={radius}
                fill="none"
                stroke="var(--up-surface-raised)"
                strokeWidth={strokeWidth}
              />
              <g transform="rotate(-90 78 78)">
                {slices.map((slice) => {
                  const isActive = hoveredId === slice.cat.id;
                  return (
                    <circle
                      key={slice.cat.id}
                      cx="78"
                      cy="78"
                      r={radius}
                      fill="none"
                      stroke={slice.color}
                      strokeWidth={isActive ? strokeWidth + 3 : strokeWidth}
                      strokeDasharray={`${slice.dash} ${circumference}`}
                      strokeDashoffset={slice.offset}
                      strokeLinecap="butt"
                      opacity={hoveredId && !isActive ? 0.42 : 1}
                      style={{
                        cursor: 'pointer',
                        transition: 'opacity 150ms ease, stroke-width 150ms ease',
                      }}
                      onMouseEnter={() => setHoveredId(slice.cat.id)}
                      onMouseLeave={() => setHoveredId(null)}
                      onClick={() =>
                        onSelectCategory({
                          id: slice.cat.id,
                          name: slice.cat.name,
                          isParent: true,
                        })
                      }
                    />
                  );
                })}
              </g>
            </svg>

            <div className="up-donut-center">
              <span className="up-donut-total num">
                {formatCents(hoveredCat ? hoveredCat.spendCents : totalSpendCents, {
                  compact: true,
                })}
              </span>
              <span className="up-donut-label">
                {hoveredCat ? `${hoveredCat.name} (${Math.round(hoveredCat.sharePct)}%)` : 'Total spend'}
              </span>
            </div>
          </div>

          <div className="up-cat-list">
            {slices.map(({ cat, color }) => {
              const isExpanded = expandedId === cat.id;
              const hasChildren = cat.children && cat.children.length > 0;
              return (
                <div key={cat.id}>
                  <button
                    type="button"
                    className={`up-cat-row ${hoveredId === cat.id ? 'is-active' : ''}`}
                    onMouseEnter={() => setHoveredId(cat.id)}
                    onMouseLeave={() => setHoveredId(null)}
                    onClick={() => {
                      if (hasChildren) {
                        setExpandedId(isExpanded ? null : cat.id);
                      } else {
                        onSelectCategory({ id: cat.id, name: cat.name, isParent: true });
                      }
                    }}
                  >
                    <div className="up-cat-row-top">
                      <span className="up-cat-name-wrap">
                        <span className="up-cat-dot" style={{ backgroundColor: color }} />
                        <span className="up-cat-name">{cat.name}</span>
                        {hasChildren &&
                          (isExpanded ? (
                            <ChevronDown size={13} color="var(--up-text-muted)" />
                          ) : (
                            <ChevronRight size={13} color="var(--up-text-muted)" />
                          ))}
                      </span>

                      <span className="up-cat-amounts num">
                        <span className="up-cat-val">{formatCents(cat.spendCents)}</span>
                        <span className="up-cat-pct">{Math.round(cat.sharePct)}%</span>
                      </span>
                    </div>

                    <div className="up-bar-track">
                      <div
                        className="up-bar-fill"
                        style={{
                          width: `${Math.min(100, Math.max(2, cat.sharePct))}%`,
                          backgroundColor: color,
                        }}
                      />
                    </div>
                  </button>

                  {isExpanded && hasChildren && (
                    <div
                      style={{
                        paddingLeft: 18,
                        paddingBottom: 6,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 2,
                      }}
                    >
                      {cat.children.slice(0, 6).map((sub) => (
                        <button
                          key={sub.id}
                          type="button"
                          className="up-cat-row"
                          style={{ padding: '4px 8px' }}
                          onClick={() =>
                            onSelectCategory({
                              id: sub.id,
                              name: sub.name,
                              isParent: false,
                            })
                          }
                        >
                          <div className="up-cat-row-top">
                            <span className="up-panel-sub" style={{ margin: 0, color: 'var(--up-text-secondary)' }}>
                              {sub.name} ({sub.transactionCount})
                            </span>
                            <span className="up-cat-val num" style={{ fontSize: 12.5 }}>
                              {formatCents(sub.spendCents)}
                            </span>
                          </div>
                        </button>
                      ))}

                      <button
                        type="button"
                        className="up-link-btn"
                        style={{
                          fontSize: 12,
                          color: 'var(--up-coral-strong)',
                          padding: '4px 8px',
                        }}
                        onClick={() =>
                          onSelectCategory({ id: cat.id, name: cat.name, isParent: true })
                        }
                      >
                        Inspect all {cat.name} transactions ({cat.transactionCount})
                        {cat.changePct !== null ? ` · ${formatPercent(cat.changePct)} vs prior` : ''}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
};
