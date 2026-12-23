import type { z } from "zod";

// Documentation contracts for MCP tools and /ws events. Subjects are added over time; the shape is fixed.

export interface ToolContract<I extends z.ZodType, O extends z.ZodType> {
  name: string;
  title: string;
  description: string;
  input: I;
  output: O;
  example: { input: z.input<I>; output: z.input<O> };
  deprecated?: { since: string; replacedBy: string };
}

export interface EventContract<P extends z.ZodType> {
  type: string;
  description: string;
  payload: P;
  example: z.input<P>;
}

const TOOL_NAME = /^[a-z][a-z0-9_]{2,63}$/;
const EVENT_TYPE = /^[a-z][a-z0-9_.]{2,63}$/;
const MIN_DESCRIPTION = 20;

function checkDescription(owner: string, description: string): void {
  if (description.trim().length < MIN_DESCRIPTION) {
    throw new TypeError(`${owner}: description must be at least ${MIN_DESCRIPTION} characters`);
  }
}

function checkExample(what: string, schema: z.ZodType, example: unknown): void {
  const result = schema.safeParse(example);
  if (!result.success) {
    throw new TypeError(`${what} does not parse: ${result.error.message}`);
  }
}

/** Validates an MCP tool's documentation at definition time; throws TypeError on a bad contract. */
export function defineTool<I extends z.ZodType, O extends z.ZodType>(t: ToolContract<I, O>): ToolContract<I, O> {
  if (!TOOL_NAME.test(t.name)) throw new TypeError(`tool name "${t.name}" must match ${String(TOOL_NAME)}`);
  const owner = `tool ${t.name}`;
  checkDescription(owner, t.description);
  checkExample(`${owner}: example input`, t.input, t.example.input);
  checkExample(`${owner}: example output`, t.output, t.example.output);
  return t;
}

/** Validates a /ws event's documentation at definition time; throws TypeError on a bad contract. */
export function defineEvent<P extends z.ZodType>(e: EventContract<P>): EventContract<P> {
  if (!EVENT_TYPE.test(e.type)) throw new TypeError(`event type "${e.type}" must match ${String(EVENT_TYPE)}`);
  const owner = `event ${e.type}`;
  checkDescription(owner, e.description);
  checkExample(`${owner}: example payload`, e.payload, e.example);
  return e;
}
