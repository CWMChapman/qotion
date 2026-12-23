import type { ReactElement } from "react";
import type { PageTemplate, PageTemplateId } from "@tn/core/contracts";
import { templatesStore } from "../store.ts";
import "./TemplateList.css";

interface TemplateListProps {
  templates: readonly PageTemplate[];
  currentId: PageTemplateId | null;
  /** Phone: each row also says what the template is for. */
  detailed?: boolean;
}

/** The templates by category, in the server's order. */
export function TemplateList({ templates, currentId, detailed = false }: TemplateListProps): ReactElement {
  const categories = [...new Set(templates.map((template) => template.category))];
  return (
    <div className={detailed ? "template-list-nav template-list-nav--detailed" : "template-list-nav"}>
      {categories.map((category) => (
        <div key={category} role="group" aria-label={category}>
          <p className="template-list-nav__category">{category}</p>
          {templates.filter((template) => template.category === category).map((template) => (
            <button
              key={template.id}
              type="button"
              className="template-list-nav__item"
              aria-current={template.id === currentId ? "true" : undefined}
              onClick={() => templatesStore.show({ kind: "template", id: template.id })}
            >
              <span className="template-list-nav__icon" aria-hidden="true">{template.icon}</span>
              <span className="template-list-nav__name">{template.title}</span>
              {detailed && <span className="template-list-nav__about">{template.description}</span>}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}
