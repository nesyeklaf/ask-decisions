import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import extension from "../dist/pi-extension/index.js";
import example from "../examples/pick.json" with { type: "json" };

const edits = ["Edit Persistence", "Choose External", "Edit Provider", "Choose GitLab", "Accept all"];
const expected = {
  status: "accepted", answers: {
    strategy: "risk", delivery: "plan", persistence: "external",
    provider: "gitlab", depth: "detailed", autonomy: "plan-only",
  },
};

function choose(steps, rows) {
  const step = steps.shift();
  const choice = rows.find(row => row.includes(step));
  assert.ok(choice, "Missing " + step);
  return choice;
}

test("Pi registers the shared tool and never accepts without a UI response", async () => {
  let tool;
  extension({ registerTool(def) { tool = def; } });
  assert.equal(tool.name, "ask_decisions");
  assert.ok(tool.parameters.properties.decisions);
  const invoke = async ctx => (await tool.execute("test", example, undefined, undefined, ctx)).details;
  assert.deepEqual(await invoke({ hasUI: false }), { status: "unsupported" });
  assert.deepEqual(await invoke({ hasUI: true, ui: { select: async () => undefined } }), { status: "cancelled" });
  const steps = [...edits];
  assert.deepEqual(await invoke({ hasUI: true, ui: { select: async (_, rows) => choose(steps, rows) } }), expected);
  assert.deepEqual(steps, []);
});

async function connect(t, forms) {
  const client = new Client({ name: "test", version: "1" }, {
    capabilities: forms ? { elicitation: { form: {} } } : {},
  });
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [fileURLToPath(new URL("../dist/mcp/index.js", import.meta.url))],
  }));
  return client;
}

test("MCP stdio: edit multiple fields, cancel, decline and reject malformed input", async t => {
  const client = await connect(t, true);
  const steps = [...edits];
  let action = "accept";
  client.setRequestHandler(ElicitRequestSchema, ({ params }) => {
    assert.equal(params.mode, "form");
    if (action !== "accept") return { action };
    const schema = params.requestedSchema;
    assert.deepEqual(schema.required, ["choice"]);
    return { action, content: { choice: choose(steps, schema.properties.choice.enum) } };
  });
  const invoke = (args = example) => client.callTool({ name: "ask_decisions", arguments: args });
  const result = await invoke();
  assert.deepEqual(result.structuredContent, expected);
  assert.deepEqual(JSON.parse(result.content[0].text), expected);
  assert.deepEqual(steps, []);
  for (const [response, status] of [["cancel", "cancelled"], ["decline", "declined"]]) {
    action = response;
    assert.deepEqual((await invoke()).structuredContent, { status });
  }
  assert.equal((await invoke({ ...example, decisions: [] })).isError, true);
});

test("MCP without form support does not accept recommendations", async t => {
  const client = await connect(t, false);
  const result = await client.callTool({ name: "ask_decisions", arguments: example });
  assert.deepEqual(result.structuredContent, { status: "unsupported" });
});

test("Pi and MCP expose primary and return the same confirmed option id", async t => {
  const input = { ...example, primary: { decision: "strategy" } };
  const confirmed = {
    status: "accepted",
    answers: { strategy: "scope", delivery: "plan", persistence: "local", depth: "detailed", autonomy: "plan-only" },
  };
  let tool;
  extension({ registerTool(def) { tool = def; } });
  assert.ok(tool.parameters.properties.primary);
  const steps = ["2. ○ Narrow scope", "Confirm selection"];
  const ctx = { hasUI: true, ui: { select: async (_, rows) => choose(steps, rows) } };
  assert.deepEqual((await tool.execute("test", input, undefined, undefined, ctx)).details, confirmed);
  assert.deepEqual(steps, []);

  const client = await connect(t, true);
  assert.ok((await client.listTools()).tools[0].inputSchema.properties.primary);
  steps.push("2. ○ Narrow scope", "Confirm selection");
  client.setRequestHandler(ElicitRequestSchema, ({ params }) => ({
    action: "accept", content: { choice: choose(steps, params.requestedSchema.properties.choice.enum) },
  }));
  const result = await client.callTool({ name: "ask_decisions", arguments: input });
  assert.deepEqual(result.structuredContent, confirmed);
  assert.deepEqual(steps, []);
});
