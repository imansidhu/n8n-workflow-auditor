/**
 * n8n Workflow Auditor
 * --------------------
 * Static checks for an exported n8n workflow JSON, before it goes live:
 * broken connections, disconnected / dead-end nodes, missing triggers,
 * unauthenticated webhooks, hardcoded secrets, unbalanced expressions,
 * disabled nodes still wired in, and connection cycles.
 *
 * Zero dependencies. Runs in Node (require) and in the browser (window).
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.WorkflowAuditor = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var TRIGGER_HINTS = ["trigger", "webhook", "schedule", "cron", "manual"];
  var TERMINAL_HINTS = [
    "respondtowebhook", "sendemail", "gmail", "slack", "telegram",
    "whatsapp", "twilio", "noop", "stickynote",
  ];
  var DEFAULT_NAMES = [
    "http request", "set", "if", "switch", "code", "merge", "wait",
    "webhook", "schedule trigger", "manual trigger",
  ];
  var SECRET_PATTERNS = [
    { re: /bearer\s+[A-Za-z0-9._\-]{12,}/i, label: "Bearer token" },
    { re: /(api[_-]?key|access[_-]?token|client[_-]?secret)\s*[:=]\s*["']?[A-Za-z0-9._\-]{8,}/i, label: "API key / token" },
    { re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/, label: "private key" },
  ];

  function isTrigger(node) {
    var t = String(node.type || "").toLowerCase();
    return TRIGGER_HINTS.some(function (h) { return t.indexOf(h) !== -1; });
  }
  function isTerminal(node) {
    var t = String(node.type || "").toLowerCase().replace(/[^a-z]/g, "");
    return TERMINAL_HINTS.some(function (h) { return t.indexOf(h) !== -1; });
  }
  function isSticky(node) {
    return String(node.type || "").toLowerCase().indexOf("stickynote") !== -1;
  }

  /** Flatten n8n connections into [{from, to}] edges. */
  function edgesOf(workflow) {
    var edges = [];
    var connections = (workflow && workflow.connections) || {};
    Object.keys(connections).forEach(function (from) {
      var byType = connections[from] || {};
      Object.keys(byType).forEach(function (type) {
        (byType[type] || []).forEach(function (branch) {
          (branch || []).forEach(function (link) {
            if (link && link.node) edges.push({ from: from, to: link.node });
          });
        });
      });
    });
    return edges;
  }

  function findCycle(names, edges) {
    var adj = {};
    names.forEach(function (n) { adj[n] = []; });
    edges.forEach(function (e) { if (adj[e.from]) adj[e.from].push(e.to); });
    var state = {}; // 0 unvisited, 1 in stack, 2 done
    var cycle = null;
    function dfs(node, path) {
      if (cycle) return;
      state[node] = 1;
      path.push(node);
      (adj[node] || []).forEach(function (next) {
        if (cycle || !(next in adj)) return;
        if (state[next] === 1) {
          cycle = path.slice(path.indexOf(next)).concat(next);
        } else if (!state[next]) dfs(next, path);
      });
      path.pop();
      state[node] = 2;
    }
    names.forEach(function (n) { if (!state[n]) dfs(n, []); });
    return cycle;
  }

  function scanSecrets(node, add) {
    var params = node.parameters || {};
    var text = JSON.stringify(params);
    SECRET_PATTERNS.forEach(function (p) {
      if (p.re.test(text)) {
        add("error", "hardcoded-secret", node.name,
          "Possible hardcoded " + p.label + " in node parameters.",
          "Move it to n8n credentials or an environment variable; never export it in workflow JSON.");
      }
    });
    // A literal password field that is not an n8n expression {{ ... }}.
    (function walk(value, key) {
      if (!value || typeof value !== "object") {
        if (/password/i.test(key || "") && typeof value === "string" &&
            value.length > 0 && value.indexOf("{{") === -1) {
          add("error", "hardcoded-password", node.name,
            "Password field holds a literal value instead of a credential/expression.",
            "Use n8n credentials; keep passwords out of exported JSON.");
        }
        return;
      }
      Object.keys(value).forEach(function (k) { walk(value[k], k); });
    })(params, "");
  }

  function auditWorkflow(workflow) {
    var issues = [];
    function add(severity, code, node, message, fix) {
      issues.push({ severity: severity, code: code, node: node || null, message: message, fix: fix });
    }

    if (!workflow || typeof workflow !== "object" || !Array.isArray(workflow.nodes)) {
      add("error", "invalid-workflow", null,
        "Input is not an n8n workflow export (missing nodes array).",
        "Export the workflow from n8n (Download) and audit that JSON file.");
      return finish(workflow, [], [], issues);
    }

    var nodes = workflow.nodes;
    var names = nodes.map(function (n) { return n.name; }).filter(Boolean);
    var nameSet = {};
    names.forEach(function (n) { nameSet[n] = true; });
    var edges = edgesOf(workflow);

    // Identity / duplicates
    var seenNames = {}, seenIds = {};
    nodes.forEach(function (node) {
      if (!node.name) add("error", "missing-name", null, "A node has no name.", "Name every node; connections are keyed by name.");
      if (!node.type) add("error", "missing-type", node.name, "Node has no type.", "Re-add the node in n8n so its type is set.");
      if (node.name && seenNames[node.name]) {
        add("error", "duplicate-name", node.name, "Two nodes share this name; connections become ambiguous.", "Rename one of them.");
      }
      seenNames[node.name] = true;
      if (node.id && seenIds[node.id]) {
        add("warning", "duplicate-id", node.name, "Duplicate node id.", "Duplicate the workflow in n8n to regenerate ids.");
      }
      if (node.id) seenIds[node.id] = true;
      if (node.name && DEFAULT_NAMES.indexOf(node.name.toLowerCase()) !== -1) {
        add("info", "default-name", node.name,
          "Node still has its default name.",
          "Rename it to what it does (e.g. \"Fetch customer from CRM\") so the next person can read the flow.");
      }
    });

    // Connections
    edges.forEach(function (e) {
      if (!nameSet[e.from]) {
        add("error", "broken-connection", e.from,
          "Connections start from a node that does not exist.",
          "Reconnect or delete the stale connection in n8n.");
      }
      if (!nameSet[e.to]) {
        add("error", "broken-connection", e.from,
          "Node connects to \"" + e.to + "\", which does not exist.",
          "Point the connection at a real node or remove it.");
      }
    });

    var hasIn = {}, hasOut = {};
    edges.forEach(function (e) { hasOut[e.from] = true; hasIn[e.to] = true; });

    nodes.forEach(function (node) {
      if (isSticky(node)) return;
      if (nodes.length > 1 && !hasIn[node.name] && !hasOut[node.name]) {
        add("warning", "disconnected-node", node.name,
          "Node is not connected to anything; it will never run.",
          "Connect it into the flow or delete it.");
      } else if (hasIn[node.name] && !hasOut[node.name] && !isTerminal(node)) {
        add("warning", "dead-end", node.name,
          "Data flows into this node and stops; nothing uses its output.",
          "Connect its output onward, or end with a respond/send node if that is intended.");
      }
      if (node.disabled && (hasIn[node.name] || hasOut[node.name])) {
        add("warning", "disabled-in-flow", node.name,
          "Node is disabled but still wired into the flow; data passes through unchanged.",
          "Enable it, or remove it from the path so the flow reads honestly.");
      }
      // Webhook safety
      if (String(node.type || "").toLowerCase().indexOf("webhook") !== -1 &&
          !isSticky(node)) {
        var auth = node.parameters && node.parameters.authentication;
        if (!auth || auth === "none") {
          add("warning", "webhook-no-auth", node.name,
            "Webhook has no authentication; anyone who finds the URL can trigger it.",
            "Set Header Auth / Basic Auth on the webhook node.");
        }
      }
      // HTTP nodes with no error handling
      if (/httprequest/i.test(String(node.type || "")) &&
          !node.onError && !node.continueOnFail) {
        add("info", "http-no-error-handling", node.name,
          "HTTP request has no error handling; one failed call stops the whole run.",
          "Set On Error to continue / route to an error branch, and add retries for flaky APIs.");
      }
      // Unbalanced expressions
      var text = JSON.stringify(node.parameters || {});
      var opens = (text.match(/\{\{/g) || []).length;
      var closes = (text.match(/\}\}/g) || []).length;
      if (opens !== closes) {
        add("error", "unbalanced-expression", node.name,
          "Expression braces are unbalanced (" + opens + " opening, " + closes + " closing).",
          "Fix the {{ ... }} expression in this node.");
      }
      scanSecrets(node, add);
    });

    // Trigger presence
    if (nodes.length && !nodes.some(isTrigger)) {
      add("warning", "no-trigger", null,
        "Workflow has no trigger node; it can only be started manually or by another workflow.",
        "Add a Schedule, Webhook, or app trigger if it should run on its own.");
    }

    var cycle = findCycle(names, edges);
    if (cycle) {
      add("warning", "cycle", cycle[0],
        "Connection cycle detected: " + cycle.join(" -> ") + ".",
        "Loops are fine only with a clear exit condition; add an IF that can break out.");
    }

    return finish(workflow, nodes, edges, issues);
  }

  function finish(workflow, nodes, edges, issues) {
    var counts = { error: 0, warning: 0, info: 0 };
    issues.forEach(function (i) { counts[i.severity]++; });
    var score = Math.max(0, 100 - counts.error * 15 - counts.warning * 5 - counts.info * 1);
    var grade = score >= 90 ? "A" : score >= 75 ? "B" : score >= 60 ? "C" : score >= 40 ? "D" : "F";
    return {
      name: (workflow && workflow.name) || "Untitled workflow",
      nodeCount: nodes.length,
      edgeCount: edges.length,
      counts: counts,
      score: score,
      grade: grade,
      issues: issues,
    };
  }

  function toMarkdown(report) {
    var lines = [
      "# Audit: " + report.name,
      "",
      "**Score: " + report.score + "/100 (" + report.grade + ")** — " +
        report.nodeCount + " nodes, " + report.edgeCount + " connections, " +
        report.counts.error + " errors, " + report.counts.warning +
        " warnings, " + report.counts.info + " notes.",
      "",
    ];
    if (!report.issues.length) lines.push("No issues found. Ship it.");
    report.issues.forEach(function (i) {
      lines.push("- **[" + i.severity.toUpperCase() + "]** " +
        (i.node ? "`" + i.node + "` — " : "") + i.message +
        (i.fix ? " _Fix:_ " + i.fix : ""));
    });
    return lines.join("\n") + "\n";
  }

  return { auditWorkflow: auditWorkflow, toMarkdown: toMarkdown, edgesOf: edgesOf };
});
