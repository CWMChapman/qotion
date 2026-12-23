export interface WsLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
}
