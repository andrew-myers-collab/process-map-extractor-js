#!/usr/bin/env node
"use strict";
const fs = require("node:fs");
const { main } = require("../src/cli");

// Write with fs so that large output is not cut when the process exits.
const io = {
  out: (text) => fs.writeSync(1, text),
  err: (text) => fs.writeSync(2, text),
};
process.exitCode = main(process.argv.slice(2), io);
