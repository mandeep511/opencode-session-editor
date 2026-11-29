import type { SVGProps } from "react";

export type IconName =
  | "search"
  | "chevron-down"
  | "chevron-right"
  | "chevron-left"
  | "plus"
  | "x"
  | "pencil"
  | "trash"
  | "copy"
  | "undo"
  | "redo"
  | "sliders"
  | "clock"
  | "shield"
  | "branch"
  | "check"
  | "alert"
  | "info"
  | "database"
  | "folder"
  | "terminal"
  | "wrench"
  | "book"
  | "external"
  | "sun"
  | "moon"
  | "refresh"
  | "arrow-right"
  | "lock"
  | "eye"
  | "command"
  | "spark"
  | "git-commit"
  | "download"
  | "message"
  | "layers"
  | "list"
  | "tree"
  | "sort"
  | "more";

const PATHS: Record<IconName, string[]> = {
  search: ["M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Z", "m20 20-3.6-3.6"],
  "chevron-down": ["m6 9 6 6 6-6"],
  "chevron-right": ["m9 6 6 6-6 6"],
  "chevron-left": ["m15 6-6 6 6 6"],
  plus: ["M12 5v14", "M5 12h14"],
  x: ["M6 6l12 12", "M18 6 6 18"],
  pencil: ["M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3Z", "m14 7 3 3"],
  trash: ["M4 7h16", "M9 7V5h6v2", "M6 7l1 13h10l1-13", "M10 11v5", "M14 11v5"],
  copy: ["M9 9h10v11H9z", "M5 15V4h10"],
  undo: ["M9 7 4 12l5 5", "M4 12h10a6 6 0 0 1 6 6"],
  redo: ["M15 7l5 5-5 5", "M20 12H10a6 6 0 0 0-6 6"],
  sliders: ["M4 8h10", "M18 8h2", "M4 16h4", "M12 16h8", "M14 5v6", "M8 13v6"],
  clock: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z", "M12 7v5l3 2"],
  shield: ["M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6l7-3Z", "m9 12 2 2 4-4"],
  branch: ["M6 4v10", "M6 8h6a4 4 0 0 1 4 4v2", "M6 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z", "M16 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z", "M6 6a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z"],
  check: ["m5 12 4 4L19 6"],
  alert: ["M12 4 3 20h18L12 4Z", "M12 10v4", "M12 17.5v.1"],
  info: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z", "M12 11v5", "M12 8v.1"],
  database: ["M12 7c4.4 0 8-1.1 8-2.5S16.4 2 12 2 4 3.1 4 4.5 7.6 7 12 7Z", "M4 4.5v15C4 20.9 7.6 22 12 22s8-1.1 8-2.5v-15", "M4 12c0 1.4 3.6 2.5 8 2.5s8-1.1 8-2.5"],
  folder: ["M3 6h6l2 2h10v11H3V6Z"],
  terminal: ["M4 5h16v14H4z", "m7 10 2 2-2 2", "M12 15h5"],
  wrench: ["M14.5 6.5a4 4 0 0 0-5.2 5.2L4 17v3h3l5.3-5.3a4 4 0 0 0 5.2-5.2l-2.4 2.4-2.8-2.8 2.2-2.6Z"],
  book: ["M4 5c3-1 6 0 8 2 2-2 5-3 8-2v13c-3-1-6 0-8 2-2-2-5-3-8-2V5Z", "M12 7v13"],
  external: ["M14 4h6v6", "M20 4 10 14", "M18 14v5H5V6h5"],
  sun: ["M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10Z", "M12 2v2", "M12 20v2", "m4.9 4.9 1.4 1.4", "m17.7 17.7 1.4 1.4", "M2 12h2", "M20 12h2", "m4.9 19.1 1.4-1.4", "m17.7 6.3 1.4-1.4"],
  moon: ["M20 14.5A8.5 8.5 0 0 1 9.5 4 7 7 0 1 0 20 14.5Z"],
  refresh: ["M20 11a8 8 0 1 0-2.3 7", "M20 4v7h-7"],
  "arrow-right": ["M5 12h14", "m13 6 6 6-6 6"],
  lock: ["M6 10h12v10H6z", "M9 10V7a3 3 0 0 1 6 0v3"],
  eye: ["M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z", "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z"],
  command: ["M9 6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6Z"],
  spark: ["M12 3v4", "M12 17v4", "M3 12h4", "M17 12h4", "m5.6 5.6 2.8 2.8", "m15.6 15.6 2.8 2.8", "m18.4 5.6-2.8 2.8", "m8.4 15.6-2.8 2.8"],
  "git-commit": ["M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z", "M2 12h7", "M15 12h7"],
  download: ["M12 3v12", "m7 10 5 5 5-5", "M4 20h16"],
  message: ["M4 5h16v11H9l-5 4V5Z"],
  layers: ["m12 3 9 5-9 5-9-5 9-5Z", "m3 13 9 5 9-5", "m3 17 9 5 9-5"],
  list: ["M4 6h.01", "M4 12h.01", "M4 18h.01", "M9 6h11", "M9 12h11", "M9 18h11"],
  tree: ["M3 11h5v4H3z", "M13 4h8v4h-8z", "M13 16h8v4h-8z", "M8 13h2.5V6H13", "M10.5 13v5H13"],
  sort: ["M7 4v15", "m4 16 3 3 3-3", "M17 20V5", "m14 8 3-3 3 3"],
  more: ["M5 12h.01", "M12 12h.01", "M19 12h.01"],
};

interface IconProps extends SVGProps<SVGSVGElement> {
  name: IconName;
  size?: number;
}

export function Icon({ name, size = 16, ...rest }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

export function RecastMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <rect x="1" y="1" width="22" height="22" rx="5.5" fill="currentColor" />
      <path d="M7 17V7h5.1a3.2 3.2 0 0 1 0 6.4H9.6V17H7Zm2.6-5.8h2.5a1.2 1.2 0 0 0 0-2.4H9.6v2.4Z" fill="var(--mark-ink, #f7f8f3)" />
      <path d="M13.6 13.4 17 17" stroke="var(--mark-ink, #f7f8f3)" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}
