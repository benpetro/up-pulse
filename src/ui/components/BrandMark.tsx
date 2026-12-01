import React from 'react';

interface BrandMarkProps {
  className?: string;
}

export const BrandMark: React.FC<BrandMarkProps> = ({ className }) => (
  <svg
    className={className}
    viewBox="0 0 128 128"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <defs>
      <linearGradient id="up-mark-bg" x1="16" y1="14" x2="112" y2="114" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#1E202B" />
        <stop offset="100%" stopColor="#11131A" />
      </linearGradient>
      <linearGradient id="up-mark-pulse" x1="28" y1="92" x2="100" y2="34" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#FF7A64" />
        <stop offset="58%" stopColor="#FF9666" />
        <stop offset="100%" stopColor="#FFD84D" />
      </linearGradient>
    </defs>
    <rect
      x="13"
      y="13"
      width="102"
      height="102"
      rx="26"
      fill="url(#up-mark-bg)"
      stroke="#FF7A64"
      strokeOpacity="0.55"
      strokeWidth="2.5"
    />
    <line
      x1="28"
      y1="84"
      x2="100"
      y2="84"
      stroke="#FFFFFF"
      strokeOpacity="0.12"
      strokeWidth="1.5"
      strokeLinecap="round"
    />
    <path
      d="M28 84 H42 L53 54 L64 76 L81 38"
      stroke="url(#up-mark-pulse)"
      strokeWidth="8.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M69 39 L83 36 L87 50"
      stroke="#FFD84D"
      strokeWidth="7.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <circle cx="96" cy="84" r="6" fill="#34D399" />
  </svg>
);
