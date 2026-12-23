// Built-in page covers: CSS colours and gradients only (no bundled photos). Ids are stored, so never rename one.
import type { PageCover } from "@tn/core/contracts";

export interface GalleryCover {
  id: string;
  name: string;
  background: string;
}

export const COVER_GALLERY: readonly GalleryCover[] = [
  { id: "red", name: "Red", background: "#e16259" },
  { id: "yellow", name: "Yellow", background: "#e9b949" },
  { id: "blue", name: "Blue", background: "#4a90c2" },
  { id: "green", name: "Green", background: "#5b9a78" },
  { id: "beige", name: "Beige", background: "#e3d5c3" },
  { id: "sunset", name: "Sunset", background: "linear-gradient(120deg, #f6a35b, #d9577e)" },
  { id: "ocean", name: "Ocean", background: "linear-gradient(120deg, #2b5876, #4e97c9)" },
  { id: "meadow", name: "Meadow", background: "linear-gradient(120deg, #a8c66c, #3f8f6b)" },
  { id: "dusk", name: "Dusk", background: "linear-gradient(120deg, #41366b, #a36fa8)" },
  { id: "peach", name: "Peach", background: "linear-gradient(120deg, #ffd3a5, #fd8e8e)" },
  { id: "mist", name: "Mist", background: "linear-gradient(120deg, #cfd9df, #8fa4b3)" },
  { id: "night", name: "Night", background: "linear-gradient(120deg, #141e30, #35577d)" },
];

const UNKNOWN_BACKGROUND = "#9b9a97";

export function galleryBackground(id: string): string {
  return COVER_GALLERY.find((cover) => cover.id === id)?.background ?? UNKNOWN_BACKGROUND;
}

/** The cover "Add cover" starts with. `rng` returns [0, 1). */
export function pickRandomCover(rng: () => number = Math.random): PageCover {
  const picked = COVER_GALLERY[Math.floor(rng() * COVER_GALLERY.length)] ?? COVER_GALLERY[0];
  return { v: 1, kind: "gallery", id: picked?.id ?? "red" };
}
