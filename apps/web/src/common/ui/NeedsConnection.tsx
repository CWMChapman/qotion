import { IconPage } from "./Icons.tsx";
import "./NeedsConnection.css";

/** Shown instead of a page or database that was never opened while online and so is not in the offline cache. */
export function NeedsConnection({ title = "This page needs a connection", hint = "Open it once while online to read it offline." }: { title?: string; hint?: string }) {
  return (
    <div className="needs-connection" role="status">
      <IconPage size={32} className="needs-connection__icon" />
      <p className="needs-connection__title">{title}</p>
      <p className="needs-connection__hint">{hint}</p>
    </div>
  );
}
