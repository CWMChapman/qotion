import { createTransport } from "nodemailer";
import { describe, expect, it, vi } from "vitest";
import { FIXED_NOW } from "../../../test/harness/clock.ts";
import { createMemoryMailer } from "./memory.ts";
import { createNoneMailer } from "./none.ts";
import { createSmtpMailer } from "./smtp.ts";

const clock = { now: () => FIXED_NOW };

describe("memory mailer", () => {
  it("captures messages with the clock time and filters by exact recipient", async () => {
    const mailer = createMemoryMailer(clock);
    await mailer.send({ to: "a@test.local", subject: "One", text: "1", tag: "auth" });
    await mailer.send({ to: "b@test.local", subject: "Two", text: "2", tag: "auth" });

    expect(mailer.kind).toBe("memory");
    expect(mailer.sent().map((m) => m.subject)).toEqual(["One", "Two"]);
    expect(mailer.sent("a@test.local")).toEqual([
      { to: "a@test.local", subject: "One", text: "1", tag: "auth", at: FIXED_NOW },
    ]);
    expect(mailer.sent("nobody@test.local")).toEqual([]);
  });
});

describe("smtp mailer", () => {
  it("strips CR and LF from to and subject before sending", async () => {
    const transport = createTransport({ jsonTransport: true });
    const spy = vi.spyOn(transport, "sendMail");
    const mailer = createSmtpMailer({ url: "smtp://unused.invalid", from: "Qotion <noreply@example.invalid>", transport });

    await mailer.send({
      to: "a@test.local\r\nBcc: evil@test.local",
      subject: "Hello\r\nX-Injected: yes\nthere",
      text: "body",
      tag: "auth",
    });

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]?.[0]).toMatchObject({
      from: "Qotion <noreply@example.invalid>",
      to: "a@test.localBcc: evil@test.local",
      subject: "HelloX-Injected: yesthere",
      text: "body",
    });
  });
});

describe("none mailer", () => {
  it("logs recipient, subject and tag but not the body", async () => {
    const logged: Array<{ obj: Record<string, unknown>; msg: string }> = [];
    const mailer = createNoneMailer({ info: (obj, msg) => logged.push({ obj, msg }) });

    await mailer.send({ to: "a@test.local", subject: "Hi", text: "secret body", tag: "auth" });

    expect(mailer.kind).toBe("none");
    expect(logged).toEqual([{ obj: { to: "a@test.local", subject: "Hi", tag: "auth" }, msg: "mail not sent (MAILER=none)" }]);
  });
});
