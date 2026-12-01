import type { BillCadence, LeakKind } from '../../shared/types.js';

export function formatCents(
  cents: number,
  options: { compact?: boolean; decimals?: number; showSign?: boolean } = {},
): string {
  const dollars = cents / 100;
  const { compact = false, decimals, showSign = false } = options;
  const abs = Math.abs(dollars);
  const sign = dollars < 0 ? '-' : showSign && dollars > 0 ? '+' : '';

  if (compact && abs >= 1000) {
    if (abs >= 1_000_000) {
      return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
    }
    const k = abs / 1000;
    return `${sign}$${k >= 100 ? Math.round(k) : k.toFixed(1)}k`;
  }

  const maxDigits = decimals !== undefined ? decimals : abs >= 1000 ? 0 : 2;
  const minDigits = decimals !== undefined ? decimals : maxDigits;

  return `${sign}$${abs.toLocaleString('en-AU', {
    minimumFractionDigits: minDigits,
    maximumFractionDigits: maxDigits,
  })}`;
}

export function formatExactCents(cents: number, showSign = false): string {
  const dollars = cents / 100;
  const abs = Math.abs(dollars);
  const sign = dollars < 0 ? '-' : showSign && dollars > 0 ? '+' : '';
  return `${sign}$${abs.toLocaleString('en-AU', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatPercent(value: number | null | undefined, showSign = true): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return '0%';
  }
  const rounded = Math.abs(value) >= 10 ? Math.round(value) : Number(value.toFixed(1));
  const prefix = showSign && rounded > 0 ? '+' : '';
  return `${prefix}${rounded}%`;
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return 'Unknown';
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T12:00:00` : iso;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-AU', {
    day: 'numeric',
    month: 'short',
  });
}

export function formatFullDate(iso: string | null | undefined): string {
  if (!iso) return 'Unknown';
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T12:00:00` : iso;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-AU', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function formatTimeAgo(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const diffSec = Math.max(0, Math.round((Date.now() - d.getTime()) / 1000));
  if (diffSec < 45) return 'just now';
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return formatShortDate(iso);
}

export function formatRelativeDays(days: number): string {
  if (days < 0) return `${Math.abs(days)}d ago`;
  if (days === 0) return 'Due today';
  if (days === 1) return 'Tomorrow';
  return `In ${days}d`;
}

export function formatCadence(cadence: BillCadence | string): string {
  const map: Record<string, string> = {
    weekly: 'Weekly',
    fortnightly: 'Fortnightly',
    monthly: 'Monthly',
    quarterly: 'Quarterly',
    annual: 'Annual',
  };
  return map[cadence.toLowerCase()] ?? cadence;
}

export function formatLeakKind(kind: LeakKind): string {
  const map: Record<LeakKind, string> = {
    subscription: 'Subscription',
    price_creep: 'Price creep',
    convenience_drain: 'Convenience drain',
    merchant_spike: 'Spending spike',
    category_overlap: 'Service overlap',
  };
  return map[kind] ?? kind;
}

export function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

export const CATEGORY_PALETTE = [
  '#FF7A64', // Electric Coral
  '#FFD84D', // Zap Yellow
  '#34D399', // Savings Emerald
  '#38BDF8', // Sky Cyan
  '#A78BFA', // Electric Violet
  '#FB923C', // Tangerine
  '#F472B6', // Flamingo Pink
  '#2DD4BF', // Teal Mint
  '#94A3B8', // Cool Slate
];

export function getCategoryColor(index: number, colorHint?: string): string {
  if (colorHint && /^#[0-9a-fA-F]{3,8}$/.test(colorHint)) {
    return colorHint;
  }
  return CATEGORY_PALETTE[index % CATEGORY_PALETTE.length];
}
