import { describe, expect, it } from "vitest";
import { ApiError } from "../../common/api/index.ts";
import { toastStore } from "../../common/ui/index.ts";
import { errorMessage, reportError } from "./errors.ts";

describe("sidebar error text", () => {
  it("maps known codes over the server's developer message and passes other messages through", () => {
    const lastOwner = new ApiError("LAST_OWNER", "cannot remove or demote the last team owner", { status: 409 });
    expect(errorMessage(lastOwner)).toBe("The last owner cannot leave");
    expect(errorMessage(new Error("Title is too long"))).toBe("Title is too long");
    expect(errorMessage(new ApiError("PAGE_TRASHED", "Page trashed", { status: 409 }))).toBe("That page is in Trash");
  });

  it("toasts a failed action and says nothing for NOT_TRASHED", () => {
    toastStore.clear();
    reportError(new ApiError("NOT_TRASHED", "Not trashed", { status: 409 }));
    expect(toastStore.getState()).toHaveLength(0);
    reportError(new ApiError("INVALID_PARENT", "bad parent", { status: 400 }));
    expect(toastStore.getState().map((toast) => toast.message)).toEqual(["A page can't be moved inside itself"]);
    toastStore.clear();
  });
});
