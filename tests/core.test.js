import assert from "node:assert/strict";
import test from "node:test";
import { run } from "../dist/core/index.js";
import example from "../examples/pick.json" with { type: "json" };

const defaults = {
  strategy: "risk", delivery: "plan", persistence: "local", depth: "detailed", autonomy: "plan-only",
};

function script(...steps) {
  return async (title, rows) => {
    const step = steps.shift();
    assert.ok(step, "Unexpected dialog: " + title);
    if (typeof step === "function") return step(rows);
    const matches = rows.filter(row => row.includes(step));
    assert.equal(matches.length, 1, step + " in " + rows.join(" | "));
    return { action: "accept", choice: matches[0] };
  };
}

test("one explicit confirmation accepts visible defaults in priority order", async () => {
  const result = await run(example, script(rows => {
    assert.match(rows.join("|"), /Accept all.*Strategy.*Deliverable.*Persistence.*Depth.*Autonomy.*Cancel/);
    assert.doesNotMatch(rows.join("|"), /Provider/);
    return { action: "accept", choice: rows[0] };
  }));
  assert.deepEqual(result, { status: "accepted", answers: defaults });
});

test("priorities reorder shuffled decisions, including a newly visible child", async () => {
  const input = structuredClone(example);
  input.decisions[2].recommended = "external";
  input.decisions.reverse();
  const result = await run(input, script(rows => {
    assert.match(rows.join("|"), /Strategy.*Deliverable.*Persistence.*Provider.*Depth.*Autonomy/);
    return { action: "accept", choice: rows[0] };
  }));
  assert.equal(result.status, "accepted");
});

test("required decisions allow Back but not No answer", async () => {
  const result = await run(example, script("Edit Strategy", rows => {
    assert.ok(!rows.some(row => row.endsWith(". No answer")));
    return { action: "accept", choice: rows.find(row => row.endsWith(". Back")) };
  }, "Accept all"));
  assert.deepEqual(result.answers, defaults);
});

test("hidden answers are forgotten, not restored; unrelated edits survive", async () => {
  const result = await run(example, script(
    "Edit Depth", "Choose Brief", "Edit Persistence", "Choose External",
    "Edit Provider", "Choose GitLab", "Edit Persistence", "Choose Local",
    "Edit Persistence", "Choose External", "Accept all",
  ));
  assert.deepEqual(result.answers, { ...defaults, depth: "brief", persistence: "external", provider: "jira" });
});

test("clearing an optional parent removes children and grandchildren; Back does not clear", async () => {
  const input = structuredClone(example);
  const [, delivery, persistence, provider] = input.decisions;
  persistence.required = false;
  persistence.recommended = "external";
  delivery.when = { decision: "provider", equals: "jira" };
  const result = await run(input, script(
    "Edit Persistence", "No answer", "Edit Strategy", "Back", "Accept all",
  ));
  assert.deepEqual(result.answers, { strategy: "risk", depth: "detailed", autonomy: "plan-only" });
});

test("required missing selection blocks acceptance; dependencies override priority", async () => {
  const input = structuredClone(example);
  input.decisions[2].recommended = "external";
  delete input.decisions[3].recommended;
  const result = await run(input, script(rows => {
    assert.doesNotMatch(rows.join("|"), /Accept all/);
    assert.match(rows.join("|"), /Persistence.*Provider.*Depth/);
    return { action: "accept", choice: rows.find(row => row.includes("Edit Provider")) };
  }, "Choose GitLab", "Accept all"));
  assert.equal(result.answers.provider, "gitlab");
});

test("control labels cannot shadow options; equal priorities preserve input order", async () => {
  const input = structuredClone(example);
  input.decisions[0].options[0].label = "Back";
  input.decisions[0].priority = input.decisions[1].priority;
  const result = await run(input, script(rows => {
    assert.match(rows[1], /Edit Strategy/);
    return { action: "accept", choice: rows[1] };
  }, "Choose Back", "Accept all"));
  assert.deepEqual(result.answers, defaults);
});

test("no answers on unsupported, cancellation, decline, or malformed responses", async () => {
  assert.deepEqual(await run(example), { status: "unsupported" });
  assert.deepEqual(await run(example, script("Cancel")), { status: "cancelled" });
  assert.deepEqual(await run(example, script("Edit Depth", () => ({ action: "cancel" }))), { status: "cancelled" });
  assert.deepEqual(await run(example, async () => ({ action: "decline" })), { status: "declined" });
  await assert.rejects(run(example, async () => ({ action: "accept", choice: "bogus" })));
  await assert.rejects(run(example, async () => { throw Error("offline"); }), /offline/);
});

test("reject malformed inputs before any UI", async () => {
  for (const mutate of [
    d => d.splice(0),
    d => d[0].id = "prototype",
    d => d[0].id = "constructor",
    d => d[0].id = "__proto__",
    d => d[0].id = d[1].id,
    d => d[0].label = d[1].label,
    d => d[0].label = "Unsafe\nlabel",
    d => d[0].label = "Directional\u200emark",
    d => d[0].label = "\u200b",
    d => d[3].options[1].label = "Ji\u200bra",
    d => d[0].label = "Deliv\u2060erable",
    d => d[0].options[0].label = "Directional\u200fmark",
    d => d[0].options[0].label = d[0].options[1].label,
    d => d[0].options[1].id = d[0].options[0].id,
    d => d[0].options.splice(1),
    d => d[0].recommended = "unknown",
    d => d[3].when.equals = "unknown",
    d => d[3].when.decision = "unknown",
    d => d[0].when = { decision: "strategy", equals: "risk" },
    d => d[2].when = { decision: "provider", equals: "jira" },
  ]) {
    const input = structuredClone(example);
    mutate(input.decisions);
    let shown = false;
    await assert.rejects(run(input, async () => { shown = true; return { action: "cancel" }; }), String(mutate));
    assert.equal(shown, false);
  }
});

test("primary choices match chat order and redraw before confirmation", async () => {
  const input = {
    title: "Was soll ich einordnen?",
    primary: { decision: "strategy", language: "de" },
    decisions: [
      { id: "depth", label: "Detailtiefe", priority: 70, recommended: "brief", required: false,
        options: [{ id: "brief", label: "Kurz" }, { id: "full", label: "Ausführlich" }] },
      { id: "strategy", label: "Vorgehen", priority: 10, recommended: "s1",
        options: ["Sichtbarkeit in T3 beurteilen", "Textauswahl beurteilen",
          "Zuständigkeiten klären", "Gesamtstand einordnen"].map((label, i) => ({ id: "s" + (i + 1), label })) },
    ],
  };
  const initial = [
    "1. ● Sichtbarkeit in T3 beurteilen (empfohlen)",
    "2. ○ Textauswahl beurteilen",
    "3. ○ Zuständigkeiten klären",
    "4. ○ Gesamtstand einordnen",
    "5. Detailtiefe ändern: Kurz",
    "6. Auswahl übernehmen",
    "7. Abbrechen",
  ];
  const result = await run(input, script(rows => {
    assert.deepEqual(rows, initial);
    return { action: "accept", choice: rows[1] };
  }, "2. ● Textauswahl", rows => {
    assert.deepEqual(rows, [
      "1. ○ Sichtbarkeit in T3 beurteilen (empfohlen)",
      "2. ● Textauswahl beurteilen",
      ...initial.slice(2),
    ]);
    return { action: "accept", choice: rows[5] };
  }));
  assert.deepEqual(result, { status: "accepted", answers: { strategy: "s2", depth: "brief" } });
  assert.deepEqual(await run(input, script("3. ○", "Abbrechen")), { status: "cancelled" });
  assert.deepEqual(await run(input, script("Detailtiefe ändern", "Keine Antwort", "4. ○", "Auswahl übernehmen")),
    { status: "accepted", answers: { strategy: "s4" } });
});

test("primary changes preserve shared edits and discard hidden branch answers", async () => {
  const input = structuredClone(example);
  input.primary = { decision: "strategy" };
  const [strategy, delivery] = input.decisions;
  delete strategy.recommended;
  delivery.when = { decision: "strategy", equals: "scope" };
  delete delivery.recommended;
  const chooseWithoutConfirmation = prefix => rows => {
    assert.ok(!rows.some(row => row.endsWith(". Confirm selection")));
    const choice = rows.find(row => row.startsWith(prefix));
    assert.ok(choice);
    return { action: "accept", choice };
  };
  const result = await run(input, script(
    chooseWithoutConfirmation("2. ○"), chooseWithoutConfirmation("5. Edit Deliverable"),
    "Choose Checklist", "Edit Depth", "Choose Brief", "1. ○", "2. ○",
    chooseWithoutConfirmation("5. Edit Deliverable"), "Choose Implementation plan", "Confirm selection",
  ));
  assert.deepEqual(result, { status: "accepted", answers: { ...defaults, strategy: "scope", depth: "brief" } });
});

test("primary must be a required root and is validated even without a UI", async () => {
  for (const decision of ["missing", "provider", "depth"]) {
    await assert.rejects(run({ ...example, primary: { decision } }), /primary/i);
  }
  await assert.rejects(run({ ...example, primary: { decision: "strategy", language: "xx" } }));
  assert.deepEqual(await run({ ...example, primary: { decision: "strategy" } }), { status: "unsupported" });
});
