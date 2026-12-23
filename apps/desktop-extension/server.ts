// The extension's entry. Modules run in import order: the address is fixed before mcp-remote's CLI reads argv.
import "./fix-address.ts";
import "mcp-remote/dist/proxy.js";
