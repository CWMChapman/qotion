import { useState, type ReactElement } from "react";
import { initialOf } from "../../../common/text/initial.ts";
import "./Account.css";

export interface AvatarProps {
  name: string;
  image: string | null;
  /** Sizing hook for the place that shows it. */
  className?: string;
}

/** Google profile picture, or the name's initial when there is none or it fails to load. */
export function Avatar({ name, image, className }: AvatarProps): ReactElement {
  const [failed, setFailed] = useState(false);
  const base = className === undefined ? "my-account__avatar" : `my-account__avatar ${className}`;
  if (image !== null && !failed) {
    return (
      <img
        className={base}
        src={image}
        alt=""
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <span className={`${base} my-account__avatar--initial`} aria-hidden="true">
      {initialOf(name, "?")}
    </span>
  );
}
