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

const controls = {
  en: {
    choose: "Choose ", recommended: " (recommended)", current: " (current)",
    clear: "No answer", back: "Back", unanswered: "unanswered", required: "required",
    edit: (label: string) => "Edit " + label, confirm: "Confirm selection", cancel: "Cancel",
  },
  de: {
    choose: "Wählen: ", recommended: " (empfohlen)", current: " (aktuell)",
    clear: "Keine Antwort", back: "Zurück", unanswered: "offen", required: "erforderlich",
    edit: (label: string) => label + " ändern", confirm: "Auswahl übernehmen", cancel: "Abbrechen",
  },
};

function editRows(d: Decision, current: string | undefined, ui: typeof controls.en) {
  const rows: Row<string | undefined | null>[] = d.options.map(option => ({
    text: ui.choose + option.label +
      (option.id === d.recommended ? ui.recommended : "") +
      (option.id === current ? ui.current : ""),
    value: option.id,
  }));
  if (d.required === false) rows.push({ text: ui.clear, value: undefined });
  rows.push({ text: ui.back, value: null });
  return rows;
}

type Action = "accept" | "cancel" | { decision: Decision; option?: string };

export async function run(input: unknown, select?: Select): Promise<Result> {
  const { title, decisions, primary } = inputSchema.parse(input);
  const order = ordered(decisions);
  const main = order.find(d => d.id === primary?.decision);
  if (primary && (!main || main.when || main.required === false)) {
    throw new Error("Primary decision must exist, be required and have no condition");
  }
  const ui = controls[primary?.language ?? "en"];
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

    const rows: Row<Action>[] = [];
    const complete = visible.every(d => d.required === false || answers.get(d.id) !== undefined);
    if (main) {
      for (const option of main.options) {
        const marker = option.id === answers.get(main.id) ? "● " : "○ ";
        const suffix = option.id === main.recommended ? ui.recommended : "";
        rows.push({ text: marker + option.label + suffix, value: { decision: main, option: option.id } });
      }
    } else if (complete) {
      rows.push({ text: "Accept all", value: "accept" });
    }
    for (const d of visible) {
      if (d === main) continue;
      const current = d.options.find(o => o.id === answers.get(d.id));
      const empty = d.required === false ? ui.unanswered : ui.required;
      rows.push({ text: ui.edit(d.label) + ": " + (current?.label ?? empty), value: { decision: d } });
    }
    if (main && complete) {
      rows.push({ text: ui.confirm, value: "accept" });
    }
    rows.push({ text: ui.cancel, value: "cancel" });

    const selection = await menu(select, title, rows);
    if ("status" in selection) return selection;
    const target = selection.value;
    if (target === "cancel") return { status: "cancelled" };
    if (target === "accept") {
      const result: Record<string, string> = {};
      for (const [id, value] of answers) if (value !== undefined) result[id] = value;
      return { status: "accepted", answers: result };
    }

    const d = target.decision;
    if (target.option !== undefined) {
      answers.set(d.id, target.option);
      continue;
    }
    const edit = await menu(select, d.label, editRows(d, answers.get(d.id), ui));
    if ("status" in edit) return edit;
    if (edit.value !== null) answers.set(d.id, edit.value);
  }
}
