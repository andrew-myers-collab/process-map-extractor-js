"use strict";
// Rule tests: each rule ID fires and does not fire.
const test = require("node:test");
const assert = require("node:assert/strict");
const { checkPage, checkGraph } = require("../src/checks");
const { findLinks, partnerCounts } = require("../src/links");

const node = (id, text, kind = "process") => ({ id, text, kind });
const edge = (id, from, to, label = "") => ({ id, from, to, label });
const pg = (nodes, edges, name = "P") => ({ name, index: 1, nodes, edges });
const codes = (found) => found.map((f) => f.message.slice(0, 6));

// A clean page: Start -> Work -> End.
const clean = () => pg([node("1", "Start", "terminator"), node("2", "Work"), node("3", "End", "terminator")], [edge("4", "1", "2"), edge("5", "2", "3")]);

test("a clean page has no findings", () => {
  assert.deepEqual(checkPage(clean()), []);
});

test("MAP001 fires for empty text and not for text", () => {
  const p = clean();
  p.nodes[1].text = "  ";
  const found = checkPage(p);
  assert.deepEqual(found, [{ page: "P", id: "2", message: "MAP001 node has empty text" }]);
  assert.ok(!codes(checkPage(clean())).includes("MAP001"));
});

test("MAP002 names the missing side", () => {
  const msg = (from, to) => checkPage(pg(clean().nodes, [edge("4", "1", "2"), edge("5", "2", "3"), edge("9", from, to)])).filter((f) => f.id === "9")[0].message;
  assert.equal(msg(null, "1"), "MAP002 connector has no source");
  assert.equal(msg("1", null), "MAP002 connector has no target");
  assert.equal(msg(null, null), "MAP002 connector has no source and target");
  assert.ok(!codes(checkPage(clean())).includes("MAP002"));
});

test("MAP003 fires once per group, ignoring case and spaces", () => {
  const p = pg([node("1", "Start", "terminator"), node("2", "Review"), node("3", "re view"), node("4", "REVIEW")], []);
  const found = checkPage(p).filter((f) => f.message.startsWith("MAP003"));
  assert.deepEqual(found, [{ page: "P", id: "2", message: "MAP003 nodes 2, 3, 4 have the same text: 'Review'" }]);
  assert.ok(!codes(checkPage(clean())).includes("MAP003"));
});

test("MAP003 shows the text with the repr rules of Python", () => {
  const p = pg([node("1", "it's"), node("2", "it's")], []);
  assert.ok(checkPage(p).some((f) => f.message === 'MAP003 nodes 1, 2 have the same text: "it\'s"'));
  const q = pg([node("1", "a\nb"), node("2", "a\nb")], []);
  assert.ok(checkPage(q).some((f) => f.message === "MAP003 nodes 1, 2 have the same text: 'a\\nb'"));
});

test("MAP004 fires for a decision with fewer than two exits", () => {
  const d = pg([node("1", "Start", "terminator"), node("2", "Ok?", "decision"), node("3", "End", "terminator")], [edge("4", "1", "2"), edge("5", "2", "3", "Yes")]);
  assert.ok(checkPage(d).some((f) => f.message === "MAP004 decision has 1 exit(s), needs 2 or more"));
  d.edges.push(edge("6", "2", "3", "No"));
  assert.ok(!codes(checkPage(d)).includes("MAP004"));
});

test("MAP005 fires for a node without edges, but not for a terminator", () => {
  const p = clean();
  p.nodes.push(node("9", "Island"), node("10", "Lonely end", "terminator"));
  const found = checkPage(p).filter((f) => f.message.startsWith("MAP005"));
  assert.deepEqual(found, [{ page: "P", id: "9", message: "MAP005 node has no connectors" }]);
});

test("MAP006 fires for no terminator and for a closed loop", () => {
  const noTerm = pg([node("1", "A"), node("2", "B")], [edge("3", "1", "2")]);
  assert.ok(checkPage(noTerm).some((f) => f.id === "-" && f.message === "MAP006 page has no terminator node"));
  const loop = pg([node("1", "Start", "terminator"), node("2", "B")], [edge("3", "1", "2"), edge("4", "2", "1")]);
  assert.ok(checkPage(loop).some((f) => f.message === "MAP006 page has no start node and no end node (every node is in a loop)"));
  assert.ok(!codes(checkPage(clean())).includes("MAP006"));
});

test("MAP007 fires for an unlabeled exit of a decision with two or more exits", () => {
  const d = pg(
    [node("1", "Start", "terminator"), node("2", "Ok?", "decision"), node("3", "End", "terminator"), node("4", "Fix")],
    [edge("5", "1", "2"), edge("6", "2", "3", "Yes"), edge("7", "2", "4"), edge("8", "4", "3")],
  );
  const found = checkPage(d).filter((f) => f.message.startsWith("MAP007"));
  assert.deepEqual(found, [{ page: "P", id: "7", message: "MAP007 exit of decision 2 has no label" }]);
  d.edges[2].label = "No";
  assert.ok(!codes(checkPage(d)).includes("MAP007"));
});

test("MAP007 does not fire for a decision with one exit", () => {
  const d = pg([node("1", "Start", "terminator"), node("2", "Ok?", "decision"), node("3", "End", "terminator")], [edge("4", "1", "2"), edge("5", "2", "3")]);
  assert.ok(!codes(checkPage(d)).includes("MAP007"));
});

test("MAP008 fires for zero and two partners, not for one", () => {
  const p = pg([node("1", "Start", "terminator"), node("2", "To B", "offpage"), node("3", "End", "terminator")], [edge("4", "1", "2"), edge("5", "2", "3")]);
  const none = checkPage(p, partnerCounts([]));
  assert.ok(none.some((f) => f.message === "MAP008 off-page reference has no partner"));
  const one = partnerCounts([{ from_page: "P", from_id: "2", to_page: "Q", to_id: "1" }]);
  assert.ok(!codes(checkPage(p, one)).includes("MAP008"));
  const two = partnerCounts([
    { from_page: "P", from_id: "2", to_page: "Q", to_id: "1" },
    { from_page: "P", from_id: "2", to_page: "R", to_id: "1" },
  ]);
  assert.ok(checkPage(p, two).some((f) => f.message === "MAP008 off-page reference has 2 partners"));
});

test("MAP008 does not run without --links, and a linked node skips MAP005", () => {
  const p = pg([node("1", "Start", "terminator"), node("2", "Ref", "offpage")], [edge("3", "1", "2")]);
  assert.ok(!codes(checkPage(p)).includes("MAP008"));
  const lone = pg([node("1", "Start", "terminator"), node("2", "Ref", "offpage")], []);
  assert.ok(codes(checkPage(lone)).includes("MAP005"));
  const linked = partnerCounts([{ from_page: "P", from_id: "2", to_page: "Q", to_id: "1" }]);
  assert.ok(!codes(checkPage(lone, linked)).includes("MAP005"));
});

test("findings sort by rule ID, then by numeric shape ID", () => {
  const p = pg([node("10", "", "process"), node("9", "", "process"), node("2", "", "process")], []);
  const ids = checkPage(p).filter((f) => f.message.startsWith("MAP001")).map((f) => f.id);
  assert.deepEqual(ids, ["2", "9", "10"]);
});

test("checkGraph lists the pages in order and runs MAP008 only with links", () => {
  const graph = { pages: [clean(), pg([node("1", "X", "offpage")], [], "Q")], links: [] };
  assert.ok(!checkGraph(graph, false).some((f) => f.message.startsWith("MAP008")));
  assert.ok(checkGraph(graph, true).some((f) => f.message.startsWith("MAP008") && f.page === "Q"));
});

test("findLinks pairs by equal text, once for each pair", () => {
  const pages = [
    { name: "A", index: 1, nodes: [node("1", "Go  Next", "offpage")], edges: [] },
    { name: "B", index: 2, nodes: [node("1", "go next", "offpage")], edges: [] },
  ];
  const shapes = [[{ id: "1", hyperlinks: [] }], [{ id: "1", hyperlinks: [] }]];
  // One link for each pair of shapes. The first shape in page order is the source.
  assert.deepEqual(findLinks(pages, shapes), [{ from_page: "A", from_id: "1", to_page: "B", to_id: "1", text: "Go  Next" }]);
});
