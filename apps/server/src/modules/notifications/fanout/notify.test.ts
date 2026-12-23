import { describe, expect, it } from "vitest";
import type { Jobs } from "../../../infra/jobs/port.ts";
import type { FanoutDeps } from "./deliver.ts";
import { registerFanoutJobs } from "./notify.ts";

describe("fan-out job registration", () => {
  it("bursts both queues, so a backlog does not drain at one job per poll", async () => {
    const specs: { name: string; burst: boolean | undefined }[] = [];
    const jobs: Pick<Jobs, "register"> = {
      register: async (spec) => {
        specs.push({ name: spec.name, burst: spec.burst });
      },
    };
    await registerFanoutJobs(jobs, {} as FanoutDeps);
    expect(specs).toEqual([
      { name: "notify-activity", burst: true },
      { name: "notify-mentions", burst: true },
      { name: "notify-assigned", burst: true },
    ]);
  });
});
