#!/usr/bin/env node
/** Usage: node cli.js samples/good-workflow.json [--json] */
const fs = require("node:fs");
const { auditWorkflow, toMarkdown } = require("./auditor.js");

const file = process.argv[2];
if (!file) {
  console.error("Usage: node cli.js <workflow.json> [--json]");
  process.exit(2);
}
let workflow;
try {
  workflow = JSON.parse(fs.readFileSync(file, "utf8"));
} catch (err) {
  console.error(`Could not read/parse ${file}: ${err.message}`);
  process.exit(2);
}
const report = auditWorkflow(workflow);
console.log(process.argv.includes("--json") ? JSON.stringify(report, null, 2) : toMarkdown(report));
process.exit(report.counts.error > 0 ? 1 : 0);
