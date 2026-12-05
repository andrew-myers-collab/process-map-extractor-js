"use strict";
// Checks for common drawing mistakes (MAP001 to MAP008).
const { partnerCounts, partnerKey } = require("./links");
const { cmpId, pyRepr, squash } = require("./pyfmt");

// Return the findings of one page. partners is a Map set only with --links.
function checkPage(page, partners = null) {
  const { nodes, edges, name } = page;
  const found = [];
  const add = (code, id, text) => found.push({ page: name, id, message: `${code} ${text}` });

  const outgoing = new Map(nodes.map((n) => [n.id, []]));
  const hasIn = new Set();
  const hasOut = new Set();
  for (const e of edges) {
    if (e.from !== null) {
      if (!outgoing.has(e.from)) outgoing.set(e.from, []);
      outgoing.get(e.from).push(e);
      hasOut.add(e.from);
    }
    if (e.to !== null) hasIn.add(e.to);
  }
  const exitsOf = (id) => outgoing.get(id) || [];

  for (const n of nodes) if (!n.text.trim()) add("MAP001", n.id, "node has empty text");
  for (const e of edges) {
    if (e.from !== null && e.to !== null) continue;
    const side = e.from === null && e.to === null ? "source and target" : e.from === null ? "source" : "target";
    add("MAP002", e.id, `connector has no ${side}`);
  }
  const same = new Map();
  for (const n of nodes) {
    const key = squash(n.text);
    if (key) same.set(key, [...(same.get(key) || []), n]);
  }
  for (const group of same.values()) {
    if (group.length > 1) {
      add("MAP003", group[0].id, `nodes ${group.map((n) => n.id).join(", ")} have the same text: ${pyRepr(group[0].text)}`);
    }
  }
  for (const n of nodes) {
    if (n.kind === "decision" && exitsOf(n.id).length < 2) {
      add("MAP004", n.id, `decision has ${exitsOf(n.id).length} exit(s), needs 2 or more`);
    }
  }
  const linked = (n) => partners !== null && (partners.get(partnerKey(name, n.id)) || 0) > 0;
  for (const n of nodes) {
    if (n.kind !== "terminator" && !hasIn.has(n.id) && !hasOut.has(n.id) && !linked(n)) {
      add("MAP005", n.id, "node has no connectors");
    }
  }
  if (!nodes.some((n) => n.kind === "terminator")) {
    add("MAP006", "-", "page has no terminator node");
  } else if (nodes.every((n) => hasIn.has(n.id) && hasOut.has(n.id))) {
    add("MAP006", "-", "page has no start node and no end node (every node is in a loop)");
  }
  for (const n of nodes) {
    const exits = exitsOf(n.id);
    if (n.kind === "decision" && exits.length >= 2) {
      for (const e of exits) if (!e.label.trim()) add("MAP007", e.id, `exit of decision ${n.id} has no label`);
    }
  }
  if (partners !== null) {
    for (const n of nodes) {
      const count = partners.get(partnerKey(name, n.id)) || 0;
      if (n.kind === "offpage" && count !== 1) add("MAP008", n.id, `off-page reference has ${count === 0 ? "no partner" : `${count} partners`}`);
    }
  }
  // Sort by rule ID, then by shape ID. The sort is stable.
  return found.sort((a, b) => (a.message.slice(0, 6) < b.message.slice(0, 6) ? -1 : a.message.slice(0, 6) > b.message.slice(0, 6) ? 1 : cmpId(a.id, b.id)));
}

// Return the findings of all pages, in page order.
// links: also run MAP008. The graph needs a "links" key (load it with links on).
function checkGraph(graph, links = false) {
  const partners = links ? partnerCounts(graph.links || []) : null;
  return graph.pages.flatMap((page) => checkPage(page, partners));
}

module.exports = { checkPage, checkGraph };
