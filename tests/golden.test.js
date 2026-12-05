"use strict";
// Golden tests. Each case compares the port with the output of the original.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { run, ROOT, tempDir, writeVsdx, shape, page, TERM, PROCESS, DECISION } = require("./helpers");
const { loadGraph } = require("../src/graph");
const { COMMANDS } = require("../src/demo");

const GOLDEN = path.join(ROOT, "golden");
const read = (file) => fs.readFileSync(path.join(GOLDEN, file), "utf8").replace(/\r\n/g, "\n");
const manifest = JSON.parse(read("manifest.json"));

test("golden manifest has the three kinds of case", () => {
  const kinds = new Set(manifest.map((c) => c.kind));
  assert.ok(manifest.length >= 20);
  for (const k of ["clean", "defects", "edge"]) assert.ok(kinds.has(k), k);
});

for (const c of manifest) {
  test(`golden: ${c.name}`, () => {
    const cwd = process.cwd();
    process.chdir(path.join(GOLDEN, "inputs")); // the cases name their input files without a folder
    let result;
    try {
      result = run(...c.args);
    } finally {
      process.chdir(cwd);
    }
    assert.equal(result.out, read(c.stdout));
    assert.equal(result.code, c.exit);
    if (c.stderr !== undefined) assert.equal(result.err, c.stderr);
    if (c.stderr_starts !== undefined) assert.ok(result.err.startsWith(c.stderr_starts), result.err);
    if (c.stderr === undefined && c.stderr_starts === undefined) assert.equal(result.err, "");
  });
}

test("golden: the demo prints the lines of the original demo", () => {
  const { code, out } = run("demo");
  const lines = out.split("\n");
  const summary = lines.splice(lines.length - 2, 1)[0]; // the last line is empty
  assert.equal(code, 0);
  assert.equal(summary, "demo: 5 commands run, all exit codes as expected");
  const want = read("demo_v2.out").replaceAll("python -m process_map_extractor", "node bin/cli.js");
  assert.equal(lines.join("\n"), want);
  assert.equal(COMMANDS.length, 5);
});

test("golden inputs are the same bytes as the samples", () => {
  for (const f of fs.readdirSync(path.join(GOLDEN, "inputs"))) {
    assert.deepEqual(fs.readFileSync(path.join(GOLDEN, "inputs", f)), fs.readFileSync(path.join(ROOT, "samples", f)), f);
  }
});

test("a rebuilt copy of a sample gives the same graph as the committed sample", () => {
  const dir = tempDir();
  const receive = page(
    shape("1", TERM, "Start") + shape("2", PROCESS, "Enter order") + shape("3", DECISION, "Stock ok?"),
    [["8", "1", "2", null], ["9", "2", "3", null]],
  );
  const file = writeVsdx(dir, [["Receive Order", receive]]);
  const graph = loadGraph(file);
  const committed = loadGraph(path.join(ROOT, "samples", "good_flow.vsdx"));
  assert.deepEqual(graph.pages[0].nodes, committed.pages[0].nodes.slice(0, 3));
  assert.deepEqual(graph.pages[0].edges, committed.pages[0].edges.slice(0, 2));
});
