// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MAX_FILES_PER_VALUE, type FileItem } from "@tn/core/contracts";
import { describe, expect, it, vi } from "vitest";
import { toastStore } from "../../../../common/ui/index.ts";
import { setupDom } from "../../../../test/dom.ts";
import { FilesEditor } from "./FilesEditor.tsx";

setupDom();

const link = (n: number): FileItem => ({ kind: "link", url: `https://example.com/${n}`, name: `${n}` });

describe("FilesEditor", () => {
  it("uploads only the files that still fit and says how many were left out", async () => {
    const onUpload = vi.fn(async () => link(100));
    const value = Array.from({ length: MAX_FILES_PER_VALUE - 2 }, (_, i) => link(i));
    render(<FilesEditor value={value} anchor={document.body} onChange={vi.fn()} onClose={vi.fn()} onUpload={onUpload} />);
    const picked = Array.from({ length: 5 }, (_, i) => new File(["x"], `${i}.txt`));
    fireEvent.change(screen.getByTestId("files-input"), { target: { files: picked } });
    await waitFor(() => expect(onUpload).toHaveBeenCalledTimes(2));
    expect(toastStore.getState().map((t) => t.message)).toContain(`A property holds ${MAX_FILES_PER_VALUE} files: 3 not uploaded`);
  });
});
