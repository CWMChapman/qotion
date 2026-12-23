// The instants an import may keep: never in the future, and never edited before it was created.
import { AppError } from "../../../errors.ts";

export function assertImportTimes(times: { createdAt: Date; updatedAt: Date } | undefined, now: Date): void {
  if (times === undefined) return;
  // Written so that an invalid date (NaN) fails too.
  if (!(times.createdAt <= times.updatedAt && times.updatedAt <= now)) {
    throw new AppError("VALIDATION_FAILED", "importTimes must be in the past, with createdAt not after updatedAt");
  }
}

export function assertNotFuture(importUpdatedAt: Date | undefined, now: Date): void {
  // Written so that an invalid date (NaN) fails too.
  if (importUpdatedAt !== undefined && !(importUpdatedAt <= now)) {
    throw new AppError("VALIDATION_FAILED", "importUpdatedAt must not be in the future");
  }
}
