import {
  OptionId,
  ViewConfig,
  type PropertyDef,
  type PropertyDefParsed,
  type PropertyId,
  type PropertyType,
  type ViewId,
  type ViewType,
} from "@tn/core/contracts";
import { AppError } from "../../../errors.ts";

function defaultStatusConfig(newId: () => string): Extract<PropertyDef, { type: "status" }>["config"] {
  const notStarted = OptionId.parse(newId());
  const inProgress = OptionId.parse(newId());
  const done = OptionId.parse(newId());
  return {
    options: [
      { id: notStarted, name: "Not started", color: "gray" },
      { id: inProgress, name: "In progress", color: "blue" },
      { id: done, name: "Done", color: "green" },
    ],
    groups: [
      { id: "to_do", name: "To-do", optionIds: [notStarted] },
      { id: "in_progress", name: "In progress", optionIds: [inProgress] },
      { id: "complete", name: "Complete", optionIds: [done] },
    ],
    defaultOptionId: notStarted,
  };
}

type ConfigFactory = (newId: () => string) => PropertyDef["config"];

const noConfig: ConfigFactory = () => ({});

const DEFAULT_CONFIG: Record<PropertyType, ConfigFactory> = {
  title: noConfig,
  text: noConfig,
  number: () => ({ format: "number" }),
  select: () => ({ options: [] }),
  multi_select: () => ({ options: [] }),
  status: defaultStatusConfig,
  date: noConfig,
  url: noConfig,
  email: noConfig,
  phone: noConfig,
  checkbox: noConfig,
  files: noConfig,
  formula: () => ({ formulaVersion: 1, expression: "" }),
  created_time: noConfig,
  last_edited_time: noConfig,
  created_by: noConfig,
  last_edited_by: noConfig,
  person: noConfig,
  // A relation needs its target database; there is no sensible default.
  relation: () => {
    throw new AppError("VALIDATION_FAILED", "A relation needs a database to link", { reason: "CONFIG_REQUIRED" });
  },
  rollup: () => {
    throw new AppError("VALIDATION_FAILED", "A rollup needs a relation, a property and a calculation", { reason: "CONFIG_REQUIRED" });
  },
};

export function defaultPropertyConfig(type: PropertyType, newId: () => string): PropertyDef["config"] {
  return DEFAULT_CONFIG[type](newId);
}

export function titlePropertyDef(id: PropertyId): Extract<PropertyDef, { type: "title" }> {
  return { v: 1, id, name: "Name", type: "title", config: {} };
}

export function defaultTableViewConfig(viewId: ViewId, titleId: PropertyId): ViewConfig {
  return ViewConfig.parse({
    v: 1,
    id: viewId,
    name: "Table",
    type: "table",
    visible: [titleId],
    widths: {},
    sorts: [],
    quickFilters: [],
  });
}

export function defaultViewConfig(o: {
  id: ViewId;
  name: string;
  type: ViewType;
  properties: readonly PropertyDefParsed[];
}): ViewConfig {
  const titleProp = o.properties.find((p) => p.type === "title");
  const visible =
    titleProp !== undefined ? [titleProp.id] : o.properties.slice(0, 1).map((p) => p.id);
  const boardCards =
    o.type === "board" ? { cardPreview: { type: "page_content" }, colorColumns: true, cardSize: "medium" } : {};
  return ViewConfig.parse({
    v: 1,
    id: o.id,
    name: o.name,
    type: o.type,
    visible,
    widths: {},
    sorts: [],
    quickFilters: [],
    ...boardCards,
  });
}
