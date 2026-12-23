// Where a broken range anchor's quote moved to. Text only, so web and server agree.

export interface HealBlock {
  id: string;
  text: string;
}

export interface HealPoint {
  /** Index into `blocks`. */
  blockIdx: number;
  /** UTF-16 offset inside that block's text. */
  offset: number;
}

export type HealResult =
  | { from: HealPoint; to: HealPoint }
  | { refused: "none" | "ambiguous" | "short" };

export interface HealInput {
  /** Every block of the page in document order. */
  blocks: readonly HealBlock[];
  /** The candidate block ids, already widened (see `healNeighbourhood`). */
  neighbourhood: readonly string[];
  quote: string;
}

const PAGE_WIDE_MIN_CHARS = 12;

/** The seed blocks (anchor blocks and the blocks of its resolved positions) plus one before and one after each. */
export function healNeighbourhood(blocks: readonly HealBlock[], seeds: readonly string[]): string[] {
  const wanted = new Set(seeds);
  return blocks
    .filter((block, i) => [block, blocks[i - 1], blocks[i + 1]].some((near) => near && wanted.has(near.id)))
    .map((block) => block.id);
}

interface Match {
  from: HealPoint;
  to: HealPoint;
}

/** Indices of consecutive blocks, grouped; non-adjacent blocks are never joined. */
function runsOf(indices: readonly number[]): number[][] {
  const runs: number[][] = [];
  for (const index of indices) {
    const run = runs[runs.length - 1];
    if (run && run[run.length - 1] === index - 1) run.push(index);
    else runs.push([index]);
  }
  return runs;
}

interface Needle {
  quote: string;
  /** What stands between two blocks of a run. */
  join: "\n" | "";
}

/**
 * All occurrences of `quote` in each run, blocks joined by `join`. A start on a block boundary belongs to the next
 * block, an end to the previous one.
 */
function findMatches(blocks: readonly HealBlock[], indices: readonly number[], { quote, join }: Needle): Match[] {
  return runsOf(indices).flatMap((run) => {
    const joined = run.map((i) => blocks[i]?.text ?? "").join(join);
    const point = (position: number, side: "start" | "end"): HealPoint => {
      let offset = position;
      for (const blockIdx of run) {
        const length = blocks[blockIdx]?.text.length ?? 0;
        const inside = side === "end" || join !== "" ? offset <= length : offset < length;
        if (inside) return { blockIdx, offset };
        offset -= length + join.length;
      }
      throw new RangeError("position outside the joined text");
    };
    const matches: Match[] = [];
    for (let at = joined.indexOf(quote); at !== -1; at = joined.indexOf(quote, at + 1)) {
      matches.push({ from: point(at, "start"), to: point(at + quote.length, "end") });
    }
    return matches;
  });
}

/**
 * The exact quote, or else the quote with block boundaries ignored: a split puts a boundary inside it, a merge takes
 * one out.
 */
function findNear(blocks: readonly HealBlock[], indices: readonly number[], quote: string): Match[] {
  const exact = findMatches(blocks, indices, { quote, join: "\n" });
  if (exact.length > 0) return exact;
  const bare = quote.replaceAll("\n", "");
  return bare === "" ? [] : findMatches(blocks, indices, { quote: bare, join: "" });
}

function only(matches: readonly Match[]): HealResult | null {
  const [first, second] = matches;
  if (second) return { refused: "ambiguous" };
  return first ?? null;
}

/**
 * One match in the neighbourhood wins (a split or merged quote counts there). With none, a quote of 12+ trimmed characters may match once anywhere on the
 * page; a shorter one stays orphaned.
 */
export function findHealTarget({ blocks, neighbourhood, quote }: HealInput): HealResult {
  if (quote === "") return { refused: "none" };
  const wanted = new Set(neighbourhood);
  const all = blocks.map((_, i) => i);
  const near = only(
    findNear(
      blocks,
      all.filter((i) => wanted.has(blocks[i]?.id ?? "")),
      quote,
    ),
  );
  if (near) return near;
  if (quote.trim().length < PAGE_WIDE_MIN_CHARS) return { refused: "short" };
  return only(findMatches(blocks, all, { quote, join: "\n" })) ?? { refused: "none" };
}
