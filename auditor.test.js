const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { auditWorkflow, toMarkdown, edgesOf } = require("./auditor.js");

const load = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, "samples", f), "utf8"));
const codes = (r) => r.issues.map((i) => i.code);

test("healthy sample workflow scores high with no errors", () => {
  const r = auditWorkflow(load("good-workflow.json"));
  assert.equal(r.counts.error, 0);
  assert.ok(r.score >= 90, `score was ${r.score}`);
  assert.equal(r.nodeCount, 4);
});

test("broken sample catches broken connection, secret, open webhook, dead end", () => {
  const r = auditWorkflow(load("broken-workflow.json"));
  for (const code of ["broken-connection", "hardcoded-secret", "webhook-no-auth", "dead-end", "disconnected-node", "duplicate-name"]) {
    assert.ok(codes(r).includes(code), `missing ${code}: ${codes(r)}`);
  }
  assert.ok(r.score < 60);
});

test("invalid input is an error, not a crash", () => {
  for (const bad of [null, {}, { nodes: "nope" }, 42]) {
    const r = auditWorkflow(bad);
    assert.equal(r.counts.error, 1);
    assert.equal(r.issues[0].code, "invalid-workflow");
  }
});

test("missing trigger is flagged", () => {
  const r = auditWorkflow({
    name: "No trigger",
    nodes: [{ name: "Do work", type: "n8n-nodes-base.code" }],
    connections: {},
  });
  assert.ok(codes(r).includes("no-trigger"));
});

test("literal password flagged, expression password is not", () => {
  const mk = (password) => auditWorkflow({
    nodes: [
      { name: "Start", type: "n8n-nodes-base.manualTrigger" },
      { name: "Login", type: "n8n-nodes-base.httpRequest", onError: "continueRegularOutput", parameters: { password } },
    ],
    connections: { Start: { main: [[{ node: "Login", type: "main", index: 0 }]] } },
  });
  assert.ok(codes(mk("hunter2-example")).includes("hardcoded-password"));
  assert.ok(!codes(mk("={{ $env.DEMO_PASSWORD }}")).includes("hardcoded-password"));
});

test("unbalanced expression braces are an error", () => {
  const r = auditWorkflow({
    nodes: [
      { name: "Start", type: "n8n-nodes-base.manualTrigger" },
      { name: "Greet", type: "n8n-nodes-base.set", parameters: { value: "={{ $json.name }" } },
    ],
    connections: { Start: { main: [[{ node: "Greet", type: "main", index: 0 }]] } },
  });
  assert.ok(codes(r).includes("unbalanced-expression"));
});

test("cycle is detected and named", () => {
  const r = auditWorkflow({
    nodes: [
      { name: "Start", type: "n8n-nodes-base.manualTrigger" },
      { name: "A", type: "n8n-nodes-base.code" },
      { name: "B", type: "n8n-nodes-base.code" },
    ],
    connections: {
      Start: { main: [[{ node: "A", type: "main", index: 0 }]] },
      A: { main: [[{ node: "B", type: "main", index: 0 }]] },
      B: { main: [[{ node: "A", type: "main", index: 0 }]] },
    },
  });
  const cyc = r.issues.find((i) => i.code === "cycle");
  assert.ok(cyc && cyc.message.includes("A -> B -> A"));
});

test("edgesOf flattens branches", () => {
  const edges = edgesOf(load("good-workflow.json"));
  assert.equal(edges.length, 3);
  assert.ok(edges.some((e) => e.from === "Every morning 9am" && e.to === "Fetch today's bookings"));
});

test("markdown report carries score and fixes", () => {
  const md = toMarkdown(auditWorkflow(load("broken-workflow.json")));
  assert.match(md, /Score: \d+\/100/);
  assert.match(md, /Fix:/);
});
