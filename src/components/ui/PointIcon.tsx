// src/components/ui/PointIcon.tsx
'use client';

import React, { useId } from 'react';
import { cn } from '@/lib/utils';

interface PointIconProps {
  className?: string;
}

/**
 * Custom golden star-token Point emblem for HabitGrow's spendable Points economy.
 * Uses React useId() so multiple instances on the same page keep unique SVG gradient IDs.
 */
export function PointIcon({ className }: PointIconProps) {
  const uid = useId().replace(/:/g, '');
  const rimId = `pt-rim-${uid}`;
  const faceId = `pt-face-${uid}`;
  const starId = `pt-star-${uid}`;

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={cn('shrink-0', className)}
    >
      <defs>
        <linearGradient id={rimId} x1="3" y1="2" x2="21" y2="22" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FDE047" />
          <stop offset="50%" stopColor="#F59E0B" />
          <stop offset="100%" stopColor="#B45309" />
        </linearGradient>
        <linearGradient id={faceId} x1="5" y1="4" x2="19" y2="20" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FEF08A" />
          <stop offset="48%" stopColor="#FBBF24" />
          <stop offset="100%" stopColor="#D97706" />
        </linearGradient>
        <linearGradient id={starId} x1="12" y1="6.5" x2="12" y2="17.5" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="100%" stopColor="#FEF3C7" />
        </linearGradient>
      </defs>

      {/* Outer metallic gold coin rim */}
      <circle cx="12" cy="12" r="10.5" fill={`url(#${rimId})`} />
      {/* Inner recessed coin face */}
      <circle cx="12" cy="12" r="8.2" fill={`url(#${faceId})`} stroke="#FEF9C3" strokeOpacity="0.65" strokeWidth="0.9" />
      {/* Subtle bottom-inner bevel */}
      <path
        d="M6.6 15.2A6.6 6.6 0 0 0 17.4 15.2"
        stroke="#92400E"
        strokeOpacity="0.28"
        strokeWidth="1"
        strokeLinecap="round"
      />
      {/* Embossed 4-point sparkle star emblem */}
      <path
        d="M12 6.6L13.45 10.55L17.4 12L13.45 13.45L12 17.4L10.55 13.45L6.6 12L10.55 10.55L12 6.6Z"
        fill={`url(#${starId})`}
        stroke="#B45309"
        strokeOpacity="0.35"
        strokeWidth="0.6"
        strokeLinejoin="round"
      />
    </svg>
  );
}
