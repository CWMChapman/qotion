import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createNamer, relativeLink, safeName, splitExtension } from "./paths.ts";
import { childIndex, planExport } from "./plan.ts";
import type { ExportPage } from "./repo.ts";
import { toCsv } from "./values.ts";
import { zipStream, type ZipEntry } from "./zip-stream.ts";

describe("names inside an archive", () => {
  it.each([
    ["../../etc/passwd", "etc passwd"],
    ["..", "Untitled"],
    ["", "Untitled"],
    ["C:\\temp", "C temp"],
    ["con", "con_"],
    ["a\u0000b\nc", "a b c"],
    ["Rødgrød 🍓", "Rødgrød 🍓"],
    [`${"x".repeat(200)}`, "x".repeat(80)],
  ])("makes %j safe", (title, expected) => {
    expect(safeName(title)).toBe(expected);
  });

  it("never hands out a name twice, even when a title looks like a numbered one", () => {
    const nameIn = createNamer();
    const names = ["Notes", "Notes 2", "notes", "Notes", "Notes 2"].map((title) => nameIn("a/", title));
    expect(new Set(names.map((name) => name.toLowerCase())).size).toBe(names.length);
    expect(nameIn("b/", "Notes")).toBe("b/Notes");
  });

  it("links between folders and splits real extensions only", () => {
    expect(relativeLink("A/B.md", "A/B/C d.md")).toBe("B/C%20d.md");
    expect(relativeLink("A/B/C.md", "files/x (1).png")).toBe("../../files/x%20%281%29.png");
    expect(relativeLink("A/A.md", "A/A.csv")).toBe("A.csv");
    expect(splitExtension("report.final.pdf")).toEqual({ base: "report.final", ext: ".pdf" });
    expect(splitExtension(".env")).toEqual({ base: ".env", ext: "" });
  });
});

describe("export plan", () => {
  it("follows a very deep tree and visits every page once", () => {
    const pages = Array.from({ length: 5_000 }, (_, i) => ({
      id: `p${i}`, title: "x", parentPageId: i === 0 ? null : `p${i - 1}`, collectionId: null, isDatabase: false,
    })) as unknown as ExportPage[];
    const plan = planExport([{ folder: "", pages: pages.slice(0, 1) }], childIndex(pages));
    expect(plan.nodes).toHaveLength(5_000);
  });
});

describe("csv", () => {
  it("quotes only what needs it", () => {
    expect(toCsv([["a", 'b"c', "d,e", " f", "g\nh"]])).toBe('\uFEFFa,"b""c","d,e"," f","g\nh"\r\n');
  });
});

describe("zip", () => {
  async function* entries(): AsyncGenerator<ZipEntry> {
    yield { name: "Mappe/Ærø.md", data: Buffer.from("hej ".repeat(1_000)) };
    yield { name: "files/raw.bin", data: Buffer.from([0, 1, 2, 255]), store: true };
    yield { name: "empty.md", data: Buffer.alloc(0) };
  }

  it("writes an archive that python's zipfile accepts", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "tn-zip-"));
    try {
      const file = path.join(dir, "a.zip");
      const parts: Buffer[] = [];
      for await (const part of zipStream(entries(), new Date("2026-12-24T11:00:00Z"))) parts.push(part);
      writeFileSync(file, Buffer.concat(parts));
      const script = "import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); print(z.testzip(), z.infolist()[0].date_time, len(z.read(z.namelist()[0])), *z.namelist(), sep='|')";
      const out = execFileSync("python3", ["-I", "-c", script, file], { encoding: "utf8", env: { PYTHONIOENCODING: "utf8" } });
      expect(out.trim()).toBe("None|(2026, 12, 24, 11, 0, 0)|4000|Mappe/Ærø.md|files/raw.bin|empty.md");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
