import { CalloutBlock } from "./callout/CalloutBlock.tsx";
import { DatabaseViewBlock } from "./database-view/DatabaseViewBlock.tsx";

/** Custom block registry: schema.ts merges `specs` with the defaults. Slash items live in `database-view/slash.ts`. */
export const blockRegistry = { specs: { callout: CalloutBlock(), databaseView: DatabaseViewBlock() } };
