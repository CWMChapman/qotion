import type { PageId, TemplateSummary } from "@tn/core/contracts";
import { IconPage, IconPlus, Menu, MenuItem, MenuSeparator, Popover, ReorderHandle, reorderKeyTarget } from "../../../../common/ui/index.ts";
import type { DbRef } from "../../selectors.ts";
import { databaseActions } from "../../store.ts";
import { resolveDefaultTemplate } from "../../templates.ts";
import { useDatabase } from "../../useStore.ts";
import { TemplateRowMenu } from "./TemplateRowMenu.tsx";

export interface TemplatesMenuProps {
  dbRef: DbRef;
  anchor: HTMLElement | null;
  onClose: () => void;
  /** `null` is "Empty". */
  onPick: (templateId: PageId | null) => void;
  onEdit: (templateId: PageId) => void;
  onCreate: () => void;
  onDelete: (template: TemplateSummary) => void;
}

export const templateName = (t: Pick<TemplateSummary, "title">): string => (t.title === "" ? "New page" : t.title);

type RowProps = Omit<TemplatesMenuProps, "anchor" | "onCreate"> & { template: TemplateSummary; isDefault: boolean; index: number };

function TemplateRow({ dbRef, template, isDefault, index, onClose, onPick, onEdit, onDelete }: RowProps) {
  const name = templateName(template);
  const move = (to: number) => void databaseActions.moveTemplate(dbRef.collectionId, template.id, to);
  return (
    <div
      className="tpl-row"
      data-template={template.id}
      data-reorder-row
      // A menu keeps Tab on its items, so the handle is not reachable by Tab here: Alt+arrows work from the row too.
      onKeyDownCapture={(e) => {
        const to = reorderKeyTarget(e, index);
        if (to === null) return;
        e.preventDefault();
        e.stopPropagation();
        move(to);
      }}
    >
      <ReorderHandle name={name} index={index} onMove={move} />
      <MenuItem
        className="tpl-row__pick"
        onSelect={() => {
          onClose();
          onPick(template.id);
        }}
      >
        <span className="tpl-row__icon">{template.icon ?? <IconPage size={16} />}</span>
        <span className="tpl-row__title">{name}</span>
        {isDefault && <span className="tpl-row__tag">Default</span>}
      </MenuItem>
      <TemplateRowMenu
        name={name}
        onSetDefault={(scope) => void databaseActions.setDefaultTemplate(dbRef, template.id, scope)}
        template={{
          onEdit: () => {
            onClose();
            onEdit(template.id);
          },
          onDuplicate: () => void databaseActions.duplicateTemplate(dbRef.collectionId, template.id),
          onDelete: () => {
            onClose();
            onDelete(template);
          },
        }}
      />
    </div>
  );
}

/** "Templates for <database>": each template, Empty, and "+ New template". A sheet on a phone. */
export function TemplatesMenu(props: TemplatesMenuProps) {
  const { dbRef, anchor, onClose, onPick, onCreate } = props;
  const title = useDatabase((s) => s.collections[dbRef.collectionId]?.title);
  const list = useDatabase((s) => s.templates[dbRef.collectionId]);
  const viewDefault = useDatabase((s) => s.views[dbRef.viewId]?.config.defaultTemplateId);
  const effective = list === undefined ? undefined : resolveDefaultTemplate(viewDefault, list);
  return (
    <Popover anchor={anchor} onClose={onClose} width={280} align="end">
      <Menu className="tpl-menu">
        <div className="tpl-menu__head">Templates for {title === undefined || title === "" ? "Untitled" : title}</div>
        {list?.templates.map((template, index) => (
          <TemplateRow key={template.id} {...props} template={template} index={index} isDefault={template.id === effective} />
        ))}
        <div className="tpl-row">
          <MenuItem
            className="tpl-row__pick"
            onSelect={() => {
              onClose();
              onPick(null);
            }}
          >
            <span className="tpl-row__icon">
              <IconPage size={16} />
            </span>
            <span className="tpl-row__title">Empty</span>
            {list !== undefined && effective === undefined && <span className="tpl-row__tag">Default</span>}
          </MenuItem>
          <TemplateRowMenu name="Empty" onSetDefault={(scope) => void databaseActions.setDefaultTemplate(dbRef, null, scope)} />
        </div>
        <MenuSeparator />
        <MenuItem
          onSelect={() => {
            onClose();
            onCreate();
          }}
        >
          <IconPlus size={15} /> New template
        </MenuItem>
      </Menu>
    </Popover>
  );
}
