"use strict";
// User kind map (--kinds) and the kind resolver for one file.
const fs = require("node:fs");
const { MAX_PART_BYTES } = require("./vsdx");
const { kindFromMaster } = require("./pages");
const { pyRepr } = require("./pyfmt");

const KINDS = ["process", "decision", "terminator", "document", "data", "subprocess", "edge"];

// A bad kind map file. The message starts with KIND001.
class KindError extends Error {
  constructor(reason) {
    super(`KIND001 ${reason}`);
  }
}

// Read a kind map file. Return a list of [lower case match, kind].
function loadRules(file) {
  let raw;
  try {
    raw = fs.readFileSync(file);
  } catch (err) {
    throw new KindError(`cannot read ${file}: ${err.code || err.message}`);
  }
  if (raw.length > MAX_PART_BYTES) throw new KindError("kind map file is too large");
  let data;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(raw).replace(/^﻿/, "");
    data = JSON.parse(text);
  } catch (err) {
    throw new KindError(`kind map is not valid JSON: ${err.message}`);
  }
  const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  const rules = isObject(data) ? data.rules : undefined;
  if (!Array.isArray(rules)) throw new KindError('kind map needs a "rules" list');
  return rules.map((rule, i) => {
    const n = i + 1;
    if (!isObject(rule)) throw new KindError(`rule ${n} is not an object`);
    const { match, kind } = rule;
    if (typeof match !== "string" || match.trim() === "") throw new KindError(`rule ${n} needs a non-empty "match" text`);
    if (!KINDS.includes(kind)) {
      const shown = typeof kind === "string" ? pyRepr(kind) : JSON.stringify(kind);
      throw new KindError(`rule ${n} has unknown kind ${shown}. Kinds: ${KINDS.join(", ")}`);
    }
    return [match.toLowerCase(), kind];
  });
}

// Map a master id to a node kind: user rules first, then the built-in table.
class KindResolver {
  constructor(masters, masterNames, rules = [], links = false) {
    this.masters = masters;
    this.masterNames = masterNames;
    this.rules = rules;
    this.links = links;
  }

  kind(masterId) {
    const [nameU, name] = this.masterNames.get(masterId) ?? ["", ""];
    for (const [match, kind] of this.rules) {
      if (nameU.toLowerCase().includes(match) || name.toLowerCase().includes(match)) return kind;
    }
    if (this.links && (nameU || name).toLowerCase().includes("off-page")) return "offpage";
    return kindFromMaster(this.masters.get(masterId) ?? "");
  }
}

module.exports = { loadRules, KindResolver, KindError, KINDS };
