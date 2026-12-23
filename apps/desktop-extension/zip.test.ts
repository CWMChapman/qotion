import { readFileSync } from "node:fs";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { zip } from "./zip.ts";

/** Reads every file back through the central directory, as unzip does. */
function unzip(archive: Buffer): Map<string, Buffer> {
  const end = archive.length - 22;
  expect(archive.readUInt32LE(end)).toBe(0x06054b50);
  const files = new Map<string, Buffer>();
  let at = archive.readUInt32LE(end + 16);
  for (let i = 0; i < archive.readUInt16LE(end + 10); i++) {
    const packed = archive.readUInt32LE(at + 20);
    const nameLength = archive.readUInt16LE(at + 28);
    const local = archive.readUInt32LE(at + 42);
    const name = archive.toString("utf8", at + 46, at + 46 + nameLength);
    const start = local + 30 + archive.readUInt16LE(local + 26);
    files.set(name, inflateRawSync(archive.subarray(start, start + packed)));
    at += 46 + nameLength;
  }
  return files;
}

describe("desktop extension bundle", () => {
  it("zips files so they read back unchanged, byte-for-byte reproducibly", () => {
    const entries = [
      { name: "manifest.json", data: Buffer.from('{"a":1}') },
      { name: "server/index.mjs", data: Buffer.from("x".repeat(5000)) },
    ];
    const archive = zip(entries);
    const files = unzip(archive);
    expect([...files.keys()]).toEqual(["manifest.json", "server/index.mjs"]);
    expect(files.get("server/index.mjs")?.toString()).toBe("x".repeat(5000));
    expect(zip(entries).equals(archive)).toBe(true);
  });

  it("starts the bundled bridge with the pasted address and names the client Claude Desktop", () => {
    const manifest: unknown = JSON.parse(readFileSync(join(import.meta.dirname, "manifest.json"), "utf8"));
    expect(manifest).toMatchObject({
      server: {
        entry_point: "server/index.mjs",
        mcp_config: {
          command: "node",
          args: [
            "${__dirname}/server/index.mjs",
            "${user_config.server_url}",
            "--static-oauth-client-metadata",
            '{"client_name":"Claude Desktop"}',
          ],
        },
      },
      user_config: { server_url: { type: "string", required: true } },
    });
  });
});
