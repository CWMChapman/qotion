import { callout, database, day, h3, step, type DatabaseSpec, type RowSpec, type TemplateSpec } from "../spec.ts";

const HABITS = ["move", "read", "outside", "tidy", "sleep"] as const;
type Habit = (typeof HABITS)[number];

/** One past day: what was ticked, and how it felt. */
function logged(offset: number, title: string, o: { energy: "Low" | "Steady" | "High"; done: readonly Habit[] }): RowSpec {
  return { title, values: { date: day(offset), energy: o.energy, ...Object.fromEntries(HABITS.map((habit) => [habit, o.done.includes(habit)])) } };
}

const WIDTHS = { name: 190, date: 160, move: 80, read: 80, outside: 90, tidy: 90, sleep: 110, score: 80, energy: 100 };

const score = `round((${HABITS.map((habit) => `if(prop("${habit}"), 1, 0)`).join(" + ")}) / ${HABITS.length} * 100) + "%"`;

const log: DatabaseSpec = {
  key: "log",
  title: "Daily log",
  icon: "📆",
  properties: [
    { key: "name", name: "Day in a few words", type: "title" },
    { key: "date", name: "Date", type: "date" },
    { key: "move", name: "Move", type: "checkbox" },
    { key: "read", name: "Read", type: "checkbox" },
    { key: "outside", name: "Outside", type: "checkbox" },
    { key: "tidy", name: "Tidy up", type: "checkbox" },
    { key: "sleep", name: "Bed by 11", type: "checkbox" },
    { key: "score", name: "Score", type: "formula", expression: score },
    { key: "energy", name: "Energy", type: "select", options: [["Low", "red"], ["Steady", "yellow"], ["High", "green"]] },
  ],
  views: [
    {
      name: "Past week",
      type: "table",
      show: ["name", "date", ...HABITS, "score", "energy"],
      widths: WIDTHS,
      calculate: { move: "percent_checked", read: "percent_checked", outside: "percent_checked", tidy: "percent_checked", sleep: "percent_checked" },
      filter: [{ prop: "date", within: "past_week" }],
      sort: [["date", "descending"]],
    },
    { name: "Calendar", type: "calendar", show: ["name", "score"], dateBy: "date" },
    { name: "By energy", type: "board", show: ["name", "date", "score"], groupBy: "energy" },
    { name: "All days", type: "table", show: ["name", "date", ...HABITS, "score", "energy"], widths: WIDTHS, sort: [["date", "descending"]] },
  ],
  rows: [
    logged(0, "Off to a good start", { energy: "Steady", done: ["move", "outside"] }),
    logged(-1, "Long walk, early night", { energy: "High", done: ["move", "read", "outside", "sleep"] }),
    logged(-2, "Rain all day", { energy: "Low", done: ["read", "tidy"] }),
    logged(-3, "Everything clicked", { energy: "High", done: ["move", "read", "outside", "tidy", "sleep"] }),
    logged(-4, "Busy, but fine", { energy: "Steady", done: ["move", "outside", "sleep"] }),
    logged(-5, "Slept badly", { energy: "Low", done: ["outside"] }),
    logged(-6, "Finished the book", { energy: "Steady", done: ["read", "tidy", "sleep"] }),
    logged(-7, "Cleared the kitchen table", { energy: "Steady", done: ["move", "tidy"] }),
    logged(-8, "Friends over", { energy: "High", done: ["move", "outside", "tidy"] }),
    logged(-9, "First day", { energy: "Steady", done: ["move", "read"] }),
  ],
};

const habits: DatabaseSpec = {
  key: "habits",
  title: "My habits",
  icon: "🎯",
  description: "Why each one is worth it, and what reminds you.",
  properties: [
    { key: "name", name: "Habit", type: "title" },
    { key: "stage", name: "Stage", type: "status", options: [["Resting", "gray", "to_do"], ["Building", "blue", "in_progress"], ["Second nature", "green", "complete"]] },
    { key: "cue", name: "Do it right after", type: "text" },
    { key: "small", name: "Smallest version", type: "text" },
    { key: "since", name: "Since", type: "date" },
  ],
  views: [{ name: "All habits", type: "table", show: ["name", "stage", "cue", "small", "since"], widths: { name: 150, cue: 220, small: 230 } }],
  rows: [
    { title: "Move", icon: "🏃", values: { stage: "Building", cue: "The first coffee", small: "Put the shoes on", since: day(-9) } },
    { title: "Read", icon: "📖", values: { stage: "Building", cue: "Getting into bed", small: "One page", since: day(-9) } },
    { title: "Outside", icon: "🌤️", values: { stage: "Second nature", cue: "Lunch", small: "Once around the block", since: day(-60) } },
    { title: "Tidy up", icon: "🧺", values: { stage: "Building", cue: "Dinner", small: "Clear one surface", since: day(-9) } },
    { title: "Bed by 11", icon: "🌙", values: { stage: "Building", cue: "The last episode", small: "Phone stays in the hall", since: day(-9) } },
  ],
};

export const habitTracker: TemplateSpec = {
  id: "habit-tracker",
  version: 1,
  description: "One row a day, one tick per habit, and a score to nudge you.",
  category: "Personal",
  page: {
    title: "Habit tracker",
    icon: "🌱",
    cover: "meadow",
    blocks: [
      callout("☀️", "green", "**Each evening:** add a row with today’s date and tick what you did. The bottom of each column shows how often you kept that habit this week."),
      database("log"),
      database("habits"),
      h3("Swap in your own habits"),
      step("Rename a checkbox column to the habit you want."),
      step("Added or removed a column? Update the **Score** formula so it counts the right ones."),
      step("Missed a day? Skip it. The next row matters more."),
    ],
    databases: [log, habits],
  },
};
