"use strict";
// The demo: run the reader-option commands on the sample files and print the output.
const path = require("node:path");

const SAMPLES = path.join(__dirname, "..", "samples");
const V2 = ["--group-depth", "2", "--attach", "nearest-text"];

// [arguments, expected exit code]. FILE names a sample file, KINDS the kind map.
const COMMANDS = [
  [["mermaid", "good_flow_v2.vsdx", "--kinds", "kinds.json", ...V2], 0],
  [["check", "good_flow_v2.vsdx", ...V2, "--kinds", "kinds.json"], 0],
  [["extract", "linked_flow.vsdx", "--links", "--page", "3"], 0],
  [["check", "linked_flow.vsdx", "--links"], 0],
  [["extract", "good_flow_v2.vsdx", "--data", "--page", "1"], 0],
];

// Return 0 when every exit code matches. run is the main function of the CLI.
function runDemo(io, run) {
  let bad = 0;
  for (const [args, want] of COMMANDS) {
    io.out(`$ node bin/cli.js ${args.join(" ")}\n`);
    const real = args.map((a) => (a.endsWith(".vsdx") || a.endsWith(".json") ? path.join(SAMPLES, a) : a));
    const code = run(real, io);
    if (code !== want) {
      io.out(`demo failed: exit ${code}, expected ${want}\n`);
      bad = 1;
    }
  }
  io.out(`demo: ${COMMANDS.length} commands run, ${bad ? "exit code mismatch" : "all exit codes as expected"}\n`);
  return bad;
}

module.exports = { runDemo, COMMANDS };
