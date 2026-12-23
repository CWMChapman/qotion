import { bullet, callout, database, day, h3, p, step, type DatabaseSpec, type TemplateSpec } from "../spec.ts";

const content: DatabaseSpec = {
  key: "content",
  title: "Content",
  icon: "📝",
  properties: [
    { key: "name", name: "Piece", type: "title" },
    { key: "stage", name: "Stage", type: "status", options: [["Idea", "gray", "to_do"], ["Drafting", "yellow", "in_progress"], ["Editing", "orange", "in_progress"], ["Scheduled", "blue", "in_progress"], ["Published", "green", "complete"]] },
    { key: "date", name: "Publish on", type: "date" },
    { key: "channel", name: "Channel", type: "select", options: [["Newsletter", "purple"], ["Blog", "blue"], ["Social", "pink"], ["Video", "red"]] },
    { key: "campaign", name: "Campaign", type: "relation", to: "campaigns", pair: "content", one: true },
    { key: "hook", name: "Hook", type: "text" },
    { key: "link", name: "Live link", type: "url" },
    { key: "live", name: "Live %", type: "formula", expression: 'if(prop("stage") == "Published", 100, 0)' },
  ],
  views: [
    { name: "Calendar", type: "calendar", show: ["name", "channel", "stage"], dateBy: "date" },
    { name: "Pipeline", type: "board", show: ["name", "channel", "date"], groupBy: "stage" },
    { name: "Ideas", type: "list", show: ["name", "channel", "campaign"], filter: [{ prop: "stage", is: "Idea" }] },
    { name: "Everything", type: "table", show: ["name", "stage", "date", "channel", "campaign", "hook"], widths: { name: 260, hook: 280 }, sort: [["date", "ascending"]] },
  ],
  rows: [
    { title: "Five herbs that forgive you", values: { stage: "Published", date: day(-9), channel: "Blog", campaign: "windowsill", hook: "Start with the ones that survive a missed week" } },
    { title: "Meet the potting bench", values: { stage: "Published", date: day(-4), channel: "Video", campaign: "windowsill", hook: "Thirty seconds, no talking, lots of soil" } },
    {
      title: "Sunday letter: light, not water",
      values: { stage: "Scheduled", date: day(0), channel: "Newsletter", campaign: "windowsill", hook: "Most sad plants are in the wrong window" },
      body: [h3("Outline"), step("The plant that moved one metre and recovered"), step("How to read a window"), step("One thing to try this week"), h3("Before it goes out"), bullet("Read it aloud once"), bullet("Check every link")],
    },
    { title: "Repotting in ten photos", values: { stage: "Editing", date: day(2), channel: "Social", campaign: "swap", hook: "One photo per step, no captions needed" } },
    { title: "How the plant swap works", values: { stage: "Drafting", date: day(5), channel: "Blog", campaign: "swap", hook: "Bring one, take one, no money" } },
    { title: "Swap day reminder", values: { stage: "Drafting", date: day(9), channel: "Newsletter", campaign: "swap", hook: "What to bring and where to park" } },
    { title: "Which weeds are worth keeping?", values: { stage: "Idea", channel: "Blog", hook: "Three that feed bees" } },
    { title: "A tour of the compost heap", values: { stage: "Idea", channel: "Video", hook: "Oddly calming" } },
    { title: "Ask us anything about roots", values: { stage: "Idea", channel: "Social", campaign: "swap", hook: "Collect questions the week before" } },
  ],
};

const campaigns: DatabaseSpec = {
  key: "campaigns",
  title: "Campaigns",
  icon: "🎯",
  description: "A few weeks of content with one aim.",
  properties: [
    { key: "name", name: "Campaign", type: "title" },
    { key: "dates", name: "Runs", type: "date" },
    { key: "aim", name: "Aim", type: "text" },
    { key: "pieces", name: "Pieces", type: "rollup", relation: "content", target: "name", fn: "count_all" },
    { key: "published", name: "Published", type: "rollup", relation: "content", target: "live", fn: "average", format: "percent" },
    { key: "content", name: "Content", type: "relation", to: "content", pair: "campaign" },
  ],
  views: [{ name: "All campaigns", type: "table", show: ["name", "dates", "aim", "pieces", "published"], widths: { name: 200, aim: 300 } }],
  rows: [
    { key: "windowsill", title: "Windowsill season", icon: "🪴", values: { dates: day(-14, 3), aim: "Help first-timers keep one plant alive" } },
    { key: "swap", title: "Plant swap day", icon: "🔁", values: { dates: day(1, 21), aim: "Forty people through the door" } },
  ],
};

export const contentCalendar: TemplateSpec = {
  id: "content-calendar",
  version: 1,
  description: "Plan what goes out, where and when, from idea to published.",
  category: "Work",
  page: {
    title: "Content calendar",
    icon: "📣",
    cover: "sunset",
    blocks: [
      callout("🗓️", "orange", "**How to use it:** drop ideas in without a date. Give one a date when you commit to it, and it shows up on the calendar."),
      database("content"),
      database("campaigns"),
      h3("House style"),
      p("A few reminders to edit for your own voice:"),
      bullet("Say the useful thing in the first line"),
      bullet("One idea per piece; save the second for next week"),
      bullet("Describe every picture for people who cannot see it"),
    ],
    databases: [content, campaigns],
  },
};
