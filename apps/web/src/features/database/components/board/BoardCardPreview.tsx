import { useState } from "react";
import type { PageCover, PropertyId, RowId, RowPreview, ViewConfigParsed } from "@tn/core/contracts";
import { filesOf } from "@tn/core/domain";
import { CoverImage, galleryBackground } from "../../../../common/ui/index.ts";
import { useDatabase } from "../../useStore.ts";
import { imageSrc } from "../values/files.ts";
import "./BoardCardPreview.css";

/** True when the preview has something to draw. */
function hasPreview(preview: RowPreview | undefined): preview is RowPreview {
  if (preview === undefined) return false;
  return preview.kind === "image" ? preview.fileId !== undefined : preview.kind === "text" && (preview.lines?.length ?? 0) > 0;
}

/** A card's picture. A missing file or dead link draws the neutral gray of a missing cover. */
function PreviewImage({ src }: { src: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <div className="b-preview b-preview--image">
      {failed === src ? (
        <div className="cover-image cover-image--missing" style={{ background: galleryBackground("") }} />
      ) : (
        <img src={src} onError={() => setFailed(src)} alt="" loading="lazy" draggable={false} />
      )}
    </div>
  );
}

/** The first picture of the row's chosen files property (default: the first one the database has). */
function FilesPreview({ rowId, propertyId }: { rowId: RowId; propertyId: PropertyId | undefined }) {
  const src = useDatabase((s) => {
    const row = s.rows[rowId];
    if (row === undefined) return null;
    const files = (s.properties[row.collectionId] ?? []).filter((p) => p.def.type === "files");
    const def = files.find((p) => p.def.id === propertyId) ?? files[0];
    return def === undefined ? null : (filesOf(row.props[def.def.id]).map(imageSrc).find((found) => found !== null) ?? null);
  });
  return src === null ? null : <PreviewImage src={src} />;
}

function CoverPreview({ cover }: { cover: PageCover | null | undefined }) {
  if (cover === undefined || cover === null) return null;
  return (
    <div className="b-preview b-preview--cover">
      <CoverImage cover={cover} />
    </div>
  );
}

/** The top of a board card: a files property's picture, the page cover, or the first lines or first image of the page body. Read-only. */
export function BoardCardPreview({ rowId, config }: { rowId: RowId; config: ViewConfigParsed }) {
  const preview = useDatabase((s) => s.rows[rowId]?.preview);
  const cover = useDatabase((s) => s.rows[rowId]?.cover);
  if (config.cardPreview?.type === "property") return <FilesPreview rowId={rowId} propertyId={config.cardPreview.propertyId} />;
  if (config.cardPreview?.type === "page_cover") return <CoverPreview cover={cover} />;
  if (config.cardPreview?.type !== "page_content" || !hasPreview(preview)) return null;
  if (preview.kind === "image" && preview.fileId !== undefined) {
    return <PreviewImage src={`/api/v1/files/${preview.fileId}`} />;
  }
  return (
    <div className="b-preview">
      {(preview.lines ?? []).map((line, i) => (
        // Preview lines have no ids and are replaced together.
        <p key={i} className={`b-line b-line--${line.type}`}>
          {line.type === "todo" && <span className={`b-line-box${line.checked === true ? " is-checked" : ""}`} role="img" aria-label={line.checked === true ? "Done" : "To do"} />}
          {line.type === "bullet" && <span aria-hidden="true">•</span>}
          <span>{line.text}</span>
        </p>
      ))}
    </div>
  );
}
