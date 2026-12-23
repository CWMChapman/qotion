import type { PushMessage, UserId } from "@tn/core/contracts";

export interface PushTarget {
  userId: UserId;
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export interface PushResult {
  ok: boolean;
  gone: boolean;
  status: number | null;
}

export interface Push {
  readonly enabled: boolean;
  readonly vapidPublicKey: string | null;
  send(target: PushTarget, message: PushMessage): Promise<PushResult>;
}

export interface MemoryPushRecord {
  userId: UserId;
  endpoint: string;
  message: PushMessage;
  at: Date;
}

export interface MemoryPush extends Push {
  readonly sent: MemoryPushRecord[];
}
