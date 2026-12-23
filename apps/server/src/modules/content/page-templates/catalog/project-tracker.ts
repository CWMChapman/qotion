import { bullet, callout, database, day, h3, p, todo, type DatabaseSpec, type TemplateSpec } from "../spec.ts";

const projects: DatabaseSpec = {
  key: "projects",
  title: "Projects",
  icon: "🗺️",
  description: "One row per outcome. Progress is the share of its tasks that are done.",
  properties: [
    { key: "name", name: "Project", type: "title" },
    { key: "state", name: "State", type: "status", options: [["Planned", "gray", "to_do"], ["Active", "blue", "in_progress"], ["On hold", "orange", "in_progress"], ["Shipped", "green", "complete"]] },
    { key: "progress", name: "Progress", type: "rollup", relation: "tasks", target: "points", fn: "average", format: "percent" },
    { key: "dates", name: "Dates", type: "date" },
    { key: "outcome", name: "Outcome", type: "text" },
    { key: "tasks", name: "Tasks", type: "relation", to: "tasks", pair: "project" },
  ],
  views: [
    { name: "All projects", type: "table", show: ["name", "state", "progress", "dates", "outcome"], widths: { name: 210, state: 110, progress: 100, dates: 270, outcome: 300 } },
    { name: "By state", type: "board", show: ["name", "progress", "dates"], groupBy: "state" },
  ],
  rows: [
    {
      key: "map",
      title: "Trail map on the web",
      icon: "🥾",
      values: { state: "Active", dates: day(-18, 16), outcome: "Walkers can pick a route on their phone" },
      body: [
        h3("What done looks like"),
        bullet("Ten routes with distance, climb and a photo"),
        bullet("Loads quickly on a weak signal"),
        h3("Open questions"),
        todo("Do we show dog-friendly routes separately?"),
        todo("Who checks the route photos?", true),
      ],
    },
    { key: "welcome", title: "Friendlier welcome emails", icon: "💌", values: { state: "Active", dates: day(-6, 9), outcome: "New members book a first walk within a week" } },
    { key: "survey", title: "Member survey", icon: "🗳️", values: { state: "Planned", dates: day(12, 33), outcome: "We know which three routes to add next" } },
  ],
};

const TASK_WIDTHS = { name: 230, due: 160, priority: 100, status: 120, project: 190 };

const tasks: DatabaseSpec = {
  key: "tasks",
  title: "Tasks",
  icon: "✅",
  properties: [
    { key: "name", name: "Task", type: "title" },
    { key: "status", name: "Status", type: "status", options: [["Not started", "gray", "to_do"], ["In progress", "blue", "in_progress"], ["In review", "purple", "in_progress"], ["Done", "green", "complete"]] },
    { key: "due", name: "Due", type: "date" },
    { key: "priority", name: "Priority", type: "select", options: [["High", "red"], ["Medium", "yellow"], ["Low", "gray"]] },
    { key: "project", name: "Project", type: "relation", to: "projects", pair: "tasks", one: true },
    { key: "points", name: "Done %", type: "formula", expression: 'if(prop("status") == "Done", 100, 0)' },
  ],
  views: [
    { name: "Board", type: "board", show: ["name", "project", "due", "priority"], groupBy: "status" },
    {
      name: "Due next",
      type: "table",
      show: ["name", "due", "priority", "status", "project"],
      widths: TASK_WIDTHS,
      filter: [{ any: [{ prop: "status", statusGroup: "to_do" }, { prop: "status", statusGroup: "in_progress" }] }],
      sort: [["due", "ascending"]],
    },
    { name: "Calendar", type: "calendar", show: ["name", "status"], dateBy: "due" },
    { name: "All tasks", type: "table", show: ["name", "status", "due", "priority", "project"], widths: TASK_WIDTHS, calculate: { name: "count_all" } },
  ],
  rows: [
    { title: "Walk and time the river loop", values: { status: "Done", due: day(-11), priority: "High", project: "map" } },
    { title: "Pick a map style people can read in the sun", values: { status: "Done", due: day(-7), priority: "Medium", project: "map" } },
    { title: "Write route descriptions", values: { status: "In progress", due: day(1), priority: "High", project: "map" }, body: [p("Keep each one under eighty words and say where the steep part is."), todo("River loop", true), todo("Old quarry"), todo("Beech wood")] },
    { title: "Test on a slow connection", values: { status: "Not started", due: day(6), priority: "High", project: "map" } },
    { title: "Add the bus stop nearest each start", values: { status: "Not started", due: day(11), priority: "Low", project: "map" } },
    { title: "Read ten recent replies from new members", values: { status: "Done", due: day(-3), priority: "Medium", project: "welcome" } },
    { title: "Draft the first-day email", values: { status: "In review", due: day(0), priority: "High", project: "welcome" } },
    { title: "Send a test to the volunteers", values: { status: "Not started", due: day(4), priority: "Medium", project: "welcome" } },
    { title: "List what we want to learn", values: { status: "Not started", due: day(14), priority: "Medium", project: "survey" } },
  ],
};

export const projectTracker: TemplateSpec = {
  id: "project-tracker",
  version: 1,
  description: "Projects and their tasks, with progress that adds itself up.",
  category: "Work",
  page: {
    title: "Project & task tracker",
    icon: "🧭",
    cover: "ocean",
    blocks: [
      callout("👋", "blue", "**Start here:** drag a task to Done and watch its project’s progress move. When you are ready, delete the sample rows and add your own."),
      database("tasks"),
      database("projects"),
    ],
    databases: [projects, tasks],
  },
};
