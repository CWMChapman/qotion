import { useState } from "react";
import type { ReactElement } from "react";
import type { PageCover } from "@tn/core/contracts";
import { galleryBackground } from "./coverGallery.ts";
import "./CoverImage.css";

export interface CoverImageProps {
  cover: PageCover;
  /** Overrides the stored focus, for a drag that is not saved yet. */
  positionY?: number | undefined;
}

/** A page cover filling its parent box: a gallery colour or gradient, or an image cropped around `positionY`. */
export function CoverImage({ cover, positionY }: CoverImageProps): ReactElement {
  const [failed, setFailed] = useState<string | null>(null);
  if (cover.kind === "gallery") {
    return <div className="cover-image" data-cover={cover.id} style={{ background: galleryBackground(cover.id) }} />;
  }
  const src = cover.kind === "file" ? `/api/v1/files/${cover.fileId}` : cover.url;
  // A missing file or dead link: the neutral gray, not the browser's broken-image icon.
  if (failed === src) return <div className="cover-image cover-image--missing" style={{ background: galleryBackground("") }} />;
  return (
    <img
      className="cover-image"
      src={src}
      onError={() => setFailed(src)}
      alt=""
      draggable={false}
      referrerPolicy="no-referrer"
      style={{ objectPosition: `center ${positionY ?? cover.positionY ?? 50}%` }}
    />
  );
}
