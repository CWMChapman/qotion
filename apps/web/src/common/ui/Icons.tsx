// Small inline SVG icons drawn to resemble Notion's UI glyphs. All use currentColor.
import type { ReactNode } from "react";
import type { PropertyType, ViewType } from "@tn/core/contracts";
import "./Button.css";

type P = { size?: number; className?: string };

const svg = (size: number, className: string | undefined, children: ReactNode) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
    {children}
  </svg>
);

// Home and Settings glyphs: 24-unit grid, 1.5 stroke.
const line = (size: number, className: string | undefined, children: ReactNode) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
    {children}
  </svg>
);

export const IconSun = ({ size = 18, className }: P) => line(size, className, <><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8" /></>);
export const IconSunrise = ({ size = 18, className }: P) => line(size, className, <><path d="M7 17a5 5 0 0 1 10 0" /><path d="M2.5 17H4M20 17h1.5M3 20.5h18M12 3v6M9 6l3-3 3 3M5.3 10.3l1.5 1.5M18.7 10.3l-1.5 1.5" /></>);
export const IconMoon = ({ size = 18, className }: P) => line(size, className, <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5z" />);
export const IconClock = ({ size = 18, className }: P) => line(size, className, <><circle cx="12" cy="12" r="8.5" /><path d="M12 7v5l3.5 2" /></>);
export const IconPerson = ({ size = 18, className }: P) => line(size, className, <><circle cx="12" cy="8" r="4" /><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0" /></>);
export const IconSliders = ({ size = 18, className }: P) => line(size, className, <><path d="M4 7h9M19 7h1M4 17h1M11 17h9" /><circle cx="16" cy="7" r="3" /><circle cx="8" cy="17" r="3" /></>);
export const IconBellOff = ({ size = 18, className }: P) => line(size, className, <><path d="M6 16.5V10a6 6 0 0 1 10.2-4.3M18 11v5.5l1.5 1.5H6M10 21h4M4 4l16 16" /></>);
export const IconBell = ({ size = 18, className }: P) => line(size, className, <><path d="M6 16.5V10a6 6 0 0 1 12 0v6.5l1.5 1.5h-15z" /><path d="M10 21h4" /></>);
export const IconPeople = ({ size = 18, className }: P) => line(size, className, <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.7a3.5 3.5 0 0 1 0 6.6M18 14.3a6.5 6.5 0 0 1 3.5 5.7" /></>);
export const IconPlug = ({ size = 18, className }: P) => line(size, className, <path d="M9 3v5M15 3v5M6.5 8h11v3a5.5 5.5 0 0 1-11 0zM12 16.5V21" />);
export const IconKey = ({ size = 18, className }: P) => line(size, className, <><circle cx="8" cy="15" r="4.5" /><path d="M11.2 11.8 20 3M16.5 6.5l3 3M14 9l2 2" /></>);
export const IconWarning = ({ size = 18, className }: P) => line(size, className, <><path d="M12 3.5 21.5 20h-19z" /><path d="M12 10v4.5M12 17.2v.1" /></>);

export const IconSearch = ({ size = 18, className }: P) => svg(size, className, <><circle cx="8.5" cy="8.5" r="5" /><path d="M12.3 12.3 16.5 16.5" /></>);
export const IconHome = ({ size = 18, className }: P) => svg(size, className, <><path d="M3.5 9 10 3.8 16.5 9" /><path d="M5.2 7.8v8h3.6v-4.4h2.4v4.4h3.6v-8" /></>);
export const IconInbox = ({ size = 18, className }: P) => svg(size, className, <><path d="M3.5 11.5 5.5 4.5h9l2 7v4h-13z" /><path d="M3.5 11.5h4l.8 1.6h3.4l.8-1.6h4" /></>);
export const IconSettings = ({ size = 18, className }: P) => svg(size, className, <><circle cx="10" cy="10" r="2.4" /><path d="M10 2.8v2M10 15.2v2M2.8 10h2M15.2 10h2M4.9 4.9l1.4 1.4M13.7 13.7l1.4 1.4M4.9 15.1l1.4-1.4M13.7 6.3l1.4-1.4" /></>);
export const IconTemplates = ({ size = 18, className }: P) => svg(size, className, <><rect x="3.5" y="3.5" width="13" height="4" rx="1" /><rect x="3.5" y="10.5" width="5" height="6" rx="1" /><rect x="11.5" y="10.5" width="5" height="6" rx="1" /></>);
export const IconImport = ({ size = 18, className }: P) => svg(size, className, <><path d="M10 3.5v8.5M6.5 8.8 10 12.3l3.5-3.5" /><path d="M4 13v3.5h12V13" /></>);
export const IconTrash = ({ size = 18, className }: P) => svg(size, className, <><path d="M4 5.5h12M8 5.5V4h4v1.5M5.5 5.5l.8 10.5h7.4l.8-10.5" /></>);
export const IconReset = ({ size = 18, className }: P) => svg(size, className, <><path d="M4 10a6 6 0 1 0 1.8-4.3" /><path d="M4 3.5v3h3" /></>);
export const IconCompose = ({ size = 18, className }: P) => svg(size, className, <><path d="M9 4H5a1.5 1.5 0 0 0-1.5 1.5v9A1.5 1.5 0 0 0 5 16h9a1.5 1.5 0 0 0 1.5-1.5V11" /><path d="M14.5 3.5 16.5 5.5 10 12H8v-2z" /></>);
export const IconChevronDown = ({ size = 12, className }: P) => svg(size, className, <path d="M5 8l5 5 5-5" />);
export const IconChevronRight = ({ size = 12, className }: P) => svg(size, className, <path d="M8 5l5 5-5 5" />);
export const IconChevronLeft = ({ size = 12, className }: P) => svg(size, className, <path d="M12 5l-5 5 5 5" />);
export const IconChevronUp = ({ size = 12, className }: P) => svg(size, className, <path d="M5 12l5-5 5 5" />);
export const IconDoubleRight = ({ size = 18, className }: P) => svg(size, className, <><path d="M5 5l5 5-5 5" /><path d="M10.5 5l5 5-5 5" /></>);
export const IconDoubleLeft = ({ size = 18, className }: P) => svg(size, className, <><path d="M15 5l-5 5 5 5" /><path d="M9.5 5l-5 5 5 5" /></>);
export const IconExpand = ({ size = 18, className }: P) => svg(size, className, <><path d="M11.5 3.5h5v5M16.5 3.5 11 9M8.5 16.5h-5v-5M3.5 16.5 9 11" /></>);
export const IconMore = ({ size = 18, className }: P) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="currentColor" className={className} aria-hidden>
    <circle cx="4.5" cy="10" r="1.4" /><circle cx="10" cy="10" r="1.4" /><circle cx="15.5" cy="10" r="1.4" />
  </svg>
);
export const IconPlus = ({ size = 16, className }: P) => svg(size, className, <path d="M10 4v12M4 10h12" />);
export const IconClose = ({ size = 14, className }: P) => svg(size, className, <path d="M5 5l10 10M15 5 5 15" />);
export const IconStar = ({ size = 18, className }: P) => svg(size, className, <path d="m10 3.2 2 4.2 4.6.6-3.4 3.2.9 4.6L10 13.6l-4.1 2.2.9-4.6-3.4-3.2 4.6-.6z" />);
export const IconComment = ({ size = 18, className }: P) => svg(size, className, <path d="M4 4.5h12v8.5H9l-3.5 3v-3H4z" />);
export const IconFilter = ({ size = 18, className }: P) => svg(size, className, <path d="M3.5 5.5h13M6 10h8M8.5 14.5h3" />);
export const IconSort = ({ size = 18, className }: P) => svg(size, className, <><path d="M6.5 15.5v-11M3.8 7.2l2.7-2.7 2.7 2.7" /><path d="M13.5 4.5v11M10.8 12.8l2.7 2.7 2.7-2.7" /></>);
export const IconBolt = ({ size = 18, className }: P) => svg(size, className, <path d="M11 2.8 4.8 11h4.6L9 17.2 15.2 9h-4.6z" />);
export const IconMenu = ({ size = 18, className }: P) => svg(size, className, <path d="M3.5 5.5h13M3.5 10h13M3.5 14.5h13" />);
export const IconDrag = ({ size = 14, className }: P) => (
  <svg width={size} height={size} viewBox="0 0 10 16" fill="currentColor" className={className} aria-hidden>
    <circle cx="3" cy="3" r="1.2" /><circle cx="7" cy="3" r="1.2" /><circle cx="3" cy="8" r="1.2" /><circle cx="7" cy="8" r="1.2" /><circle cx="3" cy="13" r="1.2" /><circle cx="7" cy="13" r="1.2" />
  </svg>
);
export const IconArrowUp = ({ size = 16, className }: P) => svg(size, className, <path d="M10 16V4M5 9l5-5 5 5" />);
export const IconArrowDown = ({ size = 16, className }: P) => svg(size, className, <path d="M10 4v12M5 11l5 5 5-5" />);
export const IconArrowRight = ({ size = 16, className }: P) => svg(size, className, <path d="M4 10h12M11 5l5 5-5 5" />);
export const IconArrowUpRight = ({ size = 12, className }: P) => svg(size, className, <><path d="M6 14 14 6M7.5 6H14v6.5" /></>);
export const IconDownload = ({ size = 16, className }: P) => svg(size, className, <path d="M10 3.5v9M6.2 9 10 12.7 13.8 9M4 16h12" />);
export const IconCopy = ({ size = 16, className }: P) => svg(size, className, <><rect x="6.5" y="6.5" width="9.5" height="9.5" rx="1.5" /><path d="M13.5 6.5V4.8A1.3 1.3 0 0 0 12.2 3.5H4.8A1.3 1.3 0 0 0 3.5 4.8v7.4a1.3 1.3 0 0 0 1.3 1.3h1.7" /></>);
export const IconLink = ({ size = 16, className }: P) => svg(size, className, <><path d="M8.8 11.2a3 3 0 0 0 4.2 0l2.3-2.3a3 3 0 0 0-4.2-4.2l-.9.9" /><path d="M11.2 8.8a3 3 0 0 0-4.2 0l-2.3 2.3a3 3 0 0 0 4.2 4.2l.9-.9" /></>);
export const IconDatabase = ({ size = 18, className }: P) => svg(size, className, <><rect x="3.5" y="4" width="13" height="12" rx="1.5" /><path d="M3.5 8h13M8 8v8" /></>);
export const IconPage = ({ size = 18, className }: P) => svg(size, className, <><path d="M5 3.5h6.5l3.5 3.5v9.5H5z" /><path d="M11.5 3.5V7H15" /></>);
export const IconTeamspace = ({ size = 18, className }: P) => svg(size, className, <><circle cx="7.5" cy="7.5" r="2.5" /><circle cx="13.5" cy="8.5" r="2" /><path d="M3 15.5c.6-2.4 2.4-3.6 4.5-3.6s3.9 1.2 4.5 3.6M12.5 12c1.9-.2 3.6.8 4.2 3" /></>);

// Database view type icons
export const IconTable = ({ size = 16, className }: P) => svg(size, className, <><rect x="3" y="4" width="14" height="12" rx="1.5" /><path d="M3 8h14M3 12h14M8 8v8" /></>);
export const IconBoard = ({ size = 16, className }: P) => svg(size, className, <><rect x="3" y="4" width="3.8" height="12" rx="1" /><rect x="8.1" y="4" width="3.8" height="8" rx="1" /><rect x="13.2" y="4" width="3.8" height="10" rx="1" /></>);
export const IconCalendar = ({ size = 16, className }: P) => svg(size, className, <><rect x="3" y="4.5" width="14" height="12" rx="1.5" /><path d="M3 8.5h14M7 3v3M13 3v3" /></>);
export const IconList = ({ size = 16, className }: P) => svg(size, className, <><path d="M7.5 5.5h9M7.5 10h9M7.5 14.5h9" /><path d="M3.8 5.5h.1M3.8 10h.1M3.8 14.5h.1" strokeWidth={2} /></>);

/** Tolerant view types ("unknown" from a newer build) fall back to the table glyph. */
export function ViewIcon({ type, size = 16 }: { type: ViewType | "unknown"; size?: number }) {
  if (type === "board") return <IconBoard size={size} />;
  if (type === "calendar") return <IconCalendar size={size} />;
  if (type === "list") return <IconList size={size} />;
  return <IconTable size={size} />;
}

// Property type icons (header and peek property list). Unknown types render as a page glyph.
const IconPaperclip = ({ size = 16 }: { size?: number }) => line(size, undefined, <path d="M20 11.5l-7.8 7.8a5 5 0 0 1-7-7l8.3-8.4a3.3 3.3 0 0 1 4.7 4.7l-8.3 8.3a1.7 1.7 0 0 1-2.4-2.4l7.7-7.6" />);

const PROP_ICONS: Record<PropertyType | "unknown", (size: number) => ReactNode> = {
  relation: (size) => <IconArrowUpRight size={size} />,
  rollup: (size) => <IconSearch size={size} />,
  title: (size) => (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="currentColor" aria-hidden>
      <text x="1.5" y="14.5" fontSize="11.5" fontWeight="600" fontFamily="Inter, system-ui, sans-serif">Aa</text>
    </svg>
  ),
  text: (size) => svg(size, undefined, <path d="M4 5.5h12M4 10h12M4 14.5h7.5" />),
  select: (size) => svg(size, undefined, <><circle cx="10" cy="10" r="6.5" /><path d="M7.3 8.8 10 11.5l2.7-2.7" /></>),
  multi_select: (size) => svg(size, undefined, <><path d="M8 6h8M8 10h8M8 14h8" /><path d="M4 6h.01M4 10h.01M4 14h.01" /></>),
  email: (size) => svg(size, undefined, <><circle cx="10" cy="10" r="2.8" /><path d="M12.8 10v1.2a1.8 1.8 0 0 0 3.6 0V10a6.4 6.4 0 1 0-2.6 5.2" /></>),
  phone: (size) => svg(size, undefined, <path d="M5 4h3l1.5 3.5L8 9a8 8 0 0 0 3 3l1.5-1.5L16 12v3a1.5 1.5 0 0 1-1.5 1.5C8.7 16.5 3.5 11.3 3.5 5.5A1.5 1.5 0 0 1 5 4Z" />),
  status: (size) => svg(size, undefined, <><circle cx="10" cy="10" r="6.5" strokeDasharray="2.6 1.9" /><circle cx="10" cy="10" r="2.2" fill="currentColor" stroke="none" /></>),
  date: (size) => svg(size, undefined, <><rect x="3.5" y="4.5" width="13" height="11.5" rx="1.5" /><path d="M3.5 8h13M7 3v3M13 3v3" /></>),
  url: (size) => svg(size, undefined, <><path d="M8.8 11.2a3 3 0 0 0 4.2 0l2.3-2.3a3 3 0 0 0-4.2-4.2l-.9.9" /><path d="M11.2 8.8a3 3 0 0 0-4.2 0l-2.3 2.3a3 3 0 0 0 4.2 4.2l.9-.9" /></>),
  number: (size) => svg(size, undefined, <path d="M8 3.5 6.5 16.5M13.5 3.5 12 16.5M4 7.5h12.5M3.5 12.5H16" />),
  checkbox: (size) => svg(size, undefined, <><rect x="3.5" y="3.5" width="13" height="13" rx="2.5" /><path d="m6.8 10.2 2.2 2.2 4.3-4.6" /></>),
  formula: (size) => svg(size, undefined, <path d="M14.5 4.5h-9l4.8 5.5-4.8 5.5h9" />),
  created_time: (size) => <IconClock size={size} />,
  last_edited_time: (size) => <IconClock size={size} />,
  files: (size) => <IconPaperclip size={size} />,
  created_by: (size) => <IconPerson size={size} />,
  last_edited_by: (size) => <IconPerson size={size} />,
  person: (size) => <IconPerson size={size} />,
  unknown: (size) => <IconPage size={size} />,
};

export function PropIcon({ type, size = 16 }: { type: PropertyType | "unknown"; size?: number }) {
  return <>{PROP_ICONS[type](size)}</>;
}

export function CheckMark({ size = 12 }: P) {
  return (
    <svg width={size} height={size} viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="m3 7.3 2.6 2.6L11 4.4" />
    </svg>
  );
}

// Row peek header.
export const IconExpandDiagonal = ({ size = 18, className }: P) => svg(size, className, <><path d="M4 8.5V4h4.5M4 4l4.8 4.8M16 11.5V16h-4.5M16 16l-4.8-4.8" /></>);
export const IconCollapseDiagonal = ({ size = 18, className }: P) => svg(size, className, <><path d="M8.8 4.5v4.3H4.5M8.8 8.8 4 4M11.2 15.5v-4.3h4.3M11.2 11.2 16 16" /></>);
export const IconSidePeek = ({ size = 18, className }: P) => svg(size, className, <><rect x="2" y="4.5" width="16" height="11" rx="2" /><path d="M10.5 7h5v6h-5z" fill="currentColor" strokeWidth={1} /></>);
export const IconCenterPeek = ({ size = 18, className }: P) => svg(size, className, <><rect x="2" y="4.5" width="16" height="11" rx="2" /><path d="M5.8 7.4h8.4v5.2H5.8z" fill="currentColor" strokeWidth={1} /></>);
export const IconFullPage = ({ size = 18, className }: P) => svg(size, className, <><rect x="2" y="4.5" width="16" height="11" rx="2" /><path d="M4.6 6.8h10.8v6.4H4.6z" fill="currentColor" strokeWidth={1} /></>);
export const IconNewTab = ({ size = 18, className }: P) => svg(size, className, <><path d="M5 3.5h6.5l4 4v9H5zM11.5 3.5v4h4" /></>);
