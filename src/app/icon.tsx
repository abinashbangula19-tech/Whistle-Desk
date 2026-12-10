import { ImageResponse } from "next/og";

// Whistle-Desk app icon — dark obsidian (#18181B) rounded square with a crisp
// white geometric whistle and a subtle emerald (#10B981) live-accent dot,
// matching `WhistleMark` in `src/components/brand/whistle-mark.tsx`.

export const runtime = "edge";
export const size = { width: 32, height: 32 };
export const contentType = "image/png";

export default function Icon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#18181B",
          borderRadius: 7,
        }}
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M11 8h9l-2 4h-2.2a5.5 5.5 0 1 1-4.8-4Z" />
          <circle cx="9.5" cy="14.5" r="1.5" fill="#FFFFFF" stroke="none" />
          <path d="M6.5 5.5 8 7" />
          <path d="M11 3.5V5" />
          <circle cx="19" cy="5" r="2.25" fill="#10B981" stroke="none" />
        </svg>
      </div>
    ),
    { ...size },
  );
}
