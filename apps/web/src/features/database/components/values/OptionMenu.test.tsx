// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { OptionId, PropertyDef } from "@tn/core/contracts";
import { describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../../test/dom.ts";
import { OPT_A, OPT_B, TAG } from "./test-api.ts";
import { OptionMenu } from "./OptionMenu.tsx";

setupDom();

const def = PropertyDef.parse({ v: 1, id: TAG, name: "Tag", type: "select", config: { options: [{ id: OPT_A, name: "Idea", color: "blue" }] } });

function open(onCreate?: (name: string) => Promise<never>) {
  const onPick = vi.fn();
  render(<OptionMenu def={def} selected={OPT_A} anchor={document.body} onPick={onPick} onClose={vi.fn()} onCreateOption={onCreate} />);
  return { onPick, input: screen.getByRole("textbox") };
}

describe("OptionMenu keyboard", () => {
  it("Enter with nothing to pick keeps the value", () => {
    const { onPick, input } = open();
    fireEvent.change(input, { target: { value: "zzz" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onPick).not.toHaveBeenCalled();
  });

  it("an Enter that confirms an IME composition neither picks nor creates", () => {
    const onCreate = vi.fn(async (): Promise<never> => new Promise<never>(() => undefined));
    const { onPick, input } = open(onCreate);
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    fireEvent.change(input, { target: { value: "New" } });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(onPick).not.toHaveBeenCalled();
    expect(onCreate).not.toHaveBeenCalled();
  });
});

describe("OptionMenu multi-select", () => {
  it("keeps a pick made while a new option is being created", async () => {
    const multiDef = PropertyDef.parse({ v: 1, id: TAG, name: "Tags", type: "multi_select", config: { options: [{ id: OPT_A, name: "Idea", color: "blue" }] } });
    let created: (id: OptionId) => void = () => undefined;
    const onCreate = (): Promise<OptionId> => new Promise((resolve) => (created = resolve));
    const onChange = vi.fn();
    const menu = (selected: OptionId[]) => (
      <OptionMenu def={multiDef} multi={{ selected, onChange }} selected={null} anchor={document.body} onPick={vi.fn()} onClose={vi.fn()} onCreateOption={onCreate} />
    );
    const view = render(menu([]));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "New" } });
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
    view.rerender(menu([OptionId.parse(OPT_A)]));
    await act(async () => created(OptionId.parse(OPT_B)));
    expect(onChange).toHaveBeenLastCalledWith([OPT_A, OPT_B]);
  });
});
