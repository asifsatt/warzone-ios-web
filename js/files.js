// The player's file: the LhA archive unpacked, and what the game needs of it
// picked out.
"use strict";
const Files = (() => {
  const be32 = (d, at) => ((d[at] << 24) | (d[at + 1] << 16) | (d[at + 2] << 8) | d[at + 3]) >>> 0;
  const le32 = (d, at) => ((d[at + 3] << 24) | (d[at + 2] << 16) | (d[at + 1] << 8) | d[at]) >>> 0;
  const le16 = (d, at) => d[at] | (d[at + 1] << 8);
  const text = (d, from, to) => String.fromCharCode(...d.subarray(from, to));

  // ---- LhA ----------------------------------------------------------------
  const CRC = new Uint16Array(256).map((_, i) => {
    for (let k = 0; k < 8; ++k) i = i & 1 ? (i >> 1) ^ 0xa001 : i >> 1;
    return i;
  });
  function crc16(d) {
    let c = 0;
    for (let i = 0; i < d.length; ++i) c = CRC[(c ^ d[i]) & 255] ^ (c >> 8);
    return c;
  }

  // A canonical Huffman table: `bits` index bits, longer codes in a tree.
  function huffman(lengths, count, bits) {
    const table = new Int32Array(1 << bits).fill(-1), tree = [];
    let code = 0;
    for (let len = 1; len <= 16; ++len) {
      for (let s = 0; s < count; ++s) {
        if (lengths[s] !== len) continue;
        if (code >= 1 << len) throw new Error("The archive is damaged (bad code table).");
        if (len <= bits) {
          table.fill((s << 5) | len, code << (bits - len), (code + 1) << (bits - len));
        } else {
          let at = code >> (len - bits), node = table[at];
          if (node === -1) { node = tree.push([-1, -1]) - 1; table[at] = -2 - node; } else node = -2 - node;
          for (let b = len - bits - 1; b > 0; --b) {
            const way = (code >> b) & 1;
            if (tree[node][way] === -1) tree[node][way] = -2 - (tree.push([-1, -1]) - 1);
            node = -2 - tree[node][way];
          }
          tree[node][code & 1] = (s << 5) | len;
        }
        ++code;
      }
      code <<= 1;
    }
    return { table, tree, bits, only: -1 };
  }

  // -lh4- to -lh7-: LZ77 with static Huffman blocks.
  function unlh(d, size, dictBits) {
    const out = new Uint8Array(size), pbit = dictBits > 14 ? 5 : 4, np = dictBits + 1;
    let at = 0, buffer = 0, have = 0, n = 0, block = 0, codes, offsets;
    const need = (k) => { while (have < k) { buffer = (buffer << 8) | (at < d.length ? d[at] : 0); ++at; have += 8; } };
    const bitsOf = (k) => {
      if (!k) return 0;
      need(k);
      have -= k;
      const v = (buffer >>> have) & ((1 << k) - 1);
      buffer &= (1 << have) - 1;
      return v;
    };
    const symbol = (h) => {
      if (h.only >= 0) return h.only;
      need(16);
      let e = h.table[(buffer >>> (have - h.bits)) & ((1 << h.bits) - 1)];
      for (let b = have - h.bits - 1; e < -1; --b) e = h.tree[-2 - e][(buffer >>> b) & 1];
      if (e === -1) throw new Error("The archive is damaged (bad code).");
      have -= e & 31;
      buffer &= (1 << have) - 1;
      return e >> 5;
    };
    const lengthsTable = (count, countBits, special) => {
      const used = bitsOf(countBits), lengths = new Uint8Array(Math.max(count, 32));
      if (!used) return { only: bitsOf(countBits) };
      for (let i = 0; i < used; ) {
        let len = bitsOf(3);
        if (len === 7) while (bitsOf(1)) if (++len > 16) throw new Error("The archive is damaged (bad length).");
        lengths[i++] = len;
        if (i === special) i += bitsOf(2);
      }
      return huffman(lengths, count, 8);
    };
    while (n < size) {
      if (!block) {
        block = bitsOf(16);
        if (!block || at > d.length + 8) throw new Error("The archive is damaged (cut short).");
        const t = lengthsTable(19, 5, 3), used = bitsOf(9);
        if (!used) {
          codes = { only: bitsOf(9) };
        } else {
          const lengths = new Uint8Array(1024);
          for (let i = 0; i < used; ) {
            const s = symbol(t);
            if (s > 2) lengths[i++] = s - 2;
            else i += s === 0 ? 1 : s === 1 ? bitsOf(4) + 3 : bitsOf(9) + 20;
          }
          codes = huffman(lengths, 510, 12);
        }
        offsets = lengthsTable(np, pbit, -1);
      }
      --block;
      const c = symbol(codes);
      if (c < 256) { out[n++] = c; continue; }
      const p = symbol(offsets), back = (p > 1 ? (1 << (p - 1)) | bitsOf(p - 1) : p) + 1;
      for (let k = c - 253; k > 0 && n < size; --k, ++n) out[n] = n >= back ? out[n - back] : 32;
    }
    return out;
  }
  const DICT = { "-lh4-": 12, "-lh5-": 13, "-lh6-": 15, "-lh7-": 16 };

  // Each file of an archive as {path, read()}.
  function lha(d) {
    const files = [];
    for (let at = 0; at + 21 < d.length && d[at]; ) {
      const method = text(d, at + 2, at + 7), level = d[at + 20], original = le32(d, at + 11);
      if (!/^-l[hz][0-9ds]-$/.test(method)) throw new Error("This isn't a readable LhA archive.");
      let packed = le32(d, at + 7), name = "", folder = "", crc, data, next;
      if (level < 2) {
        const end = at + 22 + d[at + 21], header = at + d[at] + 2;
        name = text(d, at + 22, end);
        crc = le16(d, end);
        data = header;
        next = header;
      } else if (level === 2) {
        crc = le16(d, at + 21);
        next = at + 24;
        data = at + le16(d, at);
      } else {
        throw new Error("This LhA archive is of a kind this page can't open.");
      }
      if (level) {                          // extended headers
        const chain = level === 1 ? next - 2 : at + 24;
        for (let size = le16(d, chain), p = chain + 2; size > 2 && p + size <= d.length; ) {
          const value = [p + 1, p + size - 2];
          if (d[p] === 1) name = text(d, ...value);
          else if (d[p] === 2) folder = text(d, ...value);
          if (level === 1) { packed -= size; data += size; }
          p += size;
          size = le16(d, p - 2);
        }
      }
      if (data + packed > d.length) throw new Error("The archive is cut short: copy it to the phone again.");
      const start = data, bytes = packed;
      // Amiga archives may keep the file's comment after its name.
      const path = (folder + (folder && !/[\xff\/\\]$/.test(folder) ? "/" : "") + name).split("\0")[0].replace(/[\\\xff]/g, "/");
      if (method !== "-lhd-" && path && !path.endsWith("/")) files.push({
        path, size: original,
        read() {
          const body = d.subarray(start, start + bytes);
          if (method !== "-lh0-" && method !== "-lz4-" && !DICT[method]) throw new Error(`${path}: packed as ${method}, which this page can't open.`);
          const out = DICT[method] ? unlh(body, original, DICT[method]) : body.slice();
          if (crc16(out) !== crc) throw new Error(`${path} is damaged in the archive.`);
          return out;
        },
      });
      at = data + packed;
    }
    return files;
  }

  // ---- the slave: an AmigaDOS program of one part, needing no relocation ----------
  function slave(d) {
    const bad = () => { throw new Error("The install’s .slave file is damaged."); };
    if (d.length < 40 || be32(d, 0) !== 0x3f3 || be32(d, 8) !== 1 || be32(d, 24) !== 0x3e9) bad();
    const bytes = be32(d, 28) * 4;
    if (32 + bytes > d.length || bytes > 0xf000 || text(d, 36, 44) !== "WHDLOADS") bad();
    return d.subarray(32, 32 + bytes);
  }

  // ---- what the player picked ----------------------------------------------------
  const base = (path) => path.split("/").pop().toLowerCase();
  const NEEDED = ["wz", "wz-big.set", "wz-char.set", "wz-levels.dat", "wz-pic.fil", "wz-smal.set", "wz-war.spr", "wz-warzoneb.pic"];

  // From picked File objects, the .lha or its files: a Map of lower-case name to bytes.
  async function sort(picked) {
    const found = new Map(), bytes = async (f) => new Uint8Array(await f.arrayBuffer());
    const take = (name, read) => {
      if (name.endsWith(".slave")) name = "slave";
      if (name === "slave" || NEEDED.includes(name)) found.set(name, read());
    };
    for (const f of picked) {
      const d = await bytes(f);
      if (/^-l[hz][0-9ds]-$/.test(text(d, 2, 7))) for (const e of lha(d)) take(base(e.path), () => e.read());
      else take(base(f.name), () => d);
    }
    if (!found.has("wz")) throw new Error("That isn’t Warzone. Pick its WHDLoad install, for example WarZone_v1.1_Paradox_1212.lha.");
    const missing = [...NEEDED, "slave"].filter((n) => !found.has(n));
    if (missing.length) throw new Error(`Some of the game is missing: ${missing.join(", ")}. Pick the .lha file itself.`);
    slave(found.get("slave"));             // checks it
    return found;
  }

  return { lha, slave, sort };
})();
if (typeof module !== "undefined") module.exports = Files;
