import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { description, run } from "../core/index.js";
import { inputSchema } from "../core/schema.js";

const screenTimeoutMs = 10 * 60 * 1000;
const server = new McpServer({ name: "ask-decisions", version: "0.1.0" });

server.registerTool("ask_decisions", { description, inputSchema }, async (input, extra) => {
  const forms = server.server.getClientCapabilities()?.elicitation?.form;
  const result = await run(input, forms ? async (message, rows) => {
    const response = await server.server.elicitInput({
      mode: "form",
      message,
      requestedSchema: {
        type: "object",
        properties: { choice: { type: "string", title: "Choose one", enum: rows } },
        required: ["choice"],
      },
    }, { signal: extra.signal, relatedRequestId: extra.requestId, timeout: screenTimeoutMs });
    if (response.action !== "accept") return { action: response.action };
    const choice = response.content?.choice;
    if (typeof choice !== "string") throw new Error("Missing dialog selection");
    return { action: "accept", choice };
  } : undefined);

  return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result };
});

await server.connect(new StdioServerTransport());
