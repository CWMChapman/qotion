import type { ReactElement } from "react";
import { EmojiPicker, type EmojiPickerProps } from "../../../common/ui/emoji/EmojiPicker.tsx";

export type PageIconPickerProps = Omit<EmojiPickerProps, "label">;

/** The emoji picker for a page icon. */
export function PageIconPicker(props: PageIconPickerProps): ReactElement {
  return <EmojiPicker {...props} label="Choose page icon" />;
}
