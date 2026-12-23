import type pg from "pg";

/** The pg-notify bus keeps one connection checked out for LISTEN for as long as the server runs. */
const RESERVED = 1;

type Slots = { free: number; waiting: Array<() => void> };

const slotsByPool = new WeakMap<pg.Pool, Slots>();

function slotsOf(pool: pg.Pool): Slots {
  let slots = slotsByPool.get(pool);
  if (slots === undefined) {
    slots = { free: Math.max(1, Math.floor(((pool.options.max ?? 10) - RESERVED) / 2)), waiting: [] };
    slotsByPool.set(pool, slots);
  }
  return slots;
}

/**
 * Runs a `task` that needs a second pooled connection while it holds one (a transaction that saves a document
 * through Hocuspocus). At most half of the unreserved pool is held this way, so every holder can get its second connection;
 * the others wait here holding none. Needs a pool of 3 or more (env.ts enforces it). Never nest it. Everything else must read on its own transaction instead.
 */
export async function withNestedSlot<R>(pool: pg.Pool, task: () => Promise<R>): Promise<R> {
  const slots = slotsOf(pool);
  if (slots.free > 0) slots.free -= 1;
  else await new Promise<void>((resolve) => slots.waiting.push(resolve));
  try {
    return await task();
  } finally {
    const next = slots.waiting.shift();
    // A released slot goes straight to the next waiter, so a newcomer cannot take it first.
    if (next === undefined) slots.free += 1;
    else next();
  }
}
