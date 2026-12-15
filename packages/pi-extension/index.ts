import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { z } from "zod";
import { description, run } from "../core/index.js";
import { inputSchema, type Input } from "../core/schema.js";

export default function askDecisions(pi: ExtensionAPI) {
  pi.registerTool({
    name: "ask_decisions",
    label: "Ask decisions",
    description,
    parameters: Type.Unsafe<Input>({ ...z.toJSONSchema(inputSchema, { target: "draft-7", io: "input" }) }),
    async execute(_id, input, signal, _onUpdate, ctx) {
      const result = await run(input, ctx.hasUI ? async (title, rows) => {
        const choice = await ctx.ui.select(title, rows, { signal });
        return choice === undefined ? { action: "cancel" } : { action: "accept", choice };
      } : undefined);
      return { content: [{ type: "text", text: JSON.stringify(result) }], details: result };
    },
  });
}
