import type { CollabAwarenessUser, UserId } from "@tn/core/contracts";

const HUE_SPREAD = 360;
const MAX_NAME = 200;

function hash(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) >>> 0;
  return h;
}

function channel(n: number): string {
  return Math.round(n * 255).toString(16).padStart(2, "0");
}

/** Stable `#rrggbb` per user (HSL at fixed saturation/lightness, so every colour is readable on white). */
export function colorForUser(userId: string): string {
  const hue = hash(userId) % HUE_SPREAD;
  const s = 0.55;
  const l = 0.42;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number): number => {
    const k = (n + hue / 30) % 12;
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return `#${channel(f(0))}${channel(f(8))}${channel(f(4))}`;
}

/** The local awareness user; the server overwrites `name` and checks `id`. */
export function awarenessUser(userId: UserId, name: string): CollabAwarenessUser {
  return { id: userId, name: name.slice(0, MAX_NAME), color: colorForUser(userId) };
}
