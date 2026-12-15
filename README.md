# ask-decisions

Review several choices in one overview. Accept the suggestions together, or change
one at a time. Both the [Model Context Protocol (MCP)](https://modelcontextprotocol.io/specification/2025-11-25/client/elicitation)
server and the Pi extension expose one tool: `ask_decisions`.

For example, [this request](examples/pick.json) asks how to plan a database migration:

```text
How should we plan the database migration?
1. Accept all
2. Edit Strategy: Map risks (systems + resilience)
3. Edit Deliverable: Implementation plan
4. Edit Persistence: Local
5. Edit Depth: Detailed
6. Edit Autonomy: Plan only
7. Cancel
```

Choose **Edit Persistence → External** and a **Provider** row appears.
Choose GitLab, then **Accept all**. The caller receives the option ids, not labels:

```json
{
  "status": "accepted",
  "answers": {
    "strategy": "risk",
    "delivery": "plan",
    "persistence": "external",
    "depth": "detailed",
    "autonomy": "plan-only",
    "provider": "gitlab"
  }
}
```

The example does not require any skills, a GitLab account or network access.
The tool collects preferences only. It never writes the artifact, contacts a
provider, or grants permission to do either. Do not request secrets. The host
may retain tool inputs, responses and dialog text in its history.

## Select a main option directly

Add `"primary": {"decision": "strategy", "language": "en"}` next to `title`
in [the example](examples/pick.json) to put the four strategies first.
Selecting **2** changes the overview to:

```text
1. ○ Map risks (systems + resilience) (recommended)
2. ● Narrow scope (convergence)
3. ○ Compare alternatives (divergence)
4. ○ Draft directly
5. Edit Deliverable: Implementation plan
6. Edit Persistence: Local
7. Edit Depth: Detailed
8. Edit Autonomy: Plan only
9. Confirm selection
10. Cancel
```

**●** marks the current selection, not the cursor. Selecting a strategy
redraws the menu, even if it was already selected. Only **Confirm selection**
returns answers. The host controls keyboard shortcuts.

## Build from a checkout

Use Node.js 22.19 or newer and npm. From the project root:

```sh
npm ci --ignore-scripts
npm test
```

The test command builds both adapters and runs the shared dialog tests, a Pi
host simulation and a real MCP client/server exchange over standard input/output.
Run `npm run build` after source changes. Keep the checkout and its dependencies
available to the host. Choose **one** adapter per client.

### Pi

Load the built extension for one session, without a global install:

```sh
pi -e "$PWD/dist/pi-extension/index.js"
```

The extension uses Pi's native select dialog in the terminal or through a
compatible RPC host. In noninteractive mode it returns `unsupported`.

### MCP

Use a client that supports **form elicitation** and can answer multiple
requests during one tool call. Point its stdio configuration at the built file.
For clients using the `mcpServers` JSON format, replace the absolute path below:

```json
{
  "mcpServers": {
    "ask-decisions": {
      "command": "node",
      "args": ["/absolute/path/to/ask-decisions/dist/mcp/index.js"]
    }
  }
}
```

Each screen is a single required string enum. The host controls how it looks.
Without advertised form support the server returns `unsupported`. The server
allows ten minutes per screen. A host may impose a shorter deadline on a screen
or the entire tool call. A timeout ends the dialog without returning answers.

## Tool contract

Pass a single object with a `title` and 1–32 `decisions`. A minimal request:

```json
{
  "title": "Choose a report format",
  "decisions": [{
    "id": "format",
    "label": "Format",
    "priority": 10,
    "options": [
      { "id": "short", "label": "Summary" },
      { "id": "full", "label": "Full report" }
    ],
    "recommended": "short"
  }]
}
```

- **Identifiers:** use `^[a-z][a-z0-9_-]{0,63}$`, except `constructor` and
  `prototype`. Decision ids and labels must be unique. Each decision has 2–32
  options with unique ids and labels within that decision. Use short single-line
  titles and labels (1–120 characters). Label comparisons ignore Unicode
  default-ignorable characters such as zero-width spaces and use NFC normalization.
- **Primary (optional):** `primary.decision` must name a required decision
  without a `when` condition. Its options appear in input order above the
  other settings, regardless of priority. `primary.language` sets menu controls
  to English (`en`, default) or German (`de`), not the supplied labels or host UI.
  Omit `primary` for the original **Accept all** and **Edit** menu.
- **Order:** integer `priority`, highest first among decisions whose parents have
  been processed. Ties use input order.
- **Defaults:** `recommended` is an optional option id. Without it the decision
  starts unanswered. A decision is required unless `required: false`.
  **Accept all** (or **Confirm selection** with `primary`) appears only when
  all visible required decisions have answers.
- **Conditions:** `"when": { "decision": "persistence", "equals": "external" }`
  shows a decision only when its parent is visible and has that option selected.
  Hiding a branch forgets its answers. Showing it again restores its defaults.
  Unknown references and cycles are errors, including in initially hidden branches.
- **Editing:** **Back** preserves the value. **No answer** clears an optional
  selection. Hidden and unanswered decisions are omitted from `answers`.
- **Stopping:** only `accepted` includes answers. Cancel or dismiss the dialog
  to return `cancelled`; an explicit MCP decline returns `declined`.
  Invalid requests, invalid selections and transport failures are tool errors.
  Do not treat any of these outcomes as consent or silently apply defaults.

The dialog lives only for the current tool call. The [core](packages/core)
validates dependencies and builds menus; the [MCP](packages/mcp) and
[Pi](packages/pi-extension) adapters only translate host interactions.
