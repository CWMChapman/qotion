import type { PageDetail, PageId } from "@tn/core/contracts";

export interface RecentPage {
  id: PageId;
  title: string;
}

export interface PageState {
  pageId: PageId | null;
  detail: PageDetail | null;
  draftTitle: string | null;
  loading: boolean;
  saving: boolean;
  missing: boolean;
  error: string | null;
  recent: readonly RecentPage[];
}
