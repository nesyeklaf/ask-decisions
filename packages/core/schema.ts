import { z } from "zod";

const id = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/)
  .refine(value => value !== "constructor" && value !== "prototype", "Reserved id");
// Compare visible text without changing how the host renders joined emoji or scripts.
function labelKey(value: string) {
  return value.replace(/\p{Default_Ignorable_Code_Point}/gu, "").trim().normalize("NFC");
}

const label = z.string().trim().min(1).max(120)
  .refine(value => labelKey(value).length > 0, "Provide visible text")
  .refine(value => !/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(value), "Use a single line without direction controls");

const decision = z.strictObject({
  id,
  label,
  priority: z.int().describe("Higher priorities appear first, after any parent."),
  options: z.array(z.strictObject({ id, label })).min(2).max(32),
  recommended: id.optional().describe("Initial option id, not consent."),
  required: z.boolean().optional().describe("Defaults to true. Optional answers can be cleared."),
  when: z.strictObject({ decision: id, equals: id }).optional()
    .describe("Show only when the parent decision has this option id."),
});

export const inputSchema = z.strictObject({
  title: label,
  primary: z.strictObject({
    decision: id.describe("Required, unconditional decision whose options appear first for direct selection."),
    language: z.enum(["en", "de"]).optional().describe("Menu controls only. Defaults to English."),
  }).optional(),
  decisions: z.array(decision).min(1).max(32),
});

export type Input = z.infer<typeof inputSchema>;
export type Decision = Input["decisions"][number];

function checkUnique(items: { id: string; label: string }[], context: string) {
  for (const key of ["id", "label"] as const) {
    const values = items.map(item => key === "label" ? labelKey(item.label) : item.id);
    if (new Set(values).size !== items.length) {
      throw new Error("Duplicate " + key + " in " + context);
    }
  }
}

export function ordered(decisions: Decision[]): Decision[] {
  checkUnique(decisions, "decisions");
  const byId = new Map(decisions.map(d => [d.id, d]));
  for (const { id, options, recommended, when } of decisions) {
    checkUnique(options, id);
    if (recommended && !options.some(o => o.id === recommended)) {
      throw new Error("Unknown recommendation for " + id);
    }
    if (when && !byId.get(when.decision)?.options.some(o => o.id === when.equals)) {
      throw new Error("Unknown parent or option for " + id);
    }
  }

  // A newly available child competes with the remaining roots by priority.
  const pending = [...decisions].sort((a, b) => b.priority - a.priority);
  const result: Decision[] = [];
  while (pending.length) {
    const index = pending.findIndex(d => !d.when || !byId.has(d.when.decision));
    if (index < 0) throw new Error("Decision conditions contain a cycle");
    const [next] = pending.splice(index, 1);
    byId.delete(next.id);
    result.push(next);
  }
  return result;
}
