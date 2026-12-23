# 0011: MCP page writes download https images server-side, behind SSRF guards

- **Status:** Accepted
- **Date:** 2026-12-11
- **Deciders:** project owner
- **Supersedes:** none
- **Affects contracts:** MCP (`create_pages` / `update_page`: optional `warnings` output field; descriptions)

## Context

An MCP client copying pages from Notion (Claude Desktop) only has each image's URL: Notion serves files as signed,
expiring https URLs (S3). The client cannot upload a local file. Until now `sanitizeAgentMarkdown` turned every
non-own image into a link, and the Notion-Markdown converter turned `<image source>` into a link or "(image not
imported)", so imported pages lost their images and the links died when the signatures expired.

Downloading a URL that a user supplies is server-side request forgery (SSRF) surface: a URL could point at the
server's loopback, the cloud metadata endpoint, the LAN or the tailnet, directly or after a redirect.

## Decision

- When `create_pages` or `update_page` content holds an image with an https URL (`![alt](url)`, Notion's
  `<image source="url">`, or `<img src="url">`, outside fenced code), the server downloads it and stores it through
  the files module (`createRemoteImageStore` → `files.ingest`), the same write path the Notion importer uses: file row,
  page ref, thumbnail job and activity in one `withWrite`, its own `clientMutationId`. The image then points at
  `/api/v1/files/<id>` and becomes a real image block.
- Guards, all mandatory:
  - Network (the `Fetch` port's `safe` implementation, shared with the importer): https on port 443 only; DNS resolved
    and the connection pinned to the checked address; refused if any resolved address is private, loopback,
    link-local, CGNAT/tailnet (100.64.0.0/10), multicast, reserved, documentation or an IPv4-in-IPv6 form of those.
    Redirects are followed only when the request asks (`maxRedirects`, 3 here), GET only, each hop validated and
    re-resolved like the first, headers dropped across origins, one deadline for all hops (15 s).
  - Size: the upload limit (`FILES_MAX_BYTES`), enforced while streaming.
  - Type: the declared `content-type` must be a non-SVG `image/*` or a generic binary type, and the magic bytes must
    sniff as an image; the file is stored under the sniffed type. SVG is refused.
  - Access: `page.update` on the page is checked before anything is fetched, and again by the ingest. There is no
    per-workspace storage quota yet; the per-file size limit is the same as for uploads.
- At most 20 distinct image URLs per tool call (shared by every page of a `create_pages` batch), at most 4
  downloads at a time.
- A failed download never fails the write: that image keeps the old behaviour (a link) and the tool result lists it
  in an optional `warnings` array. Only "no access to the page" (FORBIDDEN / NOT_FOUND) aborts, as the write would
  fail anyway.
- Fetching sits behind the `Fetch` port, so tests inject a fake (`createMcpTestEnv({ fetch })`).

## Consequences

- Imported pages keep their images, and the copies do not expire.
- A write that names images is slower (bounded by 20 × 15 s / 4 in the worst case) and uses storage like an upload.
- `warnings` is additive and only present when non-empty; old clients ignore it.
- REST and the editor are unchanged; the importer keeps its Notion-host allowlist and can now opt into redirects.
- Enforced by tests: `infra/fetch/safe.test.ts` (redirect hops), `modules/files/remote-image.test.ts` (private
  addresses, non-images, permission before fetch), `mcp/agent-images.test.ts` and `mcp/tools/images.test.ts`.

## Alternatives considered

- Keep images as links: they break when Notion's signatures expire (about an hour).
- Hotlink the external URL in an image block: leaks viewers' IPs to arbitrary hosts and still expires.
- Let the client upload bytes (a new `upload_file` tool): MCP clients like Claude Desktop cannot read the image
  bytes, only the URL.
- Allowlist Notion's hosts only (as the importer does): too narrow for other sources; the address-based guards are
  what makes fetching safe, not the host name.
