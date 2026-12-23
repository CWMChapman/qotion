import { mkdir, readFile } from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import sharp from "sharp";

interface IconSpec {
  readonly file: string;
  /** `icon-maskable.svg` is full-bleed: launchers crop those icons to their own shape. */
  readonly source: string;
  readonly size: number;
}

const ICON_SPECS: readonly IconSpec[] = [
  { file: "icon-192.png", source: "icon.svg", size: 192 },
  { file: "icon-512.png", source: "icon.svg", size: 512 },
  { file: "maskable-512.png", source: "icon-maskable.svg", size: 512 },
  { file: "apple-touch-icon.png", source: "icon-maskable.svg", size: 180 },
];

async function generateIcons(): Promise<void> {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const iconsDir = path.resolve(scriptDir, "../public/icons");
  await mkdir(iconsDir, { recursive: true });

  for (const spec of ICON_SPECS) {
    const svgBuffer = await readFile(path.join(iconsDir, spec.source));
    const outPath = path.join(iconsDir, spec.file);
    await sharp(svgBuffer)
      .resize(spec.size, spec.size)
      .png()
      .toFile(outPath);
  }
}

await generateIcons();
