# n8n Workflow Auditor

Static checks for an exported [n8n](https://n8n.io) workflow JSON — the
"lint before you ship" step for automations. Paste a workflow into the
browser demo or run the CLI in CI, and get a scored report with a fix for
every issue.

Zero dependencies. The same `auditor.js` runs in the browser and in Node.

## Why I built it

AI-agent and automation work lives or dies on the workflow underneath:
one deleted node, one open webhook, or one API key pasted into a header
can break a client's automation — or leak their credentials when the
workflow JSON gets shared. n8n exports are just JSON, so they can be
audited like code. This tool does that audit in milliseconds, locally,
with nothing uploaded anywhere.

## What it checks

- **Broken connections** — links to (or from) nodes that no longer exist
- **Disconnected & dead-end nodes** — steps that never run, or whose
  output nobody uses
- **Hardcoded secrets** — Bearer tokens, API keys, private keys, and
  literal password fields hiding in node parameters
- **Unauthenticated webhooks** — anyone with the URL can trigger them
- **Missing trigger** — workflow that can never start on its own
- **Duplicate node names/ids** — connections are keyed by name, so
  duplicates make a flow ambiguous
- **Disabled nodes still wired in**, **unbalanced `{{ }}` expressions**,
  **connection cycles** (named, e.g. `A -> B -> A`)
- **Readability notes** — default node names, HTTP nodes with no error
  handling

Each issue comes with severity, the node it belongs to, and a concrete
fix. The report ends in a score out of 100 with a letter grade.

## Demo

Open `index.html` in a browser (or `npx serve .`). It loads a deliberately
broken demo workflow — all values are fake examples — so you can see the
report immediately, then switch to the healthy demo and watch the score
jump.

## CLI

```bash
node cli.js samples/good-workflow.json     # markdown report, exit 0
node cli.js samples/broken-workflow.json   # exit 1 when errors are found
node cli.js my-workflow.json --json        # machine-readable, for CI
```

Exit code `1` on errors makes it usable as a pre-commit / CI gate for
teams that keep n8n workflows in git.

## Tests

```bash
node --test
```

9 tests cover the healthy/broken samples, invalid input, secret and
password detection (expressions like `={{ $env.X }}` are *not* flagged),
unbalanced expressions, cycle detection, and the markdown report.

## Usage as a library

```js
const { auditWorkflow, toMarkdown } = require("./auditor.js");

const report = auditWorkflow(JSON.parse(workflowJson));
console.log(report.score, report.grade, report.counts);
console.log(toMarkdown(report));
```

## Tech

- Vanilla JavaScript (browser + Node, no build step, no dependencies)
- Tests with the built-in Node test runner (`node --test`)

## Roadmap

- Check that referenced credentials exist in a supplied credentials list
- Flag nodes pinned with test data before production
- GitHub Action wrapper so the audit runs on every workflow PR
