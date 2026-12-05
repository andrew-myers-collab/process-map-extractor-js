"use strict";
// Read shapes and connects from one page part.
const { children, findChild } = require("./vsdx");
const { cmpStr } = require("./pyfmt");

// Order matters: the first rule that matches wins.
const KIND_RULES = [
  [["decision"], "decision"],
  [["terminator", "start", "end"], "terminator"],
  [["document"], "document"],
  [["data"], "data"],
  [["subprocess", "predefined"], "subprocess"],
  [["connector"], "edge"], // also covers "dynamic connector"
];

function kindFromMaster(masterName) {
  const name = (masterName || "").toLowerCase();
  const rule = KIND_RULES.find(([words]) => words.some((w) => name.includes(w)));
  return rule ? rule[1] : "process";
}

// Collapse spaces in each line. Keep line breaks as newlines.
function cleanText(text) {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => line.split(/\s+/).filter(Boolean).join(" "))
    .join("\n");
}

function shapeText(el) {
  const text = findChild(el, "Text");
  // cp, pp and tp markers are empty elements, so only real text counts.
  return text ? cleanText(text.text()) : "";
}

// Return [rowName, Map(cell name -> V)] for each row of a named Section of a shape.
function sectionRows(el, section) {
  const rows = [];
  for (const sec of children(el, "Section").filter((s) => s.get("N") === section)) {
    for (const row of children(sec, "Row")) {
      const cells = new Map();
      for (const c of children(row, "Cell")) if (c.get("N")) cells.set(c.get("N"), c.get("V", ""));
      rows.push([row.get("N") || row.get("IX") || "", cells]);
    }
  }
  return rows;
}

// Read Property rows. The key is the Label cell when set, else the row name.
function shapeData(el) {
  const data = new Map();
  for (const [name, cells] of sectionRows(el, "Property")) {
    let key = cells.get("Label") || name;
    if (data.has(key)) key = name; // two labels are equal: fall back to the row name
    data.set(key, cells.get("Value") ?? "");
  }
  return new Map([...data.entries()].sort((a, b) => cmpStr(a[0], b[0])));
}

function shapeLinks(el) {
  return sectionRows(el, "Hyperlink").map(([, cells]) => ({
    address: cells.get("Address") ?? "",
    subaddress: cells.get("SubAddress") ?? "",
    description: cells.get("Description") ?? "",
  }));
}

// Return {shapes, connects}. Scan groups down to `depth` levels.
// kinds is an optional KindResolver. Without it, the built-in table applies.
function parsePage(root, masters, kinds, depth) {
  const shapes = [];

  function add(el, parent, level) {
    const id = el.get("ID");
    if (id === null) return;
    const isGroup = el.get("Type") === "Group";
    const kind = kinds ? kinds.kind(el.get("Master")) : kindFromMaster(masters.get(el.get("Master")) ?? "");
    shapes.push({ id, text: shapeText(el), kind, isGroup, parent, data: shapeData(el), hyperlinks: shapeLinks(el) });
    const inner = findChild(el, "Shapes");
    if (isGroup && level < depth && inner) {
      for (const child of children(inner, "Shape")) add(child, id, level + 1);
    }
  }

  const top = findChild(root, "Shapes");
  if (top) for (const el of children(top, "Shape")) add(el, null, 0);
  const box = findChild(root, "Connects");
  const connects = box
    ? children(box, "Connect").map((c) => ({
        fromSheet: c.get("FromSheet"),
        fromCell: c.get("FromCell"),
        toSheet: c.get("ToSheet"),
        toCell: c.get("ToCell"),
      }))
    : [];
  return { shapes, connects };
}

module.exports = { parsePage, kindFromMaster, cleanText };
