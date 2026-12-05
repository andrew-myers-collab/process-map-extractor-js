"use strict";
// Helpers that give the same text as the Python original: repr, json.dumps, id sort.

const NON_PRINTABLE = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\p{Zs}]/u;

function hex(n, width) {
  return n.toString(16).padStart(width, "0");
}

// Quote a string the way Python repr() does.
function pyRepr(s) {
  const quote = s.includes("'") && !s.includes('"') ? '"' : "'";
  let out = quote;
  for (const ch of s) {
    const c = ch.codePointAt(0);
    if (ch === quote || ch === "\\") out += "\\" + ch;
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else if (ch !== " " && NON_PRINTABLE.test(ch)) {
      if (c < 0x100) out += "\\x" + hex(c, 2);
      else if (c < 0x10000) out += "\\u" + hex(c, 4);
      else out += "\\U" + hex(c, 8);
    } else out += ch;
  }
  return out + quote;
}

const SHORT_ESCAPES = { '"': '\\"', "\\": "\\\\", "\n": "\\n", "\r": "\\r", "\t": "\\t", "\b": "\\b", "\f": "\\f" };

// Quote a string the way Python json.dumps does (ensure_ascii is on).
function jsonString(s) {
  const body = s.replace(/[\\"]|[^ -~]/g, (m) => SHORT_ESCAPES[m] || "\\u" + hex(m.charCodeAt(0), 4));
  return '"' + body + '"';
}

// Serialize like json.dumps(value, indent=2). A Map keeps its key order.
function pyJson(value, level = 0) {
  if (value === null || value === undefined) return "null";
  if (typeof value === "string") return jsonString(value);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  const pad = "  ".repeat(level + 1);
  const end = "  ".repeat(level);
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    return "[\n" + value.map((v) => pad + pyJson(v, level + 1)).join(",\n") + "\n" + end + "]";
  }
  const pairs = value instanceof Map ? [...value.entries()] : Object.entries(value);
  if (pairs.length === 0) return "{}";
  const rows = pairs.map(([k, v]) => pad + jsonString(k) + ": " + pyJson(v, level + 1));
  return "{\n" + rows.join(",\n") + "\n" + end + "}";
}

// Compare two strings by code point, as Python does.
function cmpStr(a, b) {
  if (a === b) return 0;
  const x = Array.from(a);
  const y = Array.from(b);
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = x[i].codePointAt(0) - y[i].codePointAt(0);
    if (d !== 0) return d;
  }
  return x.length - y.length;
}

const DIGITS = /^[0-9]+$/;

// Order shape ids: numeric ids first by value, then other ids by text.
function cmpId(a, b) {
  const an = DIGITS.test(a);
  const bn = DIGITS.test(b);
  if (an && bn) {
    const x = BigInt(a);
    const y = BigInt(b);
    return x < y ? -1 : x > y ? 1 : 0;
  }
  if (an) return -1;
  if (bn) return 1;
  return cmpStr(a, b);
}

// Remove all white space and lower the case, for text compare.
function squash(text) {
  return text.replace(/\s+/g, "").toLowerCase();
}

module.exports = { pyRepr, pyJson, cmpStr, cmpId, squash, DIGITS };
