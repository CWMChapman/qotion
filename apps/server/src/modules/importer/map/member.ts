import type { UserId } from "@tn/core/contracts";

/** A workspace member, as Notion people are matched against. */
export type Member = { id: UserId; name: string; email: string };
