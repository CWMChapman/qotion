# 0014: MCP attachments use the guarded downloader

- **Status:** Accepted
- **Date:** 2026-12-11
- **Deciders:** maintainers
- **Supersedes:** none (amends 0011)
- **Affects contracts:** doc schema (file blocks), MCP

## Context

0011 downloaded https images named by an agent into the page's own files, so Notion's signed links would not expire
under an imported page. Attachments (`<file|pdf|video|audio source="https://…">name</file>`) were still turned into
plain links, and image captions were lost on the way through Markdown.

## Decision

- **Only file tags are downloaded.** `<file|pdf|video|audio source="https://...">` tags outside code are fetched;
  a plain Markdown link is never fetched.
- **One shared downloader.** Images and attachments share one `Fetch` (SSRF-guarded: https, port 443, no
  private/loopback/link-local/CGNAT, re-checked per redirect) and one server-wide 4-slot limiter; the
  `filesMaxBytes` cap applies to both (15 s for images, 60 s for attachments).
- **HTML is refused.** A declared or sniffed `text/html` / `application/xhtml+xml` is `FILE_TYPE_MISMATCH`; the
  stored type is the sniffed type, else `application/octet-stream` (served as an attachment by
  `files/disposition.ts`). The name is the tag text, else the URL's last segment, else `file`.
- **Files are real blocks.** A stored non-image file becomes a `file` block: `notion-inline.ts` emits a private-use
  file token for an own `/api/v1/files/<id>` tag, `notion-tokens.ts` turns the paragraph holding only that token
  into `{ type: "file", props: { url, name } }`. The MCP export writes file blocks back as
  `<file source="…">name</file>` through a placeholder pass, so the tag is never escaped and round-trips.
- **Captions stay.** An image's Markdown alt / tag text is its caption only when written in the source; an empty
  alt gives an empty caption. A derived file name is never copied into the caption.
- **Budget.** Attachments share the 20-per-call download budget with images; a failed download keeps a link and
  becomes a warning, never a failed write (except no access to the page, which fails the write anyway).

## Consequences

- Additive: the `file` block already existed in the doc schema; no schema version bump.
- Larger downloads hold memory (50 MB × 4); the shared limiter bounds it.
- Notion exports of `file` blocks that round-trip as links are covered by the media round-trip test.
- Enforced by `files/remote-file` (pdf stored, html rejected, size limit, private host blocked) and
  `content/docs/markdown/media` (caption round-trip, file tag → block → export → import).

## Alternatives considered

- Downloading every Markdown link: unbounded fetches from untrusted pages, and a link is not a file. Rejected.
- A separate limiter for attachments: doubles the memory bound. Rejected.
- Storing attachments as image blocks with a name prop: wrong block type for the editor and the export. Rejected.
