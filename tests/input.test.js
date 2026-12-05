"use strict";
// Input tests: bad files, bad options, and bad kind maps give exit code 2.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { run, tempDir, makeZip, vsdxParts, writeVsdx, shape, page, ROOT, TERM } = require("./helpers");

const dir = tempDir();
const sample = (name) => path.join(ROOT, "samples", name);
const good = sample("good_flow.vsdx");
const write = (name, content) => {
  const f = path.join(dir, name);
  fs.writeFileSync(f, content);
  return f;
};

test("a missing file gives exit 2 and VSDX001", () => {
  const r = run("check", path.join(dir, "missing.vsdx"));
  assert.equal(r.code, 2);
  assert.ok(r.err.startsWith("VSDX001"));
  assert.equal(r.out, "");
});

test("an empty file gives exit 2 and VSDX001", () => {
  const r = run("extract", write("empty.vsdx", ""));
  assert.equal(r.code, 2);
  assert.ok(r.err.startsWith("VSDX001"));
});

test("a text file gives exit 2 and VSDX001 on every command", () => {
  for (const cmd of ["extract", "mermaid", "check"]) assert.equal(run(cmd, sample("bad.vsdx")).code, 2, cmd);
});

test("a bad group depth gives exit 2", () => {
  for (const v of ["0", "17", "-1"]) {
    const r = run("check", good, "--group-depth", v);
    assert.equal(r.code, 2, v);
    assert.equal(r.err, "group depth must be from 1 to 16\n");
  }
  assert.equal(run("check", good, "--group-depth", "16").code, 0);
});

test("a non-numeric group depth is a usage error with exit 2", () => {
  const r = run("check", good, "--group-depth", "two");
  assert.equal(r.code, 2);
  assert.match(r.err, /invalid int value/);
});

test("a wrong option, a wrong choice, or a wrong command gives exit 2", () => {
  assert.equal(run("check", good, "--nope").code, 2);
  assert.equal(run("check", good, "--attach", "inner").code, 2);
  assert.equal(run("mermaid", good, "--direction", "BT").code, 2);
  assert.equal(run("check", good, "--page", "1").code, 2); // check has no --page
  assert.equal(run("mermaid", good, "--data").code, 2); // only extract has --data
  assert.equal(run("explode", good).code, 2);
  assert.equal(run().code, 2);
});

test("a missing file argument or a missing option value gives exit 2", () => {
  assert.equal(run("check").code, 2);
  assert.equal(run("extract", good, "--page").code, 2);
  assert.equal(run("check", good, "extra.vsdx").code, 2);
});

test("an option with = and a unique prefix both work", () => {
  assert.equal(run("mermaid", good, "--direction=LR").code, 0);
  assert.equal(run("mermaid", good, "--dir", "LR").code, 0);
});

test("the help option prints usage and gives exit 0", () => {
  const r = run("--help");
  assert.equal(r.code, 0);
  assert.match(r.out, /usage: process-map-extractor/);
});

test("an unknown page gives exit 2 and lists the page names", () => {
  const r = run("extract", good, "--page", "ship"); // the name is case sensitive
  assert.equal(r.code, 2);
  assert.equal(r.err, "page 'ship' not found. Pages: Receive Order, Ship\n");
  assert.equal(run("mermaid", good, "--page", "3").code, 2);
  assert.equal(run("mermaid", good, "--page", "0").code, 2);
});

test("a page selector works by name and by 1-based index", () => {
  const byName = JSON.parse(run("extract", good, "--page", "Ship").out);
  const byIndex = JSON.parse(run("extract", good, "--page", "2").out);
  assert.deepEqual(byName, byIndex);
  assert.deepEqual(byName.pages.map((p) => [p.name, p.index]), [["Ship", 2]]);
});

test("a page named like a number wins over the index", () => {
  const file = writeVsdx(dir, [["One", page(shape("1", TERM, "A"))], ["1", page(shape("1", TERM, "B"))]]);
  const pages = JSON.parse(run("extract", file, "--page", "1").out).pages;
  assert.equal(pages[0].index, 2);
});

test("--out writes the file and prints nothing", () => {
  const target = path.join(dir, "graph.json");
  const r = run("extract", good, "--out", target);
  assert.deepEqual([r.code, r.out], [0, ""]);
  const data = JSON.parse(fs.readFileSync(target, "utf8"));
  assert.equal(data.file, "good_flow.vsdx");
  assert.deepEqual(data.pages.map((p) => p.nodes.length), [7, 3]);
});

test("--out to a folder that does not exist gives exit 2", () => {
  const r = run("mermaid", good, "--out", path.join(dir, "no", "such", "map.md"));
  assert.equal(r.code, 2);
  assert.ok(r.err.startsWith("cannot write output"));
});

test("a zip without [Content_Types].xml gives VSDX001", () => {
  const parts = vsdxParts([["P", page("")]]);
  delete parts["[Content_Types].xml"];
  const r = run("check", write("noct.vsdx", makeZip(parts)));
  assert.equal(r.code, 2);
  assert.match(r.err, /^VSDX001: \[Content_Types\]\.xml is missing/);
});

test("a missing page part gives VSDX002", () => {
  const parts = vsdxParts([["P", page("")]]);
  delete parts["visio/pages/page1.xml"];
  const r = run("check", write("nopage.vsdx", makeZip(parts)));
  assert.equal(r.code, 2);
  assert.match(r.err, /^VSDX002: required part is missing: visio\/pages\/page1\.xml/);
});

test("a missing document relationship gives VSDX002", () => {
  const parts = vsdxParts([["P", page("")]]);
  parts["_rels/.rels"] = '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>';
  assert.match(run("check", write("nodoc.vsdx", makeZip(parts))).err, /^VSDX002: no document relationship/);
});

test("XML that does not parse gives VSDX003", () => {
  const parts = vsdxParts([["P", page("")]]);
  parts["visio/pages/page1.xml"] = "<PageContents><Shapes></PageContents>";
  const r = run("check", write("badxml.vsdx", makeZip(parts)));
  assert.equal(r.code, 2);
  assert.match(r.err, /^VSDX003: XML in visio\/pages\/page1\.xml does not parse/);
});

test("a bad part stops the run even when the selected page is fine", () => {
  const parts = vsdxParts([["A", page(shape("1", TERM, "x"))], ["B", page("")]]);
  parts["visio/pages/page2.xml"] = "not xml";
  const file = write("second.vsdx", makeZip(parts));
  assert.equal(run("extract", file, "--page", "A").code, 2);
});

test("a part that is too large gives VSDX001", () => {
  const parts = vsdxParts([["P", page("")]]);
  parts["visio/pages/page1.xml"] = Buffer.alloc(64 * 1024 * 1024 + 1, 0x20);
  const r = run("check", write("big.vsdx", makeZip(parts)));
  assert.equal(r.code, 2);
  assert.match(r.err, /^VSDX001: part is too large: visio\/pages\/page1\.xml/);
});

test("a zip with a damaged part gives VSDX001", () => {
  const buf = makeZip(vsdxParts([["P", page(shape("1", TERM, "x"))]]));
  const at = buf.indexOf(Buffer.from("visio/pages/page1.xml")) + "visio/pages/page1.xml".length;
  buf[at + 4] ^= 0xff; // flip bits in the packed data
  const r = run("check", write("damaged.vsdx", buf));
  assert.equal(r.code, 2);
  assert.ok(r.err.startsWith("VSDX001"));
});

test("a stored (not packed) zip entry reads the same as a packed one", () => {
  const parts = vsdxParts([["P", page(shape("1", TERM, "Start"))]]);
  const a = run("extract", write("packed.vsdx", makeZip(parts, 8))).out;
  const b = run("extract", write("stored.vsdx", makeZip(parts, 0))).out.replace("stored.vsdx", "packed.vsdx");
  assert.equal(a, b);
});

test("kind map errors give exit 2 and KIND001", () => {
  const cases = {
    "missing.json": null,
    "notjson.json": "{nope",
    "norules.json": "{}",
    "list.json": "[]",
    "rule.json": '{"rules": [5]}',
    "match.json": '{"rules": [{"match": " ", "kind": "process"}]}',
    "kind.json": '{"rules": [{"match": "x", "kind": "blob"}]}',
  };
  for (const [name, content] of Object.entries(cases)) {
    const file = path.join(dir, name);
    if (content !== null) fs.writeFileSync(file, content);
    const r = run("check", good, "--kinds", file);
    assert.equal(r.code, 2, name);
    assert.ok(r.err.startsWith("KIND001 "), name + r.err);
  }
  const bad = run("check", good, "--kinds", path.join(dir, "kind.json"));
  assert.match(bad.err, /rule 1 has unknown kind 'blob'\. Kinds: process, decision/);
});

test("a kind map with a BOM is accepted", () => {
  const f = write("bom.json", "﻿" + '{"rules": [{"match": "approval gate", "kind": "decision"}]}');
  assert.equal(run("check", sample("good_flow_v2.vsdx"), "--kinds", f, "--group-depth", "2", "--attach", "nearest-text").code, 0);
});

test("check exit codes: 0 none, 1 findings", () => {
  assert.deepEqual(run("check", good), { code: 0, out: "0 findings\n", err: "" });
  const r = run("check", sample("flawed_flow.vsdx"));
  assert.equal(r.code, 1);
  assert.ok(r.out.endsWith("7 findings\n"));
});

test("a page with no shapes gives only MAP006", () => {
  const file = writeVsdx(dir, [["Empty", page("")]]);
  const r = run("check", file);
  assert.deepEqual([r.code, r.out], [1, "Empty - MAP006 page has no terminator node\n1 findings\n"]);
});
