import { useEffect, useRef, useState, type FormEvent, type ReactElement } from "react";
import { PageCover as PageCoverSchema, type PageCover, type PageId } from "@tn/core/contracts";
import { COVER_GALLERY, Popover, toastStore } from "../../../common/ui/index.ts";
import { useAccount } from "../../account/index.ts";
import { useOfflineStore } from "../../offline/index.ts";
import { pageActions } from "../store.ts";
import "./CoverPicker.css";

const TABS = ["Gallery", "Upload", "Link"] as const;
type Tab = (typeof TABS)[number];

export interface CoverPickerProps {
  pageId: PageId;
  anchor: HTMLElement | null;
  cover: PageCover;
  /** A new cover, or null for Remove. */
  onSelect: (cover: PageCover | null) => void;
  onClose: () => void;
}

/** False once the picker is gone, so a late upload or image load changes nothing. */
function useAlive(): () => boolean {
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  return () => alive.current;
}

function Gallery({ cover, onSelect }: Pick<CoverPickerProps, "cover" | "onSelect">): ReactElement {
  return (
    <div className="cover-picker__grid">
      {COVER_GALLERY.map((item) => {
        const current = cover.kind === "gallery" && cover.id === item.id;
        return (
          <button
            key={item.id}
            type="button"
            className="cover-picker__swatch"
            style={{ background: item.background }}
            aria-label={item.name}
            aria-pressed={current}
            onClick={() => onSelect({ v: 1, kind: "gallery", id: item.id })}
          />
        );
      })}
    </div>
  );
}

function Upload({ pageId, onSelect }: Pick<CoverPickerProps, "pageId" | "onSelect">): ReactElement {
  const { accountIndex, userId, workspace } = useAccount();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const alive = useAlive();

  const send = async (file: File): Promise<void> => {
    if (!file.type.startsWith("image/")) {
      toastStore.show({ message: "Choose an image file" });
      return;
    }
    setBusy(true);
    const ctx = { account: accountIndex, userId, workspaceId: workspace.id };
    const cover = await pageActions.uploadCover({ ctx, pageId, file });
    if (!alive()) return;
    setBusy(false);
    if (cover !== null) onSelect(cover);
  };

  return (
    <div className="cover-picker__pane">
      <button type="button" className="cover-picker__button" disabled={busy} onClick={() => input.current?.click()}>
        {busy ? "Uploading…" : "Upload file"}
      </button>
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        aria-label="Cover image file"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file !== undefined) void send(file);
        }}
      />
      <p className="cover-picker__hint">Images wider than 1500 pixels work best.</p>
    </div>
  );
}

function LinkForm({ onSelect }: Pick<CoverPickerProps, "onSelect">): ReactElement {
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const alive = useAlive();

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const parsed = PageCoverSchema.safeParse({ v: 1, kind: "link", url: url.trim() });
    if (!parsed.success || parsed.data.kind !== "link") {
      setError("Enter an https:// image link");
      return;
    }
    const cover = parsed.data;
    setError(null);
    setBusy(true);
    // The old cover stays until the new image is known to load.
    const probe = new Image();
    probe.referrerPolicy = "no-referrer";
    probe.onload = () => {
      if (alive()) onSelect(cover);
    };
    probe.onerror = () => {
      if (!alive()) return;
      setBusy(false);
      setError("Couldn't load image");
    };
    probe.src = cover.url;
  };

  return (
    <form className="cover-picker__pane" onSubmit={submit} noValidate>
      <input
        type="url"
        className="cover-picker__url"
        value={url}
        placeholder="Paste an image link…"
        aria-label="Image link"
        onChange={(event) => setUrl(event.target.value)}
      />
      <button type="submit" className="cover-picker__button" disabled={busy || url.trim() === ""}>
        Submit
      </button>
      {error !== null && (
        <p className="cover-picker__error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

/** "Change cover": Gallery, Upload and Link tabs, and Remove. A bottom sheet on phones. */
export function CoverPicker({ pageId, anchor, cover, onSelect, onClose }: CoverPickerProps): ReactElement {
  const [tab, setTab] = useState<Tab>("Gallery");
  const offline = useOfflineStore((state) => !state.online || !state.reachable);
  const pick = (next: PageCover | null): void => {
    onSelect(next);
    onClose();
  };
  const shown: Tab = offline ? "Gallery" : tab;

  return (
    <Popover anchor={anchor} onClose={onClose} width={420} align="end" className="cover-picker">
      <div className="cover-picker__bar">
        <div className="cover-picker__tabs" role="tablist" aria-label="Cover source">
          {TABS.map((name) => {
            const disabled = offline && name !== "Gallery";
            return (
              <button
                key={name}
                type="button"
                role="tab"
                className="cover-picker__tab"
                aria-selected={shown === name}
                disabled={disabled}
                title={disabled ? "Needs a connection" : undefined}
                onClick={() => setTab(name)}
              >
                {name}
              </button>
            );
          })}
        </div>
        <button type="button" className="cover-picker__tab" onClick={() => pick(null)}>
          Remove
        </button>
      </div>
      {offline && <p className="cover-picker__hint cover-picker__hint--offline">Upload and Link: Needs a connection</p>}
      {shown === "Gallery" && <Gallery cover={cover} onSelect={pick} />}
      {shown === "Upload" && <Upload pageId={pageId} onSelect={pick} />}
      {shown === "Link" && <LinkForm onSelect={pick} />}
    </Popover>
  );
}
