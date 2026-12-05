"use strict";
// Unit tests for the helpers: text format, XML reader, zip reader, shape reader.
const test = require("node:test");
const assert = require("node:assert/strict");
const { pyRepr, pyJson, cmpId, squash } = require("../src/pyfmt");
const { parseXml, XmlError } = require("../src/xml");
const { openZip, ZipError, crc32 } = require("../src/zip");
const { parsePage, kindFromMaster, cleanText } = require("../src/pages");
const { buildPage } = require("../src/graph");
const { render, escape } = require("../src/mermaid");
const { makeZip, tempDir, writeVsdx, shape, group, page, propSection, linkSection, PROCESS, TERM, GATE, OFFPAGE, MASTERS_V2 } = require("./helpers");
const { loadGraph } = require("../src/graph");

const root = (xml) => parseXml(xml);

test("pyRepr follows the Python rules for quotes and escapes", () => {
  assert.equal(pyRepr("Review"), "'Review'");
  assert.equal(pyRepr("it's"), `"it's"`);
  assert.equal(pyRepr(`a'b"c`), `'a\\'b"c'`);
  assert.equal(pyRepr("a\x07é  '\""), `'a\\x07é\\u2028\\xa0\\'"'`);
  assert.equal(pyRepr("x​y"), "'x\\u200by'");
});

test("pyJson escapes like Python json.dumps and keeps Map key order", () => {
  assert.equal(pyJson("é \u{1F600}\x7f\x01\"\\/"), '"\\u00e9\\u2028\\ud83d\\ude00\\u007f\\u0001\\"\\\\/"');
  assert.equal(pyJson({ a: [], b: {}, c: null }), '{\n  "a": [],\n  "b": {},\n  "c": null\n}');
  assert.equal(pyJson(new Map([["10", "x"], ["2", "y"]])), '{\n  "10": "x",\n  "2": "y"\n}');
  assert.equal(pyJson([1, [true]]), "[\n  1,\n  [\n    true\n  ]\n]");
});

test("cmpId orders numeric ids by value, then other ids by text", () => {
  const ids = ["10", "b", "2", "a", "1", "9007199254740993", "9007199254740992"];
  assert.deepEqual(ids.sort(cmpId), ["1", "2", "10", "9007199254740992", "9007199254740993", "a", "b"]);
});

test("squash removes white space and lowers case", () => {
  assert.equal(squash(" A b\n\tC "), "abc");
});

test("the XML reader resolves namespaces, entities, CDATA and char references", () => {
  const el = root('<?xml version="1.0"?><!-- c --><a xmlns="urn:x" xmlns:r="urn:r" r:id="1" k="a&amp;b&#65;&#x42;"><b>t&lt;<![CDATA[<raw>]]></b><c/></a>');
  assert.equal(el.tag, "{urn:x}a");
  assert.equal(el.get("{urn:r}id"), "1");
  assert.equal(el.get("k"), "a&bAB");
  assert.equal(el.elements.length, 2);
  assert.equal(el.elements[0].text(), "t<<raw>");
});

test("the XML reader keeps text and tails of nested elements in order", () => {
  const el = root('<Text><cp IX="0"/>Hello <pp/>there<tp/></Text>');
  assert.equal(el.text(), "Hello there");
});

test("the XML reader rejects malformed input", () => {
  const bad = [
    "", "   ", "text", "<a>", "<a></b>", "<a/><b/>", "<a b=1/>", '<a b="1" b="2"/>', "<a>&nope;</a>",
    "<a>&</a>", "<x:a/>", '<a b="<"/>', "<a><!-- x </a>", "<a>]]></a>", "<a/>junk", '<a b="1"c="2"/>',
  ];
  for (const xml of bad) assert.throws(() => parseXml(xml), XmlError, JSON.stringify(xml));
  assert.throws(() => parseXml(Buffer.from([0xff, 0xff, 0x3c])), XmlError);
});

test("the XML reader reads UTF-8 with a BOM and UTF-16 with a BOM", () => {
  assert.equal(parseXml(Buffer.from("﻿<a>é</a>", "utf8")).text(), "é");
  assert.equal(parseXml(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("<a>x</a>", "utf16le")])).text(), "x");
});

test("the zip reader reads packed and stored entries and checks the CRC", () => {
  for (const method of [8, 0]) {
    const zip = openZip(makeZip({ "a.txt": "hello", "d/b.txt": "world" }, method));
    assert.deepEqual(zip.names, ["a.txt", "d/b.txt"]);
    assert.equal(zip.read("d/b.txt", 100).toString(), "world");
    assert.equal(zip.read("none", 100), null);
  }
  const buf = makeZip({ "a.txt": "hello" }, 0);
  buf[buf.indexOf("hello")] = 0x48; // change the data and keep the CRC
  assert.throws(() => openZip(buf).read("a.txt", 100), ZipError);
  assert.equal(crc32(Buffer.from("123456789")), 0xcbf43926);
});

test("the zip reader rejects text, short input, and a cut archive", () => {
  assert.throws(() => openZip(Buffer.from("This is a text file, not a zip.\n")), ZipError);
  assert.throws(() => openZip(Buffer.alloc(5)), ZipError);
  const full = makeZip({ "a.txt": "hello" });
  assert.throws(() => openZip(full.subarray(0, full.length - 5)), ZipError);
});

test("kindFromMaster uses the first matching rule", () => {
  const cases = {
    Decision: "decision", "Start/End": "terminator", Terminator: "terminator", Document: "document", "Data store": "data",
    "Predefined process": "subprocess", "Dynamic connector": "edge", Process: "process", "": "process", "Start decision": "decision",
  };
  for (const [name, kind] of Object.entries(cases)) assert.equal(kindFromMaster(name), kind, name);
  assert.equal(kindFromMaster(undefined), "process");
});

test("cleanText collapses spaces and drops blank lines", () => {
  assert.equal(cleanText("  a   b \r\n\r\n c\td \r"), "a b\nc d");
  assert.equal(cleanText("  \n "), "");
});

test("nested groups: depth 1 misses a child two levels down, depth 2 reaches it", () => {
  const inner = group("20", group("21", shape("22", PROCESS, "Deep")));
  const xml = page(shape("1", TERM, "Start") + inner, [["10", "1", "22", null]]);
  const dir = tempDir();
  const file = writeVsdx(dir, [["P", xml]]);
  const ids = (opt) => loadGraph(file, opt).pages[0].nodes.map((n) => n.id);
  assert.deepEqual(ids({}), ["1"]);
  assert.deepEqual(ids({ groupDepth: 2 }), ["1", "20", "22"]); // the connector points to group 20
  const g2 = loadGraph(file, { groupDepth: 2, attach: "nearest-text" }).pages[0];
  assert.deepEqual(g2.nodes.map((n) => n.id), ["1", "22"]);
  assert.equal(g2.edges[0].to, "22");
});

test("attach outer points to the top group; nearest-text points to the nearest shape with text", () => {
  const inner = group("20", shape("22", PROCESS, "Deep"));
  const xml = page(shape("1", TERM, "Start") + inner, [["10", "1", "22", null]]);
  const file = writeVsdx(tempDir(), [["P", xml]]);
  const outer = loadGraph(file, { groupDepth: 2, attach: "outer" }).pages[0];
  assert.equal(outer.edges[0].to, "20"); // a group without text is still a node when a connector ends there
  assert.equal(outer.nodes.find((n) => n.id === "20").text, "");
  const near = loadGraph(file, { groupDepth: 2, attach: "nearest-text" }).pages[0];
  assert.equal(near.edges[0].to, "22");
  assert.deepEqual(near.nodes.map((n) => n.id), ["1", "22"]);
});

test("shape data and hyperlinks: sorted keys, label fallback, own rows only", () => {
  const cells = propSection([["Owner", "Planning", "Owning team"], ["Cost", "120", ""], ["Zed", "1", "Alpha"]]) + linkSection([["https://example.com/a", "", "A"], ["", "Page2", ""]]);
  const xml = page(shape("1", TERM, "Start", cells));
  const file = writeVsdx(tempDir(), [["P", xml]]);
  const node = loadGraph(file, { data: true }).pages[0].nodes[0];
  assert.deepEqual([...node.data.keys()], ["Alpha", "Cost", "Owning team"]);
  assert.deepEqual(node.hyperlinks, [
    { address: "https://example.com/a", subaddress: "", description: "A" },
    { address: "", subaddress: "Page2", description: "" },
  ]);
  assert.equal("data" in loadGraph(file).pages[0].nodes[0], false);
});

test("two equal labels fall back to the row name", () => {
  const cells = propSection([["First", "1", "Same"], ["Second", "2", "Same"]]);
  const file = writeVsdx(tempDir(), [["P", page(shape("1", TERM, "S", cells))]]);
  const data = loadGraph(file, { data: true }).pages[0].nodes[0].data;
  assert.deepEqual([...data.entries()], [["Same", "1"], ["Second", "2"]]);
});

test("off-page kind and pairing by SubAddress with --links", () => {
  const a = page(shape("1", OFFPAGE, "To B", linkSection([["", "B", ""]])), []);
  const b = page(shape("1", OFFPAGE, "From A", linkSection([["", "A", ""]])), []);
  const file = writeVsdx(tempDir(), [["A", a], ["B", b]]);
  const graph = loadGraph(file, { links: true });
  assert.deepEqual(graph.links, [{ from_page: "A", from_id: "1", to_page: "B", to_id: "1", text: "To B" }]);
  assert.equal(graph.pages[0].nodes[0].kind, "offpage");
  assert.equal(loadGraph(file).pages[0].nodes[0].kind, "process"); // without --links the master reads as process
  assert.equal("links" in loadGraph(file), false);
});

test("a user kind rule beats the built-in table, in master order of NameU then Name", () => {
  const xml = page(shape("1", GATE, "Approved?"));
  const file = writeVsdx(tempDir(), [["P", xml]], MASTERS_V2);
  assert.equal(loadGraph(file).pages[0].nodes[0].kind, "process");
  assert.equal(loadGraph(file, { kindRules: [["approval", "decision"]] }).pages[0].nodes[0].kind, "decision");
  assert.equal(loadGraph(file, { kindRules: [["nomatch", "decision"]] }).pages[0].nodes[0].kind, "process");
});

test("buildPage drops shapes without text and without a connector, and sorts by numeric id", () => {
  const shapes = [
    { id: "10", text: "B", kind: "process", parent: null, data: new Map(), hyperlinks: [] },
    { id: "2", text: "A", kind: "process", parent: null, data: new Map(), hyperlinks: [] },
    { id: "3", text: "", kind: "process", parent: null, data: new Map(), hyperlinks: [] },
  ];
  const { nodes } = buildPage(shapes, []);
  assert.deepEqual(nodes.map((n) => n.id), ["2", "10"]);
});

test("a Visio shape without an ID is skipped", () => {
  const { shapes } = parsePage(root('<P><Shapes><Shape Master="2"><Text>x</Text></Shape><Shape ID="1"/></Shapes></P>'), new Map(), null, 1);
  assert.deepEqual(shapes.map((s) => s.id), ["1"]);
});

test("mermaid escapes quotes and line breaks, and skips an edge with a missing end", () => {
  assert.equal(escape('say "hi"\nnow'), "say #quot;hi#quot;<br/>now");
  const p = {
    nodes: [{ id: "1", text: 'A "x"', kind: "process" }, { id: "2", text: "B", kind: "decision" }],
    edges: [{ id: "3", from: "1", to: "2", label: "Yes" }, { id: "4", from: "1", to: null, label: "" }],
  };
  assert.equal(render(p, "LR"), ["```mermaid", "flowchart LR", '    n1["A #quot;x#quot;"]', '    n2{"B"}', '    n1 -->|"Yes"| n2', "```", ""].join("\n"));
});

test("mermaid draws each kind with its own shape", () => {
  const kinds = ["process", "decision", "terminator", "document", "data", "subprocess", "offpage", "edge"];
  const p = { nodes: kinds.map((k, i) => ({ id: String(i + 1), text: "t", kind: k })), edges: [] };
  assert.deepEqual(render(p).split("\n").slice(2, 10), [
    '    n1["t"]', '    n2{"t"}', '    n3(["t"])', '    n4>"t"]', '    n5[/"t"/]', '    n6[["t"]]', '    n7(("t"))', '    n8["t"]',
  ]);
});
