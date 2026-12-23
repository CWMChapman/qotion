import { customType } from "drizzle-orm/pg-core";

/** `text COLLATE "C"`: byte-order comparison, so fractional-index position keys sort the same everywhere. */
export const textC = customType<{ data: string }>({
  dataType: () => 'text COLLATE "C"',
});

/** Postgres `tsvector`; only ever a generated column here, never written from the app. */
export const tsvector = customType<{ data: string }>({
  dataType: () => "tsvector",
});

/** Postgres `bytea` as a Node `Buffer`. */
export const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});
