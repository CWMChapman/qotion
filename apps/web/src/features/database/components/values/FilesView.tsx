import type { FileItem } from "@tn/core/contracts";
import { filesOf } from "@tn/core/domain";
import { fileHref, imageSrc, itemKey } from "./files.ts";
import "./Files.css";

function Thumb({ item }: { item: FileItem }) {
  const src = imageSrc(item);
  if (src === null) return <span className="files-name">{item.name}</span>;
  return <img className="files-thumb" src={src} alt={item.name} title={item.name} loading="lazy" draggable={false} />;
}

/** A files value: image thumbnails and file names. `linked` makes each one open the file. */
export function FilesView({ value, linked }: { value: unknown; linked: boolean }) {
  const items = filesOf(value);
  if (items.length === 0) return null;
  return (
    <span className="files-value">
      {items.map((item, i) =>
        linked ? (
          <a key={`${itemKey(item)}-${i}`} className="files-item" href={fileHref(item)} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
            <Thumb item={item} />
          </a>
        ) : (
          <span key={`${itemKey(item)}-${i}`} className="files-item">
            <Thumb item={item} />
          </span>
        ),
      )}
    </span>
  );
}
