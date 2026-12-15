import { inputSchema, ordered, type Decision } from "./schema.js";

export const description = "Review prioritized single-choice decisions with the user. " +
  "Supply unique ids and labels, recommendations and optional parent conditions. " +
  "Only accepted results contain answers. Never use for secrets or authorization.";

type Stop = { status: "cancelled" | "declined" | "unsupported" };
type Result = Stop | { status: "accepted"; answers: Record<string, string> };
type Reply = { action: "accept"; choice: string } | { action: "cancel" | "decline" };
type Select = (title: string, rows: string[]) => Promise<Reply>;
type Row<T> = { text: string; value: T };

async function menu<T>(select: Select, title: string, rows: Row<T>[]): Promise<Stop | { value: T }> {
  const labels = rows.map((row, i) => (i + 1) + ". " + row.text);
  const reply = await select(title, labels);
  if (reply.action === "cancel") return { status: "cancelled" };
  if (reply.action === "decline") return { status: "declined" };
  const index = reply.action === "accept" ? labels.indexOf(reply.choice) : -1;
  if (index < 0) throw new Error("Invalid dialog selection");
  return { value: rows[index].value };
}

function editRows(d: Decision, current?: string) {
  const rows: Row<string | undefined | null>[] = d.options.map(option => ({
    text: "Choose " + option.label +
      (option.id === d.recommended ? " (recommended)" : "") +
      (option.id === current ? " (current)" : ""),
    value: option.id,
  }));
  if (d.required === false) rows.push({ text: "No answer", value: undefined });
  rows.push({ text: "Back", value: null });
  return rows;
}

export async function run(input: unknown, select?: Select): Promise<Result> {
  const { title, decisions } = inputSchema.parse(input);
  const order = ordered(decisions);
  if (!select) return { status: "unsupported" };

  // Missing key: hidden. Present with undefined: visible, intentionally unanswered.
  const answers = new Map<string, string | undefined>();
  for (;;) {
    const visible = order.filter(({ id, when, recommended }) => {
      if (when && answers.get(when.decision) !== when.equals) {
        answers.delete(id);
        return false;
      }
      if (!answers.has(id)) answers.set(id, recommended);
      return true;
    });

    const rows: Row<Decision | "accept" | "cancel">[] = [];
    if (visible.every(d => d.required === false || answers.get(d.id) !== undefined)) {
      rows.push({ text: "Accept all", value: "accept" });
    }
    for (const d of visible) {
      const current = d.options.find(o => o.id === answers.get(d.id));
      const summary = current?.label ?? (d.required === false ? "unanswered" : "required");
      rows.push({ text: "Edit " + d.label + ": " + summary, value: d });
    }
    rows.push({ text: "Cancel", value: "cancel" });

    const selection = await menu(select, title, rows);
    if ("status" in selection) return selection;
    const target = selection.value;
    if (target === "cancel") return { status: "cancelled" };
    if (target === "accept") {
      const result: Record<string, string> = {};
      for (const [id, value] of answers) if (value !== undefined) result[id] = value;
      return { status: "accepted", answers: result };
    }

    const edit = await menu(select, target.label, editRows(target, answers.get(target.id)));
    if ("status" in edit) return edit;
    if (edit.value !== null) answers.set(target.id, edit.value);
  }
}
