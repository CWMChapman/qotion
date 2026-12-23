import { bullet, callout, database, day, h2, h3, p, subpage, todo, type DatabaseSpec, type PageSpec, type TemplateSpec } from "../spec.ts";

const notes: DatabaseSpec = {
  key: "notes",
  title: "Notes",
  icon: "🗒️",
  properties: [
    { key: "name", name: "Note", type: "title" },
    { key: "kind", name: "Kind", type: "select", options: [["Idea", "yellow"], ["Meeting", "blue"], ["Reference", "green"], ["Journal", "pink"]] },
    { key: "area", name: "Area", type: "relation", to: "areas", pair: "notes", one: true },
    { key: "tags", name: "Tags", type: "multi_select", options: [["to try", "orange"], ["question", "purple"], ["quote", "brown"], ["how-to", "gray"]] },
    { key: "date", name: "Written", type: "date" },
    { key: "pinned", name: "Pinned", type: "checkbox" },
    { key: "source", name: "Source", type: "url" },
  ],
  views: [
    { name: "Newest", type: "table", show: ["name", "kind", "area", "tags", "date", "pinned"], widths: { name: 260, kind: 110, area: 110, tags: 130, date: 160, pinned: 90 }, sort: [["date", "descending"]] },
    { name: "Pinned", type: "list", show: ["name", "kind", "area"], filter: [{ prop: "pinned", is: true }], sort: [["date", "descending"]] },
    { name: "By kind", type: "board", show: ["name", "area", "tags"], groupBy: "kind" },
    { name: "Journal", type: "calendar", show: ["name", "kind"], dateBy: "date" },
  ],
  rows: [
    { title: "Try cooking once, eating twice", values: { kind: "Idea", area: "home", tags: ["to try"], date: day(0) }, body: [p("Double the recipe on Sunday, freeze half, label it with the day."), todo("Buy freezer boxes")] },
    { title: "Reading group: chapter four", values: { kind: "Meeting", area: "learning", tags: ["question"], date: day(-1) }, body: [h3("What we talked about"), bullet("The narrator is not telling us everything"), h3("For next time"), todo("Read to the end of part two"), todo("Bring one passage you disagreed with")] },
    { title: "How to sharpen a kitchen knife", values: { kind: "Reference", area: "home", tags: ["how-to"], date: day(-4), pinned: true }, body: [p("Low angle, light pressure, same number of strokes on each side."), p("Test it on a tomato, not on your thumb.")] },
    { title: "A quiet morning", values: { kind: "Journal", area: "health", date: day(-5) } },
    { title: "Questions I keep coming back to", values: { kind: "Idea", area: "learning", tags: ["question"], date: day(-8), pinned: true }, body: [bullet("What would this look like if it were easy?"), bullet("Who already knows how to do this?"), bullet("What can I leave out?")] },
    { title: "Stretches that help my back", values: { kind: "Reference", area: "health", tags: ["how-to"], date: day(-12) } },
    { title: "Catch-up about the spare room", values: { kind: "Meeting", area: "home", date: day(-16) } },
  ],
};

const areas: DatabaseSpec = {
  key: "areas",
  title: "Areas",
  icon: "🧩",
  description: "The few parts of life your notes belong to.",
  properties: [
    { key: "name", name: "Area", type: "title" },
    { key: "focus", name: "Right now", type: "text" },
    { key: "count", name: "Notes", type: "rollup", relation: "notes", target: "name", fn: "count_all" },
    { key: "latest", name: "Last note", type: "rollup", relation: "notes", target: "date", fn: "latest_date" },
    { key: "notes", name: "All notes", type: "relation", to: "notes", pair: "area" },
  ],
  views: [{ name: "All areas", type: "table", show: ["name", "focus", "count", "latest"], widths: { name: 140, focus: 260, count: 90, latest: 160 } }],
  rows: [
    { key: "home", title: "Home", icon: "🏡", values: { focus: "Make the spare room useful" } },
    { key: "learning", title: "Learning", icon: "📚", values: { focus: "Finish one book before the next" } },
    { key: "health", title: "Health", icon: "🫀", values: { focus: "Sleep first, everything else second" } },
  ],
};

const weeklyReview: PageSpec = {
  title: "Weekly review",
  icon: "🔎",
  blocks: [
    p("Twenty minutes, once a week. Untick the list and start again each time."),
    h3("Clear"),
    todo("Turn each line of Quick capture into a note, or delete it"),
    todo("Give every new note a kind and an area"),
    h3("Look back"),
    todo("Open the notes from this week and pin the one worth keeping close"),
    todo("Unpin what no longer matters"),
    h3("Look ahead"),
    todo("Update **Right now** for each area"),
    todo("Pick one idea to try"),
  ],
};

export const notesHub: TemplateSpec = {
  id: "notes-hub",
  version: 1,
  description: "One home for ideas, meetings and references that you can find again.",
  category: "Personal",
  page: {
    title: "Notes hub",
    icon: "🧠",
    cover: "dusk",
    blocks: [
      callout("✍️", "purple", "**Write first, file later:** jot things under Quick capture as they come. Once a week, use the Weekly review page below to sort them into Notes."),
      h2("Quick capture"),
      todo("Ask about the library’s seed collection"),
      todo("Song from the café: slow, with a cello"),
      todo("Idea: a shelf for things to give back"),
      subpage("Weekly review"),
      database("notes"),
      database("areas"),
    ],
    databases: [notes, areas],
    children: [weeklyReview],
  },
};
