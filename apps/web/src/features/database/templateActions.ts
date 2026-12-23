// The template writes as store actions (templates.ts holds the logic).
import type { Ctx, DatabaseActions } from "./actions.ts";
import { createTemplate, deleteTemplate, duplicateTemplate, loadTemplates, moveTemplate, setDefaultTemplate, showTemplateRow } from "./templates.ts";

type TemplateActions = Pick<
  DatabaseActions,
  "loadTemplates" | "createTemplate" | "duplicateTemplate" | "deleteTemplate" | "moveTemplate" | "setDefaultTemplate" | "showTemplateRow"
>;

export function templateActions(c: Ctx): TemplateActions {
  return {
    loadTemplates: async (id) => void (await loadTemplates(c, id)),
    createTemplate: (id) => createTemplate(c, id),
    duplicateTemplate: (id, templateId) => duplicateTemplate(c, id, templateId),
    deleteTemplate: (id, templateId) => deleteTemplate(c, id, templateId),
    moveTemplate: (id, templateId, index) => moveTemplate(c, id, { templateId, index }),
    setDefaultTemplate: (ref, templateId, scope) => setDefaultTemplate(c, ref, { templateId, scope }),
    showTemplateRow: (rowId, collectionId) => showTemplateRow(c, rowId, collectionId),
  };
}
