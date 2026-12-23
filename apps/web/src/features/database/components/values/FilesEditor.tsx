import { useEffect, useRef, useState, type FormEvent } from "react";
import { FILE_NAME_MAX, FileItem, MAX_FILES_PER_VALUE, type FilesValue } from "@tn/core/contracts";
import { filesOf } from "@tn/core/domain";
import { Popover, toastStore, type useAnchor } from "../../../../common/ui/index.ts";
import { UploadOfflineError } from "../../../../common/files/upload.ts";
import { FilesView } from "./FilesView.tsx";
import { itemKey } from "./files.ts";

interface Props {
  value: unknown;
  anchor: ReturnType<typeof useAnchor>["anchor"];
  onChange: (next: FilesValue) => void;
  onClose: () => void;
  /** Absent where the value has no page to hold uploads: only links can be added. */
  onUpload?: (file: File) => Promise<FileItem>;
}

/** The list of a files value, with upload, link and remove. */
export function FilesEditor({ value, anchor, onChange, onClose, onUpload }: Props) {
  const items = filesOf(value);
  // An upload finishes later: it appends to the list as it is then, not as it was when the file was picked.
  const latest = useRef(items);
  useEffect(() => {
    latest.current = filesOf(value);
  }, [value]);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState("");
  const [invalid, setInvalid] = useState(false);
  const full = items.length >= MAX_FILES_PER_VALUE;

  const save = (next: FilesValue) => {
    latest.current = next;
    onChange(next);
  };
  const append = (item: FileItem) => save([...latest.current, item].slice(0, MAX_FILES_PER_VALUE));
  const upload = async (files: readonly File[]) => {
    if (onUpload === undefined) return;
    const room = Math.max(0, MAX_FILES_PER_VALUE - latest.current.length);
    if (files.length > room) {
      toastStore.show({ message: `A property holds ${MAX_FILES_PER_VALUE} files: ${files.length - room} not uploaded` });
    }
    setBusy(true);
    for (const file of files.slice(0, room)) {
      try {
        append(await onUpload(file));
      } catch (error) {
        if (!(error instanceof UploadOfflineError)) toastStore.show({ message: `Couldn't upload ${file.name}` });
      }
    }
    setBusy(false);
  };
  const addLink = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = url.trim();
    const link = FileItem.safeParse({ kind: "link", url: trimmed, name: (trimmed.split("/").filter(Boolean).at(-1) ?? trimmed).slice(0, FILE_NAME_MAX) });
    setInvalid(!link.success);
    if (!link.success) return;
    append(link.data);
    setUrl("");
  };

  return (
    <Popover anchor={anchor} onClose={onClose} width={300} className="files-editor">
      <div className="menu-scroll">
        {items.map((item, i) => (
          <div key={`${itemKey(item)}-${i}`} className="files-row">
            <FilesView value={[item]} linked />
            {item.kind === "file" && <span className="files-row-name">{item.name}</span>}
            <button type="button" className="files-remove" aria-label={`Remove ${item.name}`} onClick={() => save(items.filter((_, at) => at !== i))}>
              ×
            </button>
          </div>
        ))}
      </div>
      {onUpload !== undefined && (
        <>
          <button type="button" className="menu-item" disabled={busy || full} onClick={() => input.current?.click()}>
            {busy ? "Uploading…" : "Upload a file"}
          </button>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            data-testid="files-input"
            onChange={(e) => {
              const files = [...(e.target.files ?? [])];
              e.target.value = "";
              void upload(files);
            }}
          />
        </>
      )}
      <form className="files-link" onSubmit={addLink}>
        <input aria-label="Link" placeholder="Paste a link…" value={url} maxLength={2048} onChange={(e) => setUrl(e.target.value)} />
        <button type="submit" disabled={full || url.trim() === ""}>
          Add link
        </button>
      </form>
      {invalid && <p className="files-error" role="alert">Enter a web address starting with http:// or https://</p>}
    </Popover>
  );
}
