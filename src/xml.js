"use strict";
// A small, strict XML reader. It builds elements with namespace-resolved names.
// It does not expand DTD entities and it ignores comments and processing instructions.

class XmlError extends Error {}

const PREDEFINED = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
const XML_NS = "http://www.w3.org/XML/1998/namespace";
const NAME = /^[^\s/>=<"'&]+/;

class Element {
  constructor(tag, attrs) {
    this.tag = tag; // "{uri}local" or "local"
    this.attrs = attrs; // Map of resolved name -> value, in file order
    this.nodes = []; // strings and child elements, in file order
  }

  get(name, fallback = null) {
    return this.attrs.has(name) ? this.attrs.get(name) : fallback;
  }

  get elements() {
    return this.nodes.filter((n) => typeof n !== "string");
  }

  // All text of this element and its descendants, in document order.
  text() {
    return this.nodes.map((n) => (typeof n === "string" ? n : n.text())).join("");
  }
}

function decodeBytes(buf) {
  if (typeof buf === "string") return buf;
  try {
    if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder("utf-16le", { fatal: true }).decode(buf.subarray(2));
    if (buf[0] === 0xfe && buf[1] === 0xff) {
      const swapped = Buffer.from(buf.subarray(2));
      return new TextDecoder("utf-16le", { fatal: true }).decode(swapped.swap16());
    }
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(buf).replace(/^﻿/, "");
  } catch (e) {
    throw new XmlError("not well-formed (invalid token): bad text encoding");
  }
}

function unescape(raw, where) {
  return raw.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z_][\w.-]*);/g, (m, ref) => {
    if (ref[0] === "#") {
      const code = ref[1] === "x" ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
        throw new XmlError(`reference to invalid character number in ${where}`);
      }
      return String.fromCodePoint(code);
    }
    if (!(ref in PREDEFINED)) throw new XmlError(`undefined entity &${ref}; in ${where}`);
    return PREDEFINED[ref];
  });
}

function checkAmp(raw) {
  // After unescape, a leftover "&" is a bad reference.
  const stripped = raw.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z_][\w.-]*);/g, "");
  if (stripped.includes("&")) throw new XmlError("not well-formed (invalid token): bare &");
}

function splitName(name) {
  const i = name.indexOf(":");
  return i < 0 ? [null, name] : [name.slice(0, i), name.slice(i + 1)];
}

// Parse a Buffer or string. Return the root Element or throw XmlError.
function parseXml(input) {
  const src = decodeBytes(input).replace(/\r\n?/g, "\n");
  let pos = 0;
  let root = null;
  const stack = []; // { el, raw, ns }

  const fail = (msg) => {
    throw new XmlError(`${msg} (offset ${pos})`);
  };

  function skipTo(token, what) {
    const at = src.indexOf(token, pos);
    if (at < 0) fail(`unclosed ${what}`);
    pos = at + token.length;
  }

  function addText(text) {
    if (text === "") return;
    if (stack.length === 0) {
      if (text.trim() !== "") fail("junk after document element or before it");
      return;
    }
    const nodes = stack[stack.length - 1].el.nodes;
    if (typeof nodes[nodes.length - 1] === "string") nodes[nodes.length - 1] += text;
    else nodes.push(text);
  }

  function startTag() {
    pos += 1; // "<"
    const m = NAME.exec(src.slice(pos, pos + 512));
    if (!m) fail("not well-formed (invalid token)");
    const raw = m[0];
    pos += raw.length;
    const rawAttrs = [];
    let selfClose = false;
    for (;;) {
      const ws = /^\s*/.exec(src.slice(pos, pos + 4096))[0];
      pos += ws.length;
      if (src.startsWith("/>", pos)) {
        selfClose = true;
        pos += 2;
        break;
      }
      if (src[pos] === ">") {
        pos += 1;
        break;
      }
      if (pos >= src.length) fail("unclosed token");
      if (ws === "" && !/\s/.test(src[pos - 1])) fail("not well-formed (invalid token)");
      const an = NAME.exec(src.slice(pos, pos + 512));
      if (!an) fail("not well-formed (invalid token)");
      pos += an[0].length;
      const eq = /^\s*=\s*/.exec(src.slice(pos, pos + 4096));
      if (!eq) fail("not well-formed (invalid token)");
      pos += eq[0].length;
      const q = src[pos];
      if (q !== '"' && q !== "'") fail("not well-formed (invalid token)");
      const close = src.indexOf(q, pos + 1);
      if (close < 0) fail("unclosed token");
      const val = src.slice(pos + 1, close);
      if (val.includes("<")) fail("not well-formed (invalid token)");
      checkAmp(val);
      pos = close + 1;
      if (rawAttrs.some(([n]) => n === an[0])) fail("duplicate attribute");
      rawAttrs.push([an[0], unescape(val.replace(/[\t\n]/g, " "), "attribute")]);
    }
    const parentNs = stack.length ? stack[stack.length - 1].ns : new Map([["xml", XML_NS]]);
    const ns = new Map(parentNs);
    for (const [n, v] of rawAttrs) {
      if (n === "xmlns") ns.set("", v);
      else if (n.startsWith("xmlns:")) ns.set(n.slice(6), v);
    }
    const [prefix, local] = splitName(raw);
    let tag = local;
    if (prefix !== null) {
      if (!ns.has(prefix)) fail("unbound prefix");
      tag = `{${ns.get(prefix)}}${local}`;
    } else if (ns.get("")) tag = `{${ns.get("")}}${local}`;
    const attrs = new Map();
    for (const [n, v] of rawAttrs) {
      if (n === "xmlns" || n.startsWith("xmlns:")) continue;
      const [ap, al] = splitName(n);
      if (ap === null) attrs.set(al, v);
      else {
        if (!ns.has(ap)) fail("unbound prefix");
        attrs.set(`{${ns.get(ap)}}${al}`, v);
      }
    }
    const el = new Element(tag, attrs);
    if (stack.length) stack[stack.length - 1].el.nodes.push(el);
    else if (root) fail("junk after document element");
    else root = el;
    if (!selfClose) stack.push({ el, raw, ns });
  }

  while (pos < src.length) {
    const lt = src.indexOf("<", pos);
    const end = lt < 0 ? src.length : lt;
    const text = src.slice(pos, end);
    if (text.includes("]]>")) fail("not well-formed (invalid token)");
    checkAmp(text);
    addText(unescape(text, "text"));
    pos = end;
    if (lt < 0) break;
    if (src.startsWith("<!--", pos)) {
      skipTo("-->", "comment");
    } else if (src.startsWith("<![CDATA[", pos)) {
      if (stack.length === 0) fail("junk after document element");
      const start = pos + 9;
      const at = src.indexOf("]]>", start);
      if (at < 0) fail("unclosed CDATA section");
      addText(src.slice(start, at));
      pos = at + 3;
    } else if (src.startsWith("<?", pos)) {
      skipTo("?>", "processing instruction");
    } else if (src.startsWith("<!DOCTYPE", pos)) {
      if (root || stack.length) fail("DOCTYPE in the wrong place");
      let depth = 0;
      while (pos < src.length) {
        const c = src[pos++];
        if (c === "[") depth++;
        else if (c === "]") depth--;
        else if (c === ">" && depth <= 0) break;
      }
    } else if (src.startsWith("</", pos)) {
      pos += 2;
      const m = NAME.exec(src.slice(pos, pos + 512));
      if (!m) fail("not well-formed (invalid token)");
      pos += m[0].length;
      const ws = /^\s*/.exec(src.slice(pos, pos + 4096))[0];
      pos += ws.length;
      if (src[pos] !== ">") fail("not well-formed (invalid token)");
      pos += 1;
      const top = stack.pop();
      if (!top || top.raw !== m[0]) fail("mismatched tag");
    } else {
      startTag();
    }
  }
  if (stack.length) fail("no element found: unclosed tag");
  if (!root) fail("no element found");
  return root;
}

module.exports = { parseXml, Element, XmlError };
