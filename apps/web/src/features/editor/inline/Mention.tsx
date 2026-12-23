import { createReactInlineContentSpec } from "@blocknote/react";
import { createContext, useContext } from "react";
import type { ReactElement } from "react";
import { useMemberName } from "../../people/index.ts";

/** userId -> display name, when the page view supplies one; otherwise the workspace member list is used. */
export const MentionNamesContext = createContext<ReadonlyMap<string, string>>(new Map());

export function MentionText({ userId }: { userId: string }): ReactElement {
  const names = useContext(MentionNamesContext);
  const cached = useMemberName(userId);
  return <span className="mention">{`@${names.get(userId) ?? cached ?? "member"}`}</span>;
}

// Rendered as plain text: no link, no navigation, nothing taken from the document except the id.
export const Mention = createReactInlineContentSpec(
  { type: "mention", propSchema: { userId: { default: "" } }, content: "none" },
  { render: (props): ReactElement => <MentionText userId={props.inlineContent.props.userId} /> },
);
