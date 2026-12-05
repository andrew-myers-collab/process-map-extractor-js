"use strict";
// Shared test helpers: run the CLI in process, write zips, and build small .vsdx files.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
const { main } = require("../src/cli");
const { crc32 } = require("../src/zip");

const ROOT = path.join(__dirname, "..");
const NS = "http://schemas.microsoft.com/office/visio/2012/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG_RELS = "http://schemas.openxmlformats.org/package/2006/relationships";
const VISIO_REL = "http://schemas.microsoft.com/visio/2010/relationships";

// Run the command line. Return {code, out, err}.
function run(...argv) {
  let out = "";
  let err = "";
  const code = main(argv.map(String), { out: (t) => (out += t), err: (t) => (err += t) });
  return { code, out, err };
}

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "pme-"));
}

// Write a zip from {name: string or Buffer}. method 8 = deflate, 0 = stored.
function makeZip(parts, method = 8) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of Object.entries(parts)) {
    const data = Buffer.from(content);
    const packed = method === 8 ? zlib.deflateRawSync(data) : data;
    const nameBuf = Buffer.from(name, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, packed);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(20, 4);
    dir.writeUInt16LE(20, 6);
    dir.writeUInt16LE(0x800, 8);
    dir.writeUInt16LE(method, 10);
    dir.writeUInt32LE(crc32(data), 16);
    dir.writeUInt32LE(packed.length, 20);
    dir.writeUInt32LE(data.length, 24);
    dir.writeUInt16LE(nameBuf.length, 28);
    dir.writeUInt32LE(offset, 42);
    central.push(dir, nameBuf);
    offset += 30 + nameBuf.length + packed.length;
  }
  const dirBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(parts).length, 8);
  end.writeUInt16LE(Object.keys(parts).length, 10);
  end.writeUInt32LE(dirBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dirBuf, end]);
}

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// Master ids used by the samples.
const PROCESS = "2";
const DECISION = "3";
const TERM = "4";
const CONN = "5";
const OFFPAGE = "6";
const GATE = "7";
const MASTERS = [[PROCESS, "Process"], [DECISION, "Decision"], [TERM, "Terminator"], [CONN, "Dynamic connector"]];
const MASTERS_V2 = [...MASTERS, [OFFPAGE, "Off-page reference"], [GATE, "Approval gate"]];

// A shape with cell sections first (as Visio writes them), then text.
function shape(id, master, text, cells = "", inner = "") {
  const body = text ? `<Text><cp IX="0"/>${esc(text)}</Text>` : "";
  return `<Shape ID="${id}" NameU="Sheet.${id}" Type="Shape" Master="${master}">${cells}${body}${inner}</Shape>`;
}

function group(id, inner) {
  return `<Shape ID="${id}" NameU="Sheet.${id}" Type="Group"><Shapes>${inner}</Shapes></Shape>`;
}

function connectsXml(edgeId, src, dst) {
  let out = "";
  if (src) out += `<Connect FromSheet="${edgeId}" FromCell="BeginX" FromPart="9" ToSheet="${src}" ToCell="PinX" ToPart="3"/>`;
  if (dst) out += `<Connect FromSheet="${edgeId}" FromCell="EndX" FromPart="12" ToSheet="${dst}" ToCell="PinX" ToPart="3"/>`;
  return out;
}

// shapes: xml text. edges: [id, src, dst, label].
function page(shapes, edges = []) {
  let connects = "";
  for (const [eid, src, dst, label] of edges) {
    shapes += shape(eid, CONN, label);
    connects += connectsXml(eid, src, dst);
  }
  return `<?xml version="1.0" encoding="utf-8"?><PageContents xmlns="${NS}" xmlns:r="${R}"><Shapes>${shapes}</Shapes><Connects>${connects}</Connects></PageContents>`;
}

function propSection(rows) {
  const body = rows.map(([n, v, label]) => `<Row N="${n}"><Cell N="Value" V="${esc(v)}"/><Cell N="Label" V="${esc(label)}"/></Row>`).join("");
  return `<Section N="Property">${body}</Section>`;
}

function linkSection(rows) {
  const body = rows
    .map(([a, sa, d], i) => `<Row N="Hyperlink${i + 1}"><Cell N="Address" V="${esc(a)}"/><Cell N="SubAddress" V="${esc(sa)}"/><Cell N="Description" V="${esc(d)}"/></Row>`)
    .join("");
  return `<Section N="Hyperlink">${body}</Section>`;
}

function relsXml(items) {
  const rows = items.map(([i, t, g]) => `<Relationship Id="${i}" Type="${t}" Target="${g}"/>`).join("");
  return `<?xml version="1.0" encoding="utf-8"?><Relationships xmlns="${PKG_RELS}">${rows}</Relationships>`;
}

// The parts of a .vsdx file. pages: [[name, xml]].
function vsdxParts(pages, masters = MASTERS_V2) {
  const parts = {
    "[Content_Types].xml": '<?xml version="1.0" encoding="utf-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
    "_rels/.rels": relsXml([["rId1", `${VISIO_REL}/document`, "visio/document.xml"]]),
    "visio/document.xml": `<?xml version="1.0" encoding="utf-8"?><VisioDocument xmlns="${NS}"/>`,
    "visio/_rels/document.xml.rels": relsXml([
      ["rId1", `${VISIO_REL}/pages`, "pages/pages.xml"],
      ["rId2", `${VISIO_REL}/masters`, "masters/masters.xml"],
    ]),
    "visio/masters/masters.xml": `<?xml version="1.0" encoding="utf-8"?><Masters xmlns="${NS}">${masters.map(([i, m]) => `<Master ID="${i}" NameU="${m}" Name="${m}"/>`).join("")}</Masters>`,
    "visio/pages/pages.xml": `<?xml version="1.0" encoding="utf-8"?><Pages xmlns="${NS}" xmlns:r="${R}">${pages
      .map(([name], i) => `<Page ID="${i + 1}" Name="${esc(name)}" NameU="${esc(name)}"><Rel r:id="rId${i + 1}"/></Page>`)
      .join("")}</Pages>`,
    "visio/pages/_rels/pages.xml.rels": relsXml(pages.map((_, i) => [`rId${i + 1}`, `${VISIO_REL}/page`, `page${i + 1}.xml`])),
  };
  pages.forEach(([, xml], i) => (parts[`visio/pages/page${i + 1}.xml`] = xml));
  return parts;
}

// Write a .vsdx file into dir and return its path.
function writeVsdx(dir, pages, masters = MASTERS_V2, name = "t.vsdx") {
  const file = path.join(dir, name);
  fs.writeFileSync(file, makeZip(vsdxParts(pages, masters)));
  return file;
}

module.exports = {
  ROOT, run, tempDir, makeZip, vsdxParts, writeVsdx, shape, group, page, propSection, linkSection, relsXml,
  PROCESS, DECISION, TERM, CONN, OFFPAGE, GATE, MASTERS, MASTERS_V2, NS, R, VISIO_REL,
};
