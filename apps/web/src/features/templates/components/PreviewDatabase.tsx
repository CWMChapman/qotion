import type { ReactElement } from "react";
import type { PageTemplateBlock, PageTemplateChip, PageTemplateLayout } from "@tn/core/contracts";
import { addDays, addMonths, monthName, weekdayOf } from "@tn/core/domain";
import { CheckMark } from "../../../common/ui/index.ts";
import "./PreviewDatabase.css";

type DatabaseBlock = Extract<PageTemplateBlock, { kind: "database" }>;
type LayoutOf<T extends PageTemplateLayout["type"]> = Extract<PageTemplateLayout, { type: T }>;
type Card = LayoutOf<"list">["rows"][number];

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** Enough of a table to show what it holds; the page itself has all rows. */
const MAX_ROWS = 6;
const MAX_CARDS = 4;

function Chip({ chip }: { chip: PageTemplateChip }): ReactElement {
  if (chip.checked !== undefined) {
    return (
      <span className={chip.checked ? "template-chip__box template-chip__box--on" : "template-chip__box"}>
        {chip.checked && <CheckMark />}
        <span className="template-chip__name">{chip.checked ? "Yes" : "No"}</span>
      </span>
    );
  }
  return <span className={chip.color === undefined ? "template-chip" : `template-chip template-chip--${chip.color}`}>{chip.text}</span>;
}

function More({ hidden }: { hidden: number }): ReactElement | null {
  return hidden > 0 ? <p className="template-db__more">{hidden} more</p> : null;
}

function TableLayout({ layout }: { layout: LayoutOf<"table"> }): ReactElement {
  const hasFooter = layout.footer.some((text) => text !== "");
  return (
    <>
      <div className="template-db__scroll">
        <table className="template-table">
          <thead>
            <tr>{layout.columns.map((name, i) => <th key={i} scope="col">{name}</th>)}</tr>
          </thead>
          <tbody>
            {layout.rows.slice(0, MAX_ROWS).map((cells, r) => (
              <tr key={r}>
                {cells.map((chip, c) => <td key={c}><Chip chip={chip} /></td>)}
              </tr>
            ))}
          </tbody>
          {hasFooter && (
            <tfoot>
              <tr>{layout.footer.map((text, i) => <td key={i}>{text}</td>)}</tr>
            </tfoot>
          )}
        </table>
      </div>
      <More hidden={layout.rows.length - MAX_ROWS} />
    </>
  );
}

function CardTitle({ card }: { card: Card }): ReactElement {
  return <span className="template-card__title">{card.icon !== null && <span aria-hidden="true">{card.icon} </span>}{card.title}</span>;
}

function BoardLayout({ layout }: { layout: LayoutOf<"board"> }): ReactElement {
  return (
    <div className="template-db__scroll template-board">
      {layout.columns.map((column, i) => (
        <div key={i} className="template-board__column">
          <p className="template-board__head">
            <span className={`template-chip template-chip--${column.color}`}>{column.name}</span>
            <span className="template-board__count">{column.count}</span>
          </p>
          {column.cards.slice(0, MAX_CARDS).map((card, c) => (
            <div key={c} className="template-card">
              <CardTitle card={card} />
              {card.chips.map((chip, n) => <Chip key={n} chip={chip} />)}
            </div>
          ))}
          <More hidden={column.cards.length - MAX_CARDS} />
        </div>
      ))}
    </div>
  );
}

function ListLayout({ layout }: { layout: LayoutOf<"list"> }): ReactElement {
  return (
    <>
      <ul className="template-list">
        {layout.rows.slice(0, MAX_ROWS).map((card, i) => (
          <li key={i} className="template-list__row">
            <CardTitle card={card} />
            <span className="template-list__chips">{card.chips.map((chip, n) => <Chip key={n} chip={chip} />)}</span>
          </li>
        ))}
      </ul>
      <More hidden={layout.rows.length - MAX_ROWS} />
    </>
  );
}

function CalendarLayout({ layout }: { layout: LayoutOf<"calendar"> }): ReactElement {
  const first = `${layout.today.slice(0, 7)}-01`;
  const start = addDays(first, -weekdayOf(first));
  const length = Math.ceil((weekdayOf(first) + Number(addDays(addMonths(first, 1), -1).slice(8))) / 7) * 7;
  const days = Array.from({ length }, (_, i) => addDays(start, i));
  return (
    <>
      <p className="template-calendar__month">{monthName(Number(first.slice(5, 7)) - 1)} {first.slice(0, 4)}</p>
      <div className="template-calendar">
        {WEEKDAYS.map((name) => <span key={name} className="template-calendar__weekday">{name}</span>)}
        {days.map((day) => (
          <div key={day} className={day.startsWith(first.slice(0, 7)) ? "template-calendar__day" : "template-calendar__day template-calendar__day--other"}>
            <span className={day === layout.today ? "template-calendar__number template-calendar__number--today" : "template-calendar__number"}>
              {Number(day.slice(8))}
            </span>
            {layout.events.filter((event) => event.date === day).map((event, i) => (
              <span key={i} className="template-calendar__event">{event.title}</span>
            ))}
          </div>
        ))}
      </div>
    </>
  );
}

function Layout({ layout }: { layout: PageTemplateLayout }): ReactElement {
  switch (layout.type) {
    case "table":
      return <TableLayout layout={layout} />;
    case "board":
      return <BoardLayout layout={layout} />;
    case "list":
      return <ListLayout layout={layout} />;
    case "calendar":
      return <CalendarLayout layout={layout} />;
    case "unknown":
      return <p className="template-db__more">Update the app to preview this view</p>;
  }
}

/** A template's database as its first view shows it. */
export function PreviewDatabase({ block }: { block: DatabaseBlock }): ReactElement {
  return (
    <div className="template-db" role="group" aria-label={block.title}>
      <p className="template-db__title">{block.icon !== null && <span aria-hidden="true">{block.icon} </span>}{block.title}</p>
      <p className="template-db__views">
        {block.views.map((name, i) => (
          <span key={i} className={i === 0 ? "template-db__view template-db__view--shown" : "template-db__view"}>{name}</span>
        ))}
      </p>
      <Layout layout={block.layout} />
    </div>
  );
}
