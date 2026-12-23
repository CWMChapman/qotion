// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../../test/dom.ts";
import { CreateTokenDialog } from "./CreateTokenDialog.tsx";

setupDom();

afterEach(() => {
  vi.useRealTimers();
});

describe("create token dialog", () => {
  it("does not let the expiry be earlier than tomorrow on the local calendar", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 31, 12));
    render(<CreateTokenDialog onCreate={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByLabelText("Expires on (optional)").getAttribute("min")).toBe("2027-01-01");
  });

  it("does not let the expiry end more than one year from now", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(Date.UTC(2026, 11, 31, 12)));
    render(<CreateTokenDialog onCreate={vi.fn()} onClose={vi.fn()} />);
    // 2027-12-31T23:59:59Z would be past the server's limit of 2027-12-31T12:00Z.
    expect(screen.getByLabelText("Expires on (optional)").getAttribute("max")).toBe("2027-12-30");
  });
});
