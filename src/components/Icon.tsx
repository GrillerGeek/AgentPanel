/** Line icons on a 16px grid, drawn with 1.4px strokes in the text colour. */
const PATHS = {
  close: "M4.5 4.5l7 7M11.5 4.5l-7 7",
  code: "M5.5 5L2.5 8l3 3M10.5 5l3 3-3 3",
  notes: "M3.5 2.5h9v11h-9zM6 5.8h4M6 8.2h4M6 10.6h2.2",
  play: "M5.5 3.8v8.4l6.5-4.2z",
  plus: "M8 3.5v9M3.5 8h9",
  review: "M3.5 2.5h6l3 3v8h-9zM8 6.2v3.4M6.3 7.9h3.4M6.3 11.4h3.4",
  settings: "M2.5 5h6M11.5 5h2M2.5 11h2M7.5 11h6M10 3.5v3M6 9.5v3",
  split: "M2.5 3.5h11v9h-11zM8 3.5v9",
} as const;

export type IconName = keyof typeof PATHS;

/** Decorative: the button around it needs its own name. */
export function Icon({ name }: { name: IconName }) {
  return (
    <svg
      className="icon"
      viewBox="0 0 16 16"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
