// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { setupDom } from "../../../test/dom.ts";
import { isTitleOnlyMatch } from "./marks.ts";
import { Snippet } from "./Snippet.tsx";
import { TitleText } from "./TitleText.tsx";

setupDom();

describe("Snippet", () => {
  it("splits U+E000/U+E001 markers into text and <mark> elements", () => {
    const { container } = render(<Snippet text={"the \uE0002027\uE001 roadmap"} />);
    const marks = container.querySelectorAll("mark");
    expect(marks).toHaveLength(1);
    expect(marks[0]?.textContent).toBe("2027");
    expect(container.textContent).toBe("the 2027 roadmap");
  });

  it("renders <script> as literal text inside <mark> with no script element", () => {
    const { container } = render(<Snippet text={"before \uE000<script>alert(1)</script>\uE001 after"} />);
    expect(container.querySelectorAll("script")).toHaveLength(0);
    const marks = container.querySelectorAll("mark");
    expect(marks).toHaveLength(1);
    expect(marks[0]?.textContent).toBe("<script>alert(1)</script>");
    expect(container.textContent).toBe("before <script>alert(1)</script> after");
  });

  it("handles unmatched markers safely as plain text", () => {
    const { container } = render(<Snippet text={"hello \uE000world"} />);
    expect(container.querySelectorAll("mark")).toHaveLength(0);
    expect(container.textContent).toBe("hello world");
  });
});

describe("title marking", () => {
  it("marks every query term case-insensitively, as text only", () => {
    const { container } = render(<TitleText text="Roadmap (V2) <b>x" query="road (v2) <b>" />);
    expect([...container.querySelectorAll("mark")].map((m) => m.textContent)).toEqual(["Road", "(V2)", "<b>"]);
    expect(container.textContent).toBe("Roadmap (V2) <b>x");
    expect(container.querySelector("b")).toBeNull();
  });

  it("calls a hit title-only when only the title matches", () => {
    expect(isTitleOnlyMatch("Roadmap", "intro text", "road")).toBe(true);
    expect(isTitleOnlyMatch("Roadmap", "the road ahead", "road")).toBe(false);
    expect(isTitleOnlyMatch("Notes", "intro text", "road")).toBe(false);
  });
});
