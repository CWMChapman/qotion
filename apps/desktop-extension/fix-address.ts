// Runs first (see server.ts): replaces the pasted address in argv with the MCP endpoint, or exits with why not.
import { AddressError, mcpUrl } from "./address.ts";

try {
  process.argv[2] = mcpUrl(process.argv[2] ?? "");
} catch (error) {
  if (!(error instanceof AddressError)) throw error;
  console.error(`Qotion: ${error.message}`);
  process.exit(1);
}
