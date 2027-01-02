/** Line icons on a 16px grid, drawn with 1.4px strokes in the text colour. */
const PATHS = {
  alert: "M8 2.5v6.8M8 13.4v.1",
  branch: "M5 4.8v6.4M5 8.6c4 0 6-.6 6-3.4M5 4.8a1.4 1.4 0 100-2.8 1.4 1.4 0 000 2.8zM5 14a1.4 1.4 0 100-2.8A1.4 1.4 0 005 14zM11 5.2a1.4 1.4 0 100-2.8 1.4 1.4 0 000 2.8z",
  check: "M2.8 8.6l3.4 3.6 7-8",
  chevron: "M6 4l4 4-4 4",
  close: "M4.5 4.5l7 7M11.5 4.5l-7 7",
  code: "M5.5 5L2.5 8l3 3M10.5 5l3 3-3 3",
  collapse: "M5 3l3 2.5L11 3M5 13l3-2.5 3 2.5M3 8h10",
  dash: "M5 8h6",
  dot: "M12 8a4 4 0 11-8 0 4 4 0 018 0z",
  down: "M4 6l4 4 4-4",
  expand: "M5 5.5L8 3l3 2.5M5 10.5L8 13l3-2.5M3 8h10",
  folder: "M2.5 4h4L8 5.5h5.5v7h-11z",
  help: "M6 6.2c0-2.7 4.2-2.5 4.2.1 0 1.7-2.2 1.7-2.2 3.2M8 12v.1",
  machine: "M2.5 3.5h11v7h-11zM6 13h4M8 10.5V13",
  notes: "M3.5 2.5h9v11h-9zM6 5.8h4M6 8.2h4M6 10.6h2.2",
  play: "M5.5 3.8v8.4l6.5-4.2z",
  plus: "M8 3.5v9M3.5 8h9",
  ring: "M12.5 8a4.5 4.5 0 11-9 0 4.5 4.5 0 019 0z",
  refresh: "M12.8 8a4.8 4.8 0 11-1.5-3.5M11.6 1.8v2.9H8.7",
  review: "M3.5 2.5h6l3 3v8h-9zM8 6.2v3.4M6.3 7.9h3.4M6.3 11.4h3.4",
  settings: "M2.5 5h6M11.5 5h2M2.5 11h2M7.5 11h6M10 3.5v3M6 9.5v3",
  sort: "M4.5 3.5v9M2.5 10.5l2 2 2-2M9 4.5h5M9 8h3.5M9 11.5h2",
  split: "M2.5 3.5h11v9h-11zM8 3.5v9",
  up: "M4 10l4-4 4 4",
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
      fill={name === "dot" ? "currentColor" : "none"}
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
