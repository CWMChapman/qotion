// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { act, render, screen } from "@testing-library/react";
import { DOC_FRAGMENT, UserId, WorkspaceId } from "@tn/core/contracts";
import { afterAll, describe, expect, it, vi } from "vitest";
import { applyAwarenessUpdate, Awareness, encodeAwarenessUpdate } from "y-protocols/awareness";
import * as Y from "yjs";
import { closeUserResources } from "../../common/offline/db.ts";
import { setupDom } from "../../test/dom.ts";
import { CollabEditor } from "./CollabEditor.tsx";

setupDom();

const providers: Array<{ document: Y.Doc; awareness: Awareness }> = [];

vi.mock("@hocuspocus/provider", () => {
  class FakeHocuspocusProvider {
    synced = false;
    unsyncedChanges = 0;
    readonly document: Y.Doc;
    readonly awareness: Awareness;

    constructor({ document }: { document: Y.Doc }) {
      this.document = document;
      this.awareness = new Awareness(document);
      providers.push(this);
    }

    on(): void {}
    off(): void {}
    forceSync(): void {}
    destroy(): void {
      this.awareness.destroy();
    }
  }
  return { HocuspocusProvider: FakeHocuspocusProvider };
});

const userId = UserId.parse("01950000-0000-7000-8000-0000000000c1");

afterAll(async () => {
  await closeUserResources(userId);
});

describe("CollabEditor before the server state arrives", () => {
  it("writes nothing into the shared doc when another user's cursor shows up", async () => {
    render(
      <CollabEditor
        pageId="01950000-0000-7000-8000-0000000000e1"
        workspaceId={WorkspaceId.parse("01950000-0000-7000-8000-000000000003")}
        account={0}
        userId={userId}
        userName="Bea"
      />,
    );
    const { document: doc, awareness } = providers.at(-1)!;
    const peer = new Awareness(new Y.Doc());
    peer.setLocalStateField("user", { name: "Ada", color: "#000000" });

    await act(async () => {
      applyAwarenessUpdate(awareness, encodeAwarenessUpdate(peer, [peer.clientID]), "remote");
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    expect(screen.getByRole("status", { name: "Loading editor" })).toBeTruthy();
    expect(doc.getXmlFragment(DOC_FRAGMENT).length).toBe(0);
    peer.destroy();
  });
});
