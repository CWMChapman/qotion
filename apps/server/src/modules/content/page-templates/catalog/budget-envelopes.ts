import { callout, database, day, h3, step, type DatabaseSpec, type TemplateSpec } from "../spec.ts";

const envelopes: DatabaseSpec = {
  key: "envelopes",
  title: "Envelopes",
  icon: "✉️",
  description: "Money set aside for one purpose. What is left is worked out from your spending.",
  properties: [
    { key: "name", name: "Envelope", type: "title" },
    { key: "in", name: "Put in", type: "number", format: "number_with_commas" },
    { key: "spent", name: "Spent", type: "rollup", relation: "spending", target: "amount", fn: "sum", format: "number_with_commas" },
    { key: "left", name: "Left", type: "formula", expression: 'prop("in") - prop("spent")' },
    { key: "check", name: "Check", type: "formula", expression: 'if(prop("left") < 0, "Over", if(prop("left") < prop("in") * 0.2, "Nearly empty", "Fine"))' },
    { key: "spending", name: "Spending", type: "relation", to: "spending", pair: "envelope" },
  ],
  views: [{ name: "All envelopes", type: "table", show: ["name", "in", "spent", "left", "check"], widths: { name: 170, in: 100, spent: 100, left: 100, check: 130 }, calculate: { in: "sum" } }],
  rows: [
    { key: "food", title: "Groceries", icon: "🥕", values: { in: 420 } },
    { key: "home", title: "Home & bills", icon: "🏠", values: { in: 1150 } },
    { key: "travel", title: "Getting around", icon: "🚲", values: { in: 90 } },
    { key: "fun", title: "Fun", icon: "🎈", values: { in: 120 } },
  ],
};

const spending: DatabaseSpec = {
  key: "spending",
  title: "Spending",
  icon: "🧾",
  properties: [
    { key: "name", name: "What", type: "title" },
    { key: "amount", name: "Amount", type: "number", format: "number_with_commas" },
    { key: "date", name: "Date", type: "date" },
    { key: "envelope", name: "Envelope", type: "relation", to: "envelopes", pair: "spending", one: true },
    { key: "how", name: "Paid with", type: "select", options: [["Card", "blue"], ["Cash", "green"], ["Transfer", "purple"]] },
    { key: "repeats", name: "Repeats", type: "checkbox" },
  ],
  views: [
    { name: "Past month", type: "table", show: ["name", "amount", "date", "envelope", "how", "repeats"], widths: { name: 180, amount: 100, date: 160, envelope: 140, how: 110, repeats: 100 }, calculate: { amount: "sum" }, filter: [{ prop: "date", within: "past_month" }], sort: [["date", "descending"]] },
    { name: "Repeating", type: "table", show: ["name", "amount", "date", "envelope"], widths: { name: 180, amount: 100, date: 160, envelope: 140 }, calculate: { amount: "sum" }, filter: [{ prop: "repeats", is: true }], sort: [["amount", "descending"]] },
    { name: "Calendar", type: "calendar", show: ["name", "amount"], dateBy: "date" },
    { name: "Everything", type: "table", show: ["name", "amount", "date", "envelope", "how", "repeats"], widths: { name: 180, amount: 100, date: 160, envelope: 140, how: 110, repeats: 100 }, sort: [["date", "descending"]] },
  ],
  rows: [
    { title: "Market vegetables", values: { amount: 38, date: day(0), envelope: "food", how: "Cash" } },
    { title: "Weekly shop", values: { amount: 112, date: day(-2), envelope: "food", how: "Card" } },
    { title: "Cinema for two", values: { amount: 31, date: day(-3), envelope: "fun", how: "Card" } },
    { title: "New brake pads", values: { amount: 46, date: day(-5), envelope: "travel", how: "Card" } },
    { title: "Electricity", values: { amount: 84, date: day(-6), envelope: "home", how: "Transfer", repeats: true } },
    { title: "Weekly shop", values: { amount: 97, date: day(-9), envelope: "food", how: "Card" } },
    { title: "Train to the coast", values: { amount: 34, date: day(-11), envelope: "travel", how: "Card" } },
    { title: "Board game", values: { amount: 42, date: day(-14), envelope: "fun", how: "Card" } },
    { title: "Rent", values: { amount: 890, date: day(-15), envelope: "home", how: "Transfer", repeats: true } },
    { title: "Internet", values: { amount: 35, date: day(-17), envelope: "home", how: "Transfer", repeats: true } },
  ],
};

const goals: DatabaseSpec = {
  key: "goals",
  title: "Saving for",
  icon: "🐚",
  properties: [
    { key: "name", name: "Goal", type: "title" },
    { key: "saved", name: "Saved", type: "number", format: "number_with_commas" },
    { key: "target", name: "Target", type: "number", format: "number_with_commas" },
    { key: "progress", name: "Progress", type: "formula", expression: 'if(empty(prop("target")), "", round(prop("saved") / prop("target") * 100) + "%")' },
    { key: "by", name: "By", type: "date" },
  ],
  views: [{ name: "All goals", type: "table", show: ["name", "saved", "target", "progress", "by"], widths: { name: 200, saved: 100, target: 100, progress: 110, by: 160 }, calculate: { saved: "sum", target: "sum" } }],
  rows: [
    { title: "Three months of breathing room", icon: "🛟", values: { saved: 1850, target: 4000, by: day(210) } },
    { title: "Cabin by the lake", icon: "🛶", values: { saved: 360, target: 600, by: day(75) } },
    { title: "Laptop, when this one gives up", icon: "💻", values: { saved: 240, target: 1200, by: day(300) } },
  ],
};

export const budgetEnvelopes: TemplateSpec = {
  id: "budget-envelopes",
  version: 1,
  description: "Give your money a job, log what you spend, see what is left.",
  category: "Personal",
  page: {
    title: "Budget envelopes",
    icon: "💰",
    cover: "peach",
    blocks: [
      callout("💡", "yellow", "**The idea:** when money comes in, share it out between envelopes. Log each purchase against one, and stop when it is empty."),
      database("envelopes"),
      database("spending"),
      database("goals"),
      h3("When you get paid"),
      step("Add the new amount to **Put in** on each envelope. What was left over stays there."),
      step("Move anything you will not need to **Saving for**."),
      step("Look at **Repeating** once in a while and cancel what you no longer use."),
    ],
    databases: [envelopes, spending, goals],
  },
};
