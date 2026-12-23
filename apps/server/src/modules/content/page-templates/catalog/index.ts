import type { TemplateSpec } from "../spec.ts";
import { budgetEnvelopes } from "./budget-envelopes.ts";
import { contentCalendar } from "./content-calendar.ts";
import { habitTracker } from "./habit-tracker.ts";
import { notesHub } from "./notes-hub.ts";
import { projectTracker } from "./project-tracker.ts";

/** The built-in page templates, in gallery order. All content is original and all sample data invented. */
export const PAGE_TEMPLATES: readonly TemplateSpec[] = [projectTracker, contentCalendar, habitTracker, budgetEnvelopes, notesHub];
