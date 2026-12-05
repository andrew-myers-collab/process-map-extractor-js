"use strict";
// A read-only zip reader built on node:zlib. It supports stored and deflate entries.
const zlib = require("node:zlib");

class ZipError extends Error {}
class TooLargeError extends Error {}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// Read the central directory of a zip held in a Buffer.
function openZip(buf) {
  const notZip = () => new ZipError("File is not a zip file");
  if (buf.length < 22) throw notZip();
  let eocd = -1;
  const lowest = Math.max(0, buf.length - 22 - 0xffff);
  for (let i = buf.length - 22; i >= lowest; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw notZip();
  const count = buf.readUInt16LE(eocd + 10);
  const dirSize = buf.readUInt32LE(eocd + 12);
  const dirOffset = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || dirSize === 0xffffffff || dirOffset === 0xffffffff) {
    throw new ZipError("zip64 archives are not supported");
  }
  const entries = new Map();
  let p = dirOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new ZipError("Bad magic number for central directory");
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const flags = buf.readUInt16LE(p + 8);
    const name = buf.toString(flags & 0x800 ? "utf8" : "latin1", p + 46, p + 46 + nameLen);
    entries.set(name, {
      flags,
      method: buf.readUInt16LE(p + 10),
      crc: buf.readUInt32LE(p + 16),
      size: buf.readUInt32LE(p + 24),
      csize: buf.readUInt32LE(p + 20),
      offset: buf.readUInt32LE(p + 42),
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return {
    names: [...entries.keys()],
    has: (name) => entries.has(name),
    // Return the bytes of one entry. Return null when the name is not in the zip.
    read(name, maxBytes) {
      const e = entries.get(name);
      if (!e) return null;
      if (e.flags & 1) throw new ZipError(`${name} is encrypted`);
      const o = e.offset;
      if (o + 30 > buf.length || buf.readUInt32LE(o) !== 0x04034b50) throw new ZipError("Bad magic number for file header");
      const start = o + 30 + buf.readUInt16LE(o + 26) + buf.readUInt16LE(o + 28);
      const raw = buf.subarray(start, start + e.csize);
      if (raw.length < e.csize) throw new ZipError("Truncated file");
      let data;
      if (e.method === 0) data = raw;
      else if (e.method === 8) {
        try {
          data = zlib.inflateRawSync(raw, { maxOutputLength: maxBytes + 1 });
        } catch (err) {
          if (err.code === "ERR_BUFFER_TOO_LARGE") throw new TooLargeError(name);
          throw new ZipError(`Error -3 while decompressing data: ${err.message}`);
        }
      } else throw new ZipError(`That compression method is not supported: ${e.method}`);
      if (data.length > maxBytes) throw new TooLargeError(name);
      if (crc32(data) !== e.crc) throw new ZipError(`Bad CRC-32 for file ${name}`);
      return data;
    },
  };
}

module.exports = { openZip, ZipError, TooLargeError, crc32 };
