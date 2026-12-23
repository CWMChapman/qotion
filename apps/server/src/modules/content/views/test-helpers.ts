import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import type { Db } from "../../../db/client.ts";
import type { WriteDeps } from "../../../db/withWrite.ts";
import { newId } from "../../../ids.ts";
import type { BusMessage } from "../../../infra/bus/port.ts";
import { createWorkspaceAccess } from "../../workspaces/index.ts";
import { createPagesPort } from "../pages/access.ts";
import { createViewService } from "./service.ts";

export function createTestViews(db: Db) {
  const messages: BusMessage[] = [];
  const write: WriteDeps = {
    pool: db.pool,
    jobs: {
      enqueue: async () => undefined,
      register: async () => undefined,
      schedule: async () => undefined,
      start: async () => undefined,
      stop: async () => undefined,
    },
    bus: {
      publish: (message) => {
        messages.push(message);
      },
      subscribe: () => () => undefined,
      close: async () => undefined,
    },
    newId,
    afterActivity: [],
  };
  const access = createWorkspaceAccess({ orm: db.orm });
  const service = createViewService({
    write,
    db,
    access,
    pagesPort: createPagesPort(db),
    now: () => FIXED_NOW,
    newId,
  });
  return { service, access, write, messages };
}
