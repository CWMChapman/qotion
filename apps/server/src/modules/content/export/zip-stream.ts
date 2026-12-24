// A ZIP written one entry at a time, so an export never holds the whole archive in memory. No zip64: the planner keeps
// an archive under its limits (`ZIP_MAX_ENTRIES`, `ZIP_MAX_BYTES`).
import { promisify } from "node:util";
import { crc32, deflateRaw } from "node:zlib";

export type ZipEntry = {
  /** Path inside the archive, with forward slashes. */
  name: string;
  data: Buffer;
  /** Already compressed (an image, a PDF): stored as it is. */
  store?: boolean;
};

export const ZIP_MAX_ENTRIES = 65_000;
export const ZIP_MAX_BYTES = 4_000_000_000;

const deflate = promisify<Buffer, Buffer>(deflateRaw);
const UTF8_NAMES = 0x0800;

type Written = { name: Buffer; crc: number; size: number; packed: number; method: 0 | 8; offset: number };

/** The fields both headers share, from "version needed" to "extra length". */
function commonFields(e: Written, stamp: { date: number; time: number }): Buffer {
  const h = Buffer.alloc(26);
  h.writeUInt16LE(20, 0);
  h.writeUInt16LE(UTF8_NAMES, 2);
  h.writeUInt16LE(e.method, 4);
  h.writeUInt16LE(stamp.time, 6);
  h.writeUInt16LE(stamp.date, 8);
  h.writeUInt32LE(e.crc, 10);
  h.writeUInt32LE(e.packed, 14);
  h.writeUInt32LE(e.size, 18);
  h.writeUInt16LE(e.name.length, 22);
  return h;
}

function signed(signature: number, ...parts: Buffer[]): Buffer {
  const s = Buffer.alloc(4);
  s.writeUInt32LE(signature, 0);
  return Buffer.concat([s, ...parts]);
}

function centralHeader(e: Written, stamp: { date: number; time: number }): Buffer {
  const madeBy = Buffer.from([20, 0]);
  const tail = Buffer.alloc(14); // comment length, disk, attributes: all zero
  tail.writeUInt32LE(e.offset, 10);
  return signed(0x02014b50, madeBy, commonFields(e, stamp), tail, e.name);
}

function endRecord(count: number, size: number, offset: number): Buffer {
  const h = Buffer.alloc(18);
  h.writeUInt16LE(count, 4);
  h.writeUInt16LE(count, 6);
  h.writeUInt32LE(size, 8);
  h.writeUInt32LE(offset, 12);
  return signed(0x06054b50, h);
}

/** MS-DOS date and time (UTC); the format starts in 1980. */
function dosStamp(at: Date): { date: number; time: number } {
  const year = Math.max(0, at.getUTCFullYear() - 1980);
  return {
    date: (year << 9) | ((at.getUTCMonth() + 1) << 5) | at.getUTCDate(),
    time: (at.getUTCHours() << 11) | (at.getUTCMinutes() << 5) | (at.getUTCSeconds() >> 1),
  };
}

export async function* zipStream(entries: AsyncIterable<ZipEntry>, at: Date): AsyncGenerator<Buffer> {
  const stamp = dosStamp(at);
  const written: Written[] = [];
  let offset = 0;
  for await (const { name, data, store } of entries) {
    const body = store === true ? data : await deflate(data);
    const entry: Written = {
      name: Buffer.from(name, "utf8"),
      crc: crc32(data),
      size: data.length,
      packed: body.length,
      method: store === true ? 0 : 8,
      offset,
    };
    const header = signed(0x04034b50, commonFields(entry, stamp), entry.name);
    written.push(entry);
    offset += header.length + body.length;
    yield header;
    yield body;
  }
  const directory = Buffer.concat(written.map((entry) => centralHeader(entry, stamp)));
  yield directory;
  yield endRecord(written.length, directory.length, offset);
}
