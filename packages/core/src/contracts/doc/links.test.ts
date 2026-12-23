import { describe, expect, it } from "vitest";
import { isAllowedHref, isAllowedMediaUrl } from "./links.ts";

const FILE_ID = "01950000-0000-7000-8000-000000000040";

describe("isAllowedHref", () => {
  it.each([
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    "jAvAsCrIpT:alert(1)",
    " javascript:alert(1)",
    "\tjavascript:alert(1)",
    "java\nscript:alert(1)",
    "data:text/html,<script>1</script>",
    "DATA:text/html,x",
    "vbscript:msgbox(1)",
    "//evil.example/x",
    "/relative/path",
    "ftp://example.com",
    "https://",
    "mailto:",
    "",
    " https://example.com",
    `/api/v1/files/${FILE_ID}`,
  ])("rejects %j", (value) => {
    expect(isAllowedHref(value)).toBe(false);
  });

  it.each(["https://example.com", "http://example.com/a?b=c#d", "HTTPS://EXAMPLE.COM", "mailto:ada@example.com"])(
    "accepts %j",
    (value) => {
      expect(isAllowedHref(value)).toBe(true);
    },
  );
});

describe("isAllowedMediaUrl", () => {
  it.each([
    "javascript:alert(1)",
    " javascript:alert(1)",
    "data:image/png;base64,AAAA",
    "vbscript:x",
    "//evil.example/a.png",
    "http://example.com/a.png",
    "mailto:ada@example.com",
    "/api/v1/files/not-a-uuid",
    `/api/v1/files/${FILE_ID}/thumb`,
    `/api/v1/files/${FILE_ID}?x=1`,
    `/api/v2/files/${FILE_ID}`,
    "",
  ])("rejects %j", (value) => {
    expect(isAllowedMediaUrl(value)).toBe(false);
  });

  it.each([`/api/v1/files/${FILE_ID}`, "https://example.com/a.png", "HTTPS://EXAMPLE.COM/a.png"])("accepts %j", (value) => {
    expect(isAllowedMediaUrl(value)).toBe(true);
  });
});
