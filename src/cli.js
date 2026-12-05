"use strict";
// Command line: extract, mermaid, check, demo.
const fs = require("node:fs");
const { checkGraph } = require("./checks");
const { loadGraph } = require("./graph");
const { loadRules, KindError } = require("./kinds");
const { render } = require("./mermaid");
const { VsdxError } = require("./vsdx");
const { pyJson, pyRepr, DIGITS } = require("./pyfmt");

const PROG = "process-map-extractor";

class UsageError extends Error {}
class PageNotFound extends Error {}

const READER = {
  "--kinds": { value: true, key: "kinds" },
  "--group-depth": { value: true, key: "groupDepth", int: true },
  "--attach": { value: true, key: "attach", choices: ["outer", "nearest-text"] },
  "--links": { value: false, key: "links" },
};
const PAGE_OUT = {
  "--page": { value: true, key: "page" },
  "--out": { value: true, key: "out" },
};
// Options of each command. A command lists the options that it accepts.
const COMMANDS = {
  extract: { ...READER, ...PAGE_OUT, "--data": { value: false, key: "data" } },
  mermaid: { ...READER, ...PAGE_OUT, "--direction": { value: true, key: "direction", choices: ["TD", "LR"] } },
  check: { ...READER },
  demo: {},
};

const USAGE = [
  `usage: ${PROG} extract FILE [--page NAME|INDEX] [--out graph.json] [--kinds FILE.json]`,
  "                         [--group-depth N] [--attach outer|nearest-text] [--links] [--data]",
  `       ${PROG} mermaid FILE [--page NAME|INDEX] [--direction TD|LR] [--out map.md] [reader options]`,
  `       ${PROG} check FILE [reader options]`,
  `       ${PROG} demo`,
  "",
].join("\n");

// Select a page by exact name, else by 1-based index.
function pickPage(pages, selector) {
  if (selector === null) return pages[0];
  const byName = pages.find((p) => p.name === selector);
  if (byName) return byName;
  if (DIGITS.test(selector) && Number(selector) >= 1 && Number(selector) <= pages.length) return pages[Number(selector) - 1];
  throw new PageNotFound(`page ${pyRepr(selector)} not found. Pages: ${pages.map((p) => p.name).join(", ")}`);
}

function looksLikeOption(arg) {
  return arg.startsWith("-") && arg !== "-" && !/^-\d+$/.test(arg);
}

// Parse the arguments after the command name. Return {file, opts}. Throw UsageError.
function parseArgs(command, args) {
  const spec = COMMANDS[command];
  const opts = { kinds: null, groupDepth: 1, attach: "outer", links: false, data: false, page: null, out: null, direction: "TD" };
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    let arg = args[i];
    if (arg === "--") {
      positional.push(...args.slice(i + 1));
      break;
    }
    if (!arg.startsWith("--")) {
      if (looksLikeOption(arg)) throw new UsageError(`unrecognized arguments: ${arg}`);
      positional.push(arg);
      continue;
    }
    let inline = null;
    const eq = arg.indexOf("=");
    if (eq > 0) [arg, inline] = [arg.slice(0, eq), arg.slice(eq + 1)];
    const names = Object.keys(spec).filter((n) => n === arg || (!(arg in spec) && n.startsWith(arg)));
    if (names.length > 1) throw new UsageError(`ambiguous option: ${arg} could match ${names.join(", ")}`);
    if (names.length === 0) throw new UsageError(`unrecognized arguments: ${arg}`);
    const def = spec[names[0]];
    if (!def.value) {
      if (inline !== null) throw new UsageError(`argument ${names[0]}: ignored explicit argument ${pyRepr(inline)}`);
      opts[def.key] = true;
      continue;
    }
    let value = inline;
    if (value === null) {
      const next = args[i + 1];
      if (next === undefined || looksLikeOption(next)) throw new UsageError(`argument ${names[0]}: expected one argument`);
      value = next;
      i += 1;
    }
    if (def.choices && !def.choices.includes(value)) {
      throw new UsageError(`argument ${names[0]}: invalid choice: ${pyRepr(value)} (choose from ${def.choices.map(pyRepr).join(", ")})`);
    }
    if (def.int) {
      if (!/^\s*[+-]?\d+\s*$/.test(value)) throw new UsageError(`argument ${names[0]}: invalid int value: ${pyRepr(value)}`);
      value = Number(value);
    }
    opts[def.key] = value;
  }
  if (command === "demo") {
    if (positional.length) throw new UsageError(`unrecognized arguments: ${positional.join(" ")}`);
    return { file: null, opts };
  }
  if (positional.length === 0) throw new UsageError("the following arguments are required: file");
  if (positional.length > 1) throw new UsageError(`unrecognized arguments: ${positional.slice(1).join(" ")}`);
  return { file: positional[0], opts };
}

function runCheck(graph, links, io) {
  const findings = checkGraph(graph, links);
  for (const f of findings) io.out(`${f.page} ${f.id} ${f.message}\n`);
  io.out(`${findings.length} findings\n`);
  return findings.length ? 1 : 0;
}

function writeOut(text, out, io) {
  if (out) fs.writeFileSync(out, text, { encoding: "utf8" });
  else io.out(text);
}

// Run the command line. io has out(text) and err(text). Return the exit code.
function main(argv, io) {
  let command;
  let parsed;
  try {
    if (argv.includes("-h") || argv.includes("--help")) {
      io.out(USAGE);
      return 0;
    }
    command = argv[0];
    if (!command) throw new UsageError("the following arguments are required: cmd");
    if (!(command in COMMANDS)) throw new UsageError(`argument cmd: invalid choice: ${pyRepr(command)} (choose from ${Object.keys(COMMANDS).map(pyRepr).join(", ")})`);
    parsed = parseArgs(command, argv.slice(1));
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    io.err(`${USAGE}${PROG}: error: ${err.message}\n`);
    return 2;
  }
  if (command === "demo") return require("./demo").runDemo(io, main);
  const { file, opts } = parsed;
  if (!(opts.groupDepth >= 1 && opts.groupDepth <= 16)) {
    io.err("group depth must be from 1 to 16\n");
    return 2;
  }
  try {
    const kindRules = opts.kinds ? loadRules(opts.kinds) : [];
    const graph = loadGraph(file, { kindRules, groupDepth: opts.groupDepth, attach: opts.attach, links: opts.links, data: command === "extract" && opts.data });
    if (command === "check") return runCheck(graph, opts.links, io);
    if (command === "extract") {
      if (opts.page !== null) graph.pages = [pickPage(graph.pages, opts.page)];
      writeOut(pyJson(graph) + "\n", opts.out, io);
    } else {
      writeOut(render(pickPage(graph.pages, opts.page), opts.direction), opts.out, io);
    }
  } catch (err) {
    if (err instanceof VsdxError || err instanceof PageNotFound || err instanceof KindError) {
      io.err(err.message + "\n");
      return 2;
    }
    if (err.code && err.syscall) {
      io.err(`cannot write output: ${err.code}\n`);
      return 2;
    }
    throw err;
  }
  return 0;
}

module.exports = { main, pickPage };
