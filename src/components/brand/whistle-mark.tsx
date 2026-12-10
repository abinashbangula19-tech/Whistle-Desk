import type { SVGProps } from "react";

/**
 * Minimal Whistle-Desk brand mark: geometric whistle silhouette in
 * `currentColor` paired with a tiny emerald live-status dot (#10B981).
 */
export function WhistleMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      <path d="M11 8h9l-2 4h-2.2a5.5 5.5 0 1 1-4.8-4Z" />
      <circle cx="9.5" cy="14.5" r="1.5" fill="currentColor" stroke="none" />
      <path d="M6.5 5.5 8 7" />
      <path d="M11 3.5V5" />
      <circle cx="19" cy="5" r="2.25" fill="#10B981" stroke="none" />
    </svg>
  );
}
