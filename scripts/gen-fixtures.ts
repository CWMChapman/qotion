// Generates the test fixtures in scripts/notion-raw/ from scratch. Everything here is invented: a made-up
// community centre planning its events. Deterministic, so a rerun gives the same files.
// Also writes the copies derived from it (web test fixture, importer views and parity ids).
// Run with: pnpm fixtures
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { writeDerived } from "./write-derived-fixtures.ts";

const raw = join(dirname(fileURLToPath(import.meta.url)), "notion-raw");

let seed = 20_270_101;
const rand = (): number => {
  seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
  return seed / 2 ** 32;
};
const int = (min: number, max: number): number => min + Math.floor(rand() * (max - min + 1));
function pick<T>(list: readonly T[]): T {
  const value = list[Math.floor(rand() * list.length)];
  if (value === undefined) throw new Error("pick from an empty list");
  return value;
}
const hex = (n: number): string => Array.from({ length: n }, () => int(0, 15).toString(16)).join("");
const uuid = (): string => `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(12)}`;

const opts = (...pairs: string[]): Array<{ name: string; color: string }> =>
  pairs.map((p) => {
    const [name = "", color = "default"] = p.split(":");
    return { name, color };
  });
const names = (list: Array<{ name: string }>): string[] => list.map((o) => o.name);

const VENUES = opts("Maple Hall:purple", "River Room:gray", "Dockside:orange", "All venues:blue", "Pop-up:default");
const CATEGORIES = opts("Workshop:red", "Talk:blue", "Social:pink", "Market:orange", "Meetup:default", "Game night:purple");
const STYLES = opts(
  "Full day:red", "Half day:pink", "Evening:yellow", "Drop-in:yellow", "Hands-on:blue", "Lightning:blue", "Series:default",
  "Open mic:green", "Stall:orange", "Swap table:orange", "Online:purple", "Hybrid:purple", "Chore:gray",
);
const VOLUNTEERS = opts("None:gray", "Greeter:red", "Cook:pink", "Greeter + Cook:orange");
const HOSTS = opts("Programs:blue", "Facilities:purple", "Kitchen:red", "Welcome desk:pink");
const THEMES = opts("Make:blue", "Learn:green", "Share:purple", "Neighbours:pink", "Outdoors:orange");
const SEASONS = opts("Kickoff:default", "Spring:green", "Summer:yellow", "Autumn:orange", "Winter:blue");
const STATUS_GROUPS = [
  { id: "to_do", name: "To-do", options: opts("Proposed:purple", "On Hold:brown", "Shortlisted:gray") },
  { id: "in_progress", name: "In progress", options: opts("Drafting:yellow", "Checking:orange", "Confirmed:blue", "Booked:pink") },
  { id: "complete", name: "Complete", options: opts("Done:green") },
];

interface Property {
  name: string;
  type: string;
  [config: string]: unknown;
}
const select = (name: string, options: unknown): Property => ({ name, type: "select", options });
const prop = (name: string, type: string): Property => ({ name, type });

const properties = [
  prop("Event", "title"),
  select("Venue", VENUES),
  prop("Flyer Link", "url"),
  prop("Summary", "text"),
  select("Category", CATEGORIES),
  prop("Waitlist", "number"),
  { name: "Turnout %", type: "formula", formula: 'if(prop("Invites") > 0, round(prop("Attendees") / prop("Invites") * 10000) / 100, empty)' },
  prop("Attendees", "number"),
  select("Style", STYLES),
  prop("Retro Notes", "text"),
  select("Needs Volunteer", VOLUNTEERS),
  select("Host", HOSTS),
  select("Theme", THEMES),
  prop("Event URL", "url"),
  prop("Event Date", "date"),
  { name: "Status", type: "status", defaultOption: "Proposed", groups: STATUS_GROUPS },
  prop("Budget OK", "checkbox"),
  prop("Signup Link", "url"),
  prop("Invites", "number"),
  select("Season", SEASONS),
];

// ---- views ----------------------------------------------------------------------------------------------------

const asc = (property: string): object[] => [{ property, direction: "ascending" }];
/** `on` is [property, propertyType, operator]; `value` is [type, value]. */
const rule = (on: [string, string, string], value: [string, string]): object => ({
  type: "property", property: on[0], propertyType: on[1], operator: on[2], value: { type: value[0], value: value[1] },
});
const group = (operator: string, filters: object[]): object => ({ type: "group", operator, filters });
let quick = 0;
const quickFilter = (property: string, operator = "enum_is"): object => ({
  id: `00000000-0000-4000-9000-${String(++quick).padStart(12, "0")}`, property, operator,
});
const widths = (visible: string[], title: number): Record<string, number> =>
  Object.fromEntries(visible.map((n) => [n, n === "Event" ? title : n === "Summary" ? 360 : 180]));

const allNames = properties.map((p) => p.name).sort();
const nextWeek = ["Event", "Event Date", "Venue", "Category", "Style", "Status", "Host", "Budget OK", "Summary"];
const byCategory = ["Event", "Event Date", "Venue", "Style", "Status", "Host"];
const suggestions = ["Event", "Status", "Venue", "Category", "Theme", "Summary"];

const views = [
  { id: "00000000-0000-4000-8000-000000000101", name: "Default view", type: "table", visible: allNames, widths: widths(allNames, 400) },
  { id: "00000000-0000-4000-8000-000000000102", name: "Calendar", type: "calendar", calendarBy: "Event Date", visible: ["Event", "Venue", "Category", "Status"] },
  {
    id: "00000000-0000-4000-8000-000000000103", name: "Pipeline", type: "board", cardLayout: "compact",
    visible: ["Event", "Venue", "Category", "Event Date", "Budget OK"],
    groupBy: { property: "Status", hideEmpty: false, sort: "ascending" }, sorts: asc("Event Date"),
  },
  {
    id: "00000000-0000-4000-8000-000000000104", name: "Next 7 Days", type: "table",
    filter: group("and", [
      rule(["Event Date", "date", "date_is_on_or_after"], ["relative", "today"]),
      rule(["Event Date", "date", "date_is_on_or_before"], ["relative", "one_week_from_now"]),
    ]),
    sorts: asc("Event Date"), visible: nextWeek, widths: widths(nextWeek, 420),
  },
  {
    id: "00000000-0000-4000-8000-000000000105", name: "By Category", type: "table",
    groupBy: { property: "Category", hideEmpty: true, sort: "manual" },
    quickFilters: [quickFilter("Venue"), quickFilter("Season"), quickFilter("Status", "status_is_group")],
    sorts: asc("Event Date"), visible: byCategory, widths: widths(byCategory, 380),
  },
  {
    id: "00000000-0000-4000-8000-000000000106", name: "Volunteer Queue", type: "table",
    filter: group("and", [
      group("or", names(VOLUNTEERS).slice(1).map((v) => rule(["Needs Volunteer", "select", "enum_is"], ["exact", v]))),
      rule(["Status", "status", "status_is_not"], ["is_option", "Done"]),
    ]),
    sorts: asc("Event Date"),
    visible: ["Event", "Needs Volunteer", "Event Date", "Venue", "Category", "Status", "Flyer Link", "Summary"],
  },
  {
    id: "00000000-0000-4000-8000-000000000107", name: "Wrap-up", type: "table",
    filter: group("and", [rule(["Status", "status", "status_is"], ["is_option", "Done"])]),
    quickFilters: [quickFilter("Venue"), quickFilter("Category")],
    sorts: [{ property: "Event Date", direction: "descending" }],
    visible: ["Event", "Event Date", "Venue", "Category", "Invites", "Attendees", "Turnout %", "Waitlist", "Event URL", "Retro Notes"],
  },
  {
    id: "00000000-0000-4000-8000-000000000108", name: "Suggestion Box", type: "table",
    filter: group("or", ["Proposed", "On Hold"].map((v) => rule(["Status", "status", "status_is"], ["is_option", v]))),
    quickFilters: [quickFilter("Category"), quickFilter("Venue"), quickFilter("Theme")],
    sorts: asc("Event"), visible: suggestions, widths: widths(suggestions, 300),
  },
];

// ---- words ----------------------------------------------------------------------------------------------------

const SUBJECTS = [
  "Seed swap", "Bike repair clinic", "Bread baking", "Board game evening", "Kite building", "Star gazing",
  "Mending circle", "Choir practice", "Compost basics", "Photo walk", "Pottery taster", "Story hour",
  "Soup supper", "Map making", "Bird box build", "Chess ladder", "Dance lesson", "Herb garden tour",
];
const PLACES = [
  "in the courtyard", "for beginners", "by the canal", "with tea", "on the green", "for families",
  "after work", "in the library corner", "at the east door", "under the awning",
];
const SENTENCES = [
  "Bring an apron if you have one.", "Chairs are stacked in the side cupboard.", "Doors open fifteen minutes early.",
  "The kettle needs filling before people arrive.", "Newcomers are welcome and no booking is needed.",
  "We have room for about twenty people.", "Tables go along the long wall.", "Ask at the desk for the spare key.",
  "Leftover materials go back in the blue crate.", "The ramp entrance is the easiest way in.",
];
const sentences = (n: number): string => Array.from({ length: n }, () => pick(SENTENCES)).join(" ");

// ---- rows -----------------------------------------------------------------------------------------------------

/** Rows that tests and scripts name directly. */
export const KNOWN = {
  checked: "00000000-0000-4000-8000-000000000201",
  peek: "00000000-0000-4000-8000-000000000202",
  header: "00000000-0000-4000-8000-000000000203",
};

const day = (offset: number): string => new Date(Date.UTC(2026, 11, 9 + offset)).toISOString().slice(0, 10);
const DATETIMES = ["2026-12-19 18:00:00Z", "2026-12-19 18:00:00Z", "2027-01-16 10:30:00Z", "2027-01-16 10:30:00Z"];
const statusNames = STATUS_GROUPS.flatMap((g) => names(g.options));
const maybe = <T>(chance: number, value: () => T): T | null => (rand() < chance ? value() : null);

const known = [KNOWN.checked, KNOWN.peek, KNOWN.header];
const FIXED_STATUS = ["Done", "Checking"];
const FIXED_TITLE = [undefined, "Spring seed swap in the courtyard", "Lantern walk planning meeting"];

function eventDate(i: number): string | null {
  if (i === 0) return day(-40);
  if (i === 1) return day(1);
  if (i < 7) return DATETIMES[i - 3] ?? null;
  if (i < 20) return day(int(0, 7));
  return maybe(0.7, () => day(int(-60, 75)));
}

const link = (kind: string, i: number): string => `https://example.com/${kind}/${i + 1}`;

/** Numbers and notes that only a finished event has. */
function results(i: number, done: boolean): Record<string, unknown> {
  const invites = done ? int(20, 400) : null;
  return {
    "Retro Notes": done ? sentences(int(1, 2)) : null,
    Invites: invites,
    Attendees: invites === null ? null : int(3, Math.max(4, Math.floor(invites / 3))),
    Waitlist: done ? int(0, 12) : null,
    "Event URL": done ? link("events", i) : null,
  };
}

function eventRow(i: number): Record<string, unknown> & { id: string } {
  const id = known[i] ?? uuid();
  const status = FIXED_STATUS[i] ?? pick(statusNames);
  const date = eventDate(i);
  const created = new Date(Date.UTC(2026, 10, 2, 9, i * 7)).toISOString().slice(0, 19).replace("T", " ");
  return {
    id,
    url: `https://app.notion.com/p/${id.replaceAll("-", "")}`,
    createdTime: `${created}Z`,
    Event: FIXED_TITLE[i] ?? `${pick(SUBJECTS)} ${pick(PLACES)} #${i + 1}`,
    Venue: maybe(0.95, () => pick(names(VENUES))),
    Category: i < 6 ? names(CATEGORIES)[i] : maybe(0.9, () => pick(names(CATEGORIES))),
    Style: maybe(0.95, () => pick(names(STYLES))),
    Status: status,
    Host: maybe(0.95, () => pick(names(HOSTS))),
    Theme: maybe(0.85, () => pick(names(THEMES))),
    Season: maybe(0.75, () => pick(names(SEASONS))),
    "Needs Volunteer": i % 9 === 4 ? pick(names(VOLUNTEERS).slice(1)) : "None",
    "Budget OK": i === 0 || rand() < 0.2 ? "__YES__" : "__NO__",
    Summary: maybe(0.95, () => sentences(int(1, 3))),
    ...results(i, status === "Done"),
    "Flyer Link": maybe(0.05, () => link("flyers", i)),
    "Signup Link": null,
    "date:Event Date:start": date,
    "date:Event Date:end": null,
    "date:Event Date:is_datetime": date?.includes(" ") ? 1 : 0,
  };
}

const rows = Array.from({ length: 111 }, (_, i) => eventRow(i));

// ---- bodies ---------------------------------------------------------------------------------------------------

function body(i: number): string {
  const parts = [`<b>${pick(SUBJECTS)} notes</b><br />${sentences(2)}`, sentences(int(2, 4))];
  if (i % 2 === 1) parts.push("## Running order", `1. Set up\n2. Welcome\n3. ${pick(SUBJECTS)}\n4. Tidy away`);
  if (i % 3 === 0) parts.push("## To bring", "- Name stickers\n- Spare extension lead\n- Biscuits");
  if (i % 5 === 0) parts.push("- [x] Room booked\n- [ ] Poster printed\n- [ ] Volunteers asked");
  if (i % 7 === 0) parts.push("---", `<i>${pick(SENTENCES)}</i> See [the floor plan](https://example.com/floor-plan).`);
  return `${parts.join("\n\n")}\n`;
}

const database = {
  id: "5a1c0de0000040008000000000000001",
  dataSource: "collection://5a1c0de0-0000-4000-8000-000000000002",
  title: "Event Planner",
  description: "Invented sample data. One row is one event at a made-up community centre.",
  url: "https://app.notion.com/p/5a1c0de0000040008000000000000001",
  teamspace: "Acme Workspace",
};

const json = (v: unknown): string => `${JSON.stringify(v, null, 2)}\n`;
rmSync(join(raw, "bodies"), { recursive: true, force: true });
mkdirSync(join(raw, "bodies"), { recursive: true });
writeFileSync(join(raw, "schema.json"), json({ database, properties, views }));
writeFileSync(join(raw, "rows.json"), json(rows));
// 86 rows have a body, 25 do not.
rows.slice(0, 86).forEach((row, i) => writeFileSync(join(raw, "bodies", `${row.id}.md`), body(i)));

// ---- the second database: a small task board ------------------------------------------------------------------

const tasks = join(raw, "task-list");
const taskSchema = {
  database: { id: "7a5c0de0000040008000000000000001", title: "Task List", description: "A small invented task board.\nDrag a card as its status changes." },
  properties: [
    select("Status", opts("Icebox:brown", "Sketches:purple", "Later:red", "Soon:yellow", "Next up:blue", "Finished:green")),
    prop("Due Date", "date"),
    prop("Date Created", "created_time"),
    prop("Last edited", "last_edited_time"),
    prop("Created by", "created_by"),
    prop("Last edited by", "last_edited_by"),
  ],
  views: [
    { id: "task-list-board-view", name: "Board View", type: "board", groupBy: { property: "Status", sort: "manual", hideEmpty: false }, cover: { type: "page_content" }, cardLayout: "default", visible: ["Name"] },
    { id: "task-list-list-view", name: "", type: "list", visible: ["Name", "Date Created"] },
  ],
};
taskSchema.properties.unshift(prop("Name", "title"));
/** `times` is [created, last edited]. */
const task = (id: string, times: [string, string], card: { Name: string; Status: string; due: string | null }): object => ({
  id, createdTime: times[0], lastEditedTime: times[1], Name: card.Name, Status: card.Status,
  "date:Due Date:start": card.due, "date:Due Date:end": null, "date:Due Date:is_datetime": 0,
});
rmSync(join(tasks, "bodies"), { recursive: true, force: true });
mkdirSync(join(tasks, "bodies"), { recursive: true });
writeFileSync(join(tasks, "schema.json"), json(taskSchema));
writeFileSync(
  join(tasks, "rows.json"),
  json([
    task("7a5c0de0-0000-4000-8000-0000000000a1", ["2026-12-07 09:15:00Z", "2026-12-09 17:40:00Z"], { Name: "Sort the tool shed", Status: "Next up", due: "2026-12-14" }),
    task("7a5c0de0-0000-4000-8000-0000000000a2", ["2026-12-08 11:30:00Z", "2026-12-08 11:45:00Z"], { Name: "Gather suggestions", Status: "Sketches", due: null }),
  ]),
);
writeFileSync(join(tasks, "bodies", "7a5c0de0-0000-4000-8000-0000000000a1.md"), "- [x] Count the trowels\n- [ ] Oil the shears\n- [ ] Label the shelves\n- [ ] Sweep the floor\n- [ ]\n");
writeFileSync(join(tasks, "bodies", "7a5c0de0-0000-4000-8000-0000000000a2.md"), "Ideas left in the box by the front desk.\n");

writeDerived({ database, properties, views, rows });
console.log(`rows: ${rows.length}`);
