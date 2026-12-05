"use strict";
// Turn shapes and Connect rows into nodes and edges.
const { KindResolver } = require("./kinds");
const { findLinks } = require("./links");
const { openPackage } = require("./vsdx");
const { parsePage } = require("./pages");
const { cmpId } = require("./pyfmt");

const DEFAULT_OPTIONS = { kindRules: [], groupDepth: 1, attach: "outer", links: false, data: false };

// Return {nodes, edges} as lists of plain objects, sorted by numeric id.
// attach: where a connector to a group child points. "outer" is the top-level
// group. "nearest-text" is the nearest shape with text, else the top-level group.
function buildPage(shapes, connects, attach = "outer", data = false) {
  const byId = new Map(shapes.map((s) => [s.id, s])); // the last shape wins on a duplicate id

  function top(id) {
    const seen = new Set();
    while (byId.has(id) && byId.get(id).parent && !seen.has(id)) {
      seen.add(id);
      id = byId.get(id).parent;
    }
    return id;
  }

  function remap(id) {
    if (attach === "nearest-text") {
      const seen = new Set();
      let cur = id;
      while (byId.has(cur) && !seen.has(cur)) {
        seen.add(cur);
        if (byId.get(cur).text) return cur;
        cur = byId.get(cur).parent;
      }
    }
    return top(id);
  }

  const edgeIds = new Set(shapes.filter((s) => s.kind === "edge").map((s) => s.id));
  for (const c of connects) if (c.fromCell === "BeginX" || c.fromCell === "EndX") edgeIds.add(c.fromSheet);
  const connected = new Set(connects.map((c) => remap(c.toSheet)));
  const nodes = shapes
    .filter((s) => !edgeIds.has(s.id) && (s.text || connected.has(s.id)))
    .map((s) => ({ id: s.id, text: s.text, kind: s.kind }));
  if (data) {
    for (const n of nodes) {
      const own = byId.get(n.id);
      n.data = new Map(own.data);
      n.hyperlinks = own.hyperlinks.map((h) => ({ ...h }));
    }
  }
  const nodeIds = new Set(nodes.map((n) => n.id));

  function end(edgeId, cell) {
    const c = connects.find((x) => x.fromSheet === edgeId && x.fromCell === cell);
    if (!c) return null;
    const target = remap(c.toSheet);
    return nodeIds.has(target) ? target : null;
  }

  const edges = shapes
    .filter((s) => edgeIds.has(s.id))
    .map((s) => ({ id: s.id, from: end(s.id, "BeginX"), to: end(s.id, "EndX"), label: s.text }));
  nodes.sort((a, b) => cmpId(a.id, b.id));
  edges.sort((a, b) => cmpId(a.id, b.id));
  return { nodes, edges };
}

// Read a .vsdx file and return the graph object.
function loadGraph(file, options = {}) {
  const opt = { ...DEFAULT_OPTIONS, ...options };
  const pkg = openPackage(file);
  const kinds = opt.kindRules.length || opt.links ? new KindResolver(pkg.masters, pkg.masterNames, opt.kindRules, opt.links) : null;
  const pages = [];
  const shapeLists = [];
  for (const page of pkg.pages) {
    const { shapes, connects } = parsePage(page.root, pkg.masters, kinds, opt.groupDepth);
    const { nodes, edges } = buildPage(shapes, connects, opt.attach, opt.data);
    pages.push({ name: page.name, index: page.index, nodes, edges });
    shapeLists.push(shapes);
  }
  const graph = { file: pkg.file, pages };
  if (opt.links) graph.links = findLinks(pages, shapeLists);
  return graph;
}

module.exports = { buildPage, loadGraph };
