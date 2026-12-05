"use strict";
// Open a .vsdx zip and follow its relationships to the page parts.
const fs = require("node:fs");
const path = require("node:path");
const { openZip, ZipError, TooLargeError } = require("./zip");
const { parseXml, XmlError } = require("./xml");

const R_ID = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id";
const DOC_SUFFIXES = ["/relationships/document", "/visio/2010/relationships/document"];
const PAGES_TYPE = "http://schemas.microsoft.com/visio/2010/relationships/pages";
const MASTERS_TYPE = "http://schemas.microsoft.com/visio/2010/relationships/masters";
const MAX_PART_BYTES = 64 * 1024 * 1024; // refuse zip bombs

// A file problem. The code is VSDX001, VSDX002 or VSDX003.
class VsdxError extends Error {
  constructor(code, message) {
    super(`${code}: ${message}`);
    this.code = code;
  }
}

function local(tag) {
  return tag.slice(tag.lastIndexOf("}") + 1);
}

function children(el, name) {
  return el.elements.filter((c) => local(c.tag) === name);
}

function findChild(el, name) {
  return children(el, name)[0] || null;
}

function relsName(part) {
  return path.posix.join(path.posix.dirname(part) === "." ? "" : path.posix.dirname(part), "_rels", path.posix.basename(part) + ".rels");
}

// Turn a relationship target into a zip part name.
function resolve(sourcePart, target) {
  if (target.startsWith("/")) return target.replace(/^\/+/, "");
  const dir = sourcePart.includes("/") ? sourcePart.slice(0, sourcePart.lastIndexOf("/")) : "";
  return path.posix.normalize(path.posix.join(dir, target));
}

// Return the bytes of one part. Throw VSDX002 if it is missing.
function readPart(zip, name) {
  let data;
  try {
    data = zip.read(name, MAX_PART_BYTES);
  } catch (err) {
    if (err instanceof TooLargeError) throw new VsdxError("VSDX001", `part is too large: ${name}`);
    if (err instanceof ZipError) throw new VsdxError("VSDX001", `cannot read part ${name}: ${err.message}`);
    throw err;
  }
  if (data === null) throw new VsdxError("VSDX002", `required part is missing: ${name}`);
  return data;
}

function readXml(zip, name) {
  const data = readPart(zip, name);
  try {
    return parseXml(data);
  } catch (err) {
    if (err instanceof XmlError) throw new VsdxError("VSDX003", `XML in ${name} does not parse: ${err.message}`);
    throw err;
  }
}

// Return [{id, type, target}] for one source part. "" means the package root.
function readRels(zip, sourcePart) {
  const root = readXml(zip, sourcePart === "" ? "_rels/.rels" : relsName(sourcePart));
  return children(root, "Relationship").map((r) => ({
    id: r.get("Id"),
    type: r.get("Type", ""),
    target: resolve(sourcePart, r.get("Target", "")),
  }));
}

function readMasters(root) {
  const masters = new Map(); // id -> name used for the built-in kind table
  const names = new Map(); // id -> [NameU, Name] used for user kind rules
  for (const m of children(root, "Master")) {
    const id = m.get("ID");
    if (id === null) continue;
    masters.set(id, m.get("NameU") || m.get("Name") || "");
    names.set(id, [m.get("NameU") || "", m.get("Name") || ""]);
  }
  return { masters, names };
}

function readPages(zip, pagesPart) {
  const root = readXml(zip, pagesPart);
  const rels = new Map(readRels(zip, pagesPart).map((r) => [r.id, r.target]));
  const pages = [];
  for (const el of children(root, "Page")) {
    const rel = findChild(el, "Rel");
    let rid = rel ? rel.get(R_ID) : null;
    if (rid === null && rel) {
      for (const [key, value] of rel.attrs) if (local(key) === "id") rid = value;
    }
    if (!rels.has(rid)) throw new VsdxError("VSDX002", `page ${el.get("Name")} has no page file`);
    const part = rels.get(rid);
    const name = el.get("Name") || el.get("NameU") || "";
    pages.push({ id: el.get("ID", ""), name, index: pages.length + 1, part, root: readXml(zip, part) });
  }
  if (pages.length === 0) throw new VsdxError("VSDX002", `no pages in ${pagesPart}`);
  return pages;
}

function fileName(file) {
  return path.posix.basename(String(file).replace(/\\/g, "/"));
}

// Read the document, masters and all page parts of a .vsdx file.
function openPackage(file) {
  let zip;
  try {
    zip = openZip(fs.readFileSync(file));
  } catch (err) {
    if (err instanceof ZipError) throw new VsdxError("VSDX001", `not a readable zip file: ${err.message}`);
    if (err.code) throw new VsdxError("VSDX001", `not a readable zip file: ${err.code}: ${file}`);
    throw err;
  }
  if (!zip.has("[Content_Types].xml")) throw new VsdxError("VSDX001", "[Content_Types].xml is missing");
  const docRel = readRels(zip, "").find((r) => DOC_SUFFIXES.some((s) => r.type.endsWith(s)));
  if (!docRel) throw new VsdxError("VSDX002", "no document relationship in _rels/.rels");
  const doc = docRel.target;
  if (!zip.has(doc)) throw new VsdxError("VSDX002", `required part is missing: ${doc}`);
  const docRels = readRels(zip, doc);
  const pagesRel = docRels.find((r) => r.type === PAGES_TYPE);
  if (!pagesRel) throw new VsdxError("VSDX002", "no pages relationship in the document");
  const mastersRel = docRels.find((r) => r.type === MASTERS_TYPE);
  let masters = { masters: new Map(), names: new Map() };
  if (mastersRel && zip.has(mastersRel.target)) masters = readMasters(readXml(zip, mastersRel.target));
  return {
    file: fileName(file),
    masters: masters.masters,
    masterNames: masters.names,
    pages: readPages(zip, pagesRel.target),
  };
}

module.exports = { openPackage, VsdxError, children, findChild, local, MAX_PART_BYTES };
