// @vitest-environment jsdom
import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FileId } from "@tn/core/contracts";
import { setupDom } from "../../../test/dom.ts";
import { CoverImage } from "./CoverImage.tsx";
import { COVER_GALLERY, galleryBackground, pickRandomCover } from "./coverGallery.ts";

setupDom();

const fileId = FileId.parse("01950000-0000-7000-8000-000000000090");

describe("coverGallery", () => {
  it("picks by the injected RNG, at both ends of its range", () => {
    expect(pickRandomCover(() => 0)).toEqual({ v: 1, kind: "gallery", id: COVER_GALLERY[0]?.id });
    expect(pickRandomCover(() => 0.9999)).toEqual({ v: 1, kind: "gallery", id: COVER_GALLERY.at(-1)?.id });
  });
});

describe("CoverImage", () => {
  const image = (view: ReturnType<typeof render>) => view.container.querySelector("img");

  it("draws gallery, file and link covers", () => {
    const gallery = render(<CoverImage cover={{ v: 1, kind: "gallery", id: "blue" }} />);
    expect(gallery.container.querySelector('[data-cover="blue"]')).toBeTruthy();
    const file = render(<CoverImage cover={{ v: 1, kind: "file", fileId, positionY: 20 }} />);
    expect(image(file)?.getAttribute("src")).toBe(`/api/v1/files/${fileId}`);
    expect(image(file)?.style.objectPosition).toBe("center 20%");
    const link = render(<CoverImage cover={{ v: 1, kind: "link", url: "https://example.com/a.png" }} />);
    expect(image(link)?.getAttribute("src")).toBe("https://example.com/a.png");
    expect(image(link)?.style.objectPosition).toBe("center 50%");
  });

  it("draws an unknown gallery id as neutral gray", () => {
    expect(galleryBackground("not-a-cover")).toBe("#9b9a97");
    const view = render(<CoverImage cover={{ v: 1, kind: "gallery", id: "not-a-cover" }} />);
    expect(view.container.querySelector('[data-cover="not-a-cover"]')).toBeTruthy();
  });

  it("falls back to neutral gray when the image fails to load", () => {
    const view = render(<CoverImage cover={{ v: 1, kind: "file", fileId }} />);
    fireEvent.error(view.container.querySelector("img") as HTMLImageElement);
    expect(image(view)).toBeNull();
    expect(view.container.querySelector(".cover-image--missing")).toBeTruthy();
  });
});
