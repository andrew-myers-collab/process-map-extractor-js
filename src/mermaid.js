"use strict";
// Render one page graph as a Mermaid flowchart.
const { cmpId } = require("./pyfmt");

// kind -> [open, close] around the quoted text
const SHAPES = {
  process: ['["', '"]'],
  decision: ['{"', '"}'],
  terminator: ['(["', '"])'],
  document: ['>"', '"]'],
  data: ['[/"', '"/]'],
  subprocess: ['[["', '"]]'],
  offpage: ['(("', '"))'],
};

const escape = (text) => text.replaceAll('"', "#quot;").replaceAll("\n", "<br/>");

function nodeLine(node) {
  const [left, right] = SHAPES[node.kind] || SHAPES.process;
  return `n${node.id}${left}${escape(node.text)}${right}`;
}

function edgeLine(edge) {
  const [a, b] = [`n${edge.from}`, `n${edge.to}`];
  return edge.label ? `${a} -->|"${escape(edge.label)}"| ${b}` : `${a} --> ${b}`;
}

// Return a fenced mermaid block. Skip edges with a missing end.
function render(page, direction = "TD") {
  const ids = new Set(page.nodes.map((n) => n.id));
  const nodes = [...page.nodes].sort((a, b) => cmpId(a.id, b.id));
  const edges = [...page.edges].sort((a, b) => cmpId(a.id, b.id));
  const lines = ["```mermaid", `flowchart ${direction}`];
  lines.push(...nodes.map((n) => "    " + nodeLine(n)));
  lines.push(...edges.filter((e) => ids.has(e.from) && ids.has(e.to)).map((e) => "    " + edgeLine(e)));
  lines.push("```");
  return lines.join("\n") + "\n";
}

module.exports = { render, escape };
