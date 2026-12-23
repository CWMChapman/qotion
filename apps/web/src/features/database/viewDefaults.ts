import type { Property, PropertyId, ViewConfigInput, ViewType } from "@tn/core/contracts";

/** What a layout needs to show anything: a board groups by status (else select), a calendar places by a date. */
export function layoutDefaults(type: ViewType, properties: readonly Property[]): Pick<ViewConfigInput, "group" | "calendarBy"> {
  if (type === "board") {
    const by = properties.find((p) => p.def.type === "status") ?? properties.find((p) => p.def.type === "select");
    return by === undefined ? {} : { group: { propertyId: by.def.id, hideEmpty: false, sort: "manual" } };
  }
  if (type === "calendar") {
    const by = properties.find((p) => p.def.type === "date");
    return by === undefined ? {} : { calendarBy: by.def.id };
  }
  return {};
}

/** The properties a new view shows: a table every one (database order), a board, calendar or list just the title. */
export function defaultVisible(type: ViewType, properties: readonly Property[]): PropertyId[] {
  const shown = type === "table" ? properties : properties.filter((p) => p.def.type === "title");
  return shown.map((p) => p.def.id);
}
