import { Fragment } from "react";
import type { CommentSpan, UserId } from "@tn/core/contracts";
import { isAllowedHref } from "@tn/core/contracts";

// Text only: mentions are `@Name` chips, links go out only when the shared href rule allows them.

interface CommentBodyViewProps {
  spans: readonly CommentSpan[];
  nameOf: (userId: UserId) => string;
  /** The reader: a mention of them shows their real name, though `nameOf` answers "You". */
  self?: { id: UserId; name: string };
}

function marksClass(span: Extract<CommentSpan, { type: "text" }>): string {
  const marks = [span.bold ? "bold" : null, span.italic ? "italic" : null, span.code ? "code" : null, span.strike ? "strike" : null];
  return marks.filter((mark) => mark !== null).map((mark) => `comments-body__${mark}`).join(" ");
}

const URL_PATTERN = /(https?:\/\/[^\s<>"]+)/;
const TRAILING = /[.,;:!?)\]}']+$/;

/** Bare http(s) URLs in the text become links; sentence punctuation after one stays outside it. */
function linkify(text: string) {
  return text.split(URL_PATTERN).map((part, index) => {
    // split() puts the captured URLs at the odd positions.
    const href = part.replace(TRAILING, "");
    if (index % 2 === 0 || !isAllowedHref(href)) return part;
    return (
      <Fragment key={index}>
        <a href={href} rel="noopener noreferrer" target="_blank">
          {href}
        </a>
        {part.slice(href.length)}
      </Fragment>
    );
  });
}

function TextSpan({ span }: { span: Extract<CommentSpan, { type: "text" }> }) {
  const className = marksClass(span);
  if (span.href !== undefined && isAllowedHref(span.href)) {
    return (
      <a className={className} href={span.href} rel="noopener noreferrer" target="_blank">
        {span.text}
      </a>
    );
  }
  return <span className={className}>{linkify(span.text)}</span>;
}

export function CommentBodyView({ spans, nameOf, self }: CommentBodyViewProps) {
  return (
    <p className="comments-body">
      {spans.map((span, index) =>
        span.type === "text" ? (
          <TextSpan key={index} span={span} />
        ) : (
          <span
            key={index}
            className={span.userId === self?.id ? "comments-body__mention comment-mention--self" : "comments-body__mention"}
          >
            @{span.userId === self?.id ? self.name : nameOf(span.userId)}
          </span>
        ),
      )}
    </p>
  );
}
