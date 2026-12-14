// Fastest Top-10 Word Frequency Sprint in Node.
//
// Reads the single /input/<id>.in file (ASCII: lowercase a-z words separated
// by spaces, tabs, LFs and CRs) and writes the ten most frequent words to
// /output/<id>.out, highest count first, ties in ascending lexicographic
// order. MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR override the directories
// (the grade-local process driver hands them over that way).
//
// Speed design:
// - One pass over the raw bytes. Whitespace bytes are all < 97 and letters
//   are 97..122, so a single comparison classifies each byte.
// - A word of up to 11 letters is packed into one exact integer, base 27
//   with digits 1..26 (27^11 < 2^53, so a double holds it exactly, and the
//   code alone identifies the word: different lengths occupy disjoint
//   ranges). No string is allocated per occurrence.
// - Words of 1..3 letters count in a direct-indexed Int32Array; words of
//   4..11 letters count in a custom open-addressing hash table keyed by the
//   packed code (full key comparison on probe, never hash-only); words of
//   12+ letters (rare) count in a Map keyed by the string itself, so long
//   words sharing a 2,999-letter prefix stay distinct.
// - Top-10 selection never materialises every distinct word: one scan finds
//   the 10th-highest count, a second collects the words above it plus the
//   lexicographically smallest of those tied at it. For packed codes,
//   code * 27^(11-len) left-aligns the digits, and that number's order is
//   exactly lexicographic order (a prefix word has trailing zero digits and
//   so sorts before any word it begins).
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';

const POW27 = [1, 27, 729, 19683, 531441, 14348907, 387420489, 10460353203,
  282429536481, 7625597484987, 205891132094649, 5559060566555523];

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const name = readdirSync(inDir).find((f) => f.endsWith('.in'));
const buf = readFileSync(inDir + '/' + name);
const n = buf.length;

// Hash table sized from the input length; grows (rehash) if the distinct
// count ever passes 70% load, so all-distinct inputs stay correct.
let cap = 4096;
while (cap * 2 <= n / 12) cap *= 2;
let mask = cap - 1;
let distinct = 0;
let keys = new Float64Array(cap);
let counts = new Int32Array(cap);
const direct = new Int32Array(19683); // codes of 1..3-letter words
const long = new Map(); // 12+ letter words, keyed by the word itself

function grow() {
  const ok = keys, oc = counts, ocap = cap;
  cap *= 2; mask = cap - 1;
  keys = new Float64Array(cap);
  counts = new Int32Array(cap);
  for (let j = 0; j < ocap; j++) {
    const k = ok[j];
    if (k !== 0) {
      let h = (Math.imul((k >>> 0) ^ (k / 4294967296), 0x85ebca6b) >>> 0) & mask;
      while (keys[h] !== 0) h = (h + 1) & mask;
      keys[h] = k; counts[h] = oc[j];
    }
  }
}

let i = 0;
while (i < n) {
  while (i < n && buf[i] < 97) i++; // skip whitespace
  if (i >= n) break;
  const s = i;
  let code = 0;
  let c;
  while (i < n && (c = buf[i]) >= 97) { code = code * 27 + (c - 96); i++; }
  const len = i - s;
  if (len <= 3) {
    direct[code]++;
  } else if (len <= 11) {
    let h = (Math.imul((code >>> 0) ^ (code / 4294967296), 0x85ebca6b) >>> 0) & mask;
    for (;;) {
      const ek = keys[h];
      if (ek === code) { counts[h]++; break; }
      if (ek === 0) {
        keys[h] = code; counts[h] = 1;
        if (++distinct > cap * 0.7) grow();
        break;
      }
      h = (h + 1) & mask;
    }
  } else {
    const w = buf.toString('latin1', s, i);
    long.set(w, (long.get(w) || 0) + 1);
  }
}

// The 10th-highest count (0 when fewer than ten distinct words).
const topC = new Int32Array(10);
for (let j = 0; j < cap; j++) {
  const c = counts[j];
  if (c > topC[9]) { let p = 9; while (p > 0 && topC[p - 1] < c) { topC[p] = topC[p - 1]; p--; } topC[p] = c; }
}
for (let j = 0; j < direct.length; j++) {
  const c = direct[j];
  if (c > topC[9]) { let p = 9; while (p > 0 && topC[p - 1] < c) { topC[p] = topC[p - 1]; p--; } topC[p] = c; }
}
for (const c of long.values()) {
  if (c > topC[9]) { let p = 9; while (p > 0 && topC[p - 1] < c) { topC[p] = topC[p - 1]; p--; } topC[p] = c; }
}
const c10 = topC[9];

function decode(code) {
  const ch = [];
  while (code > 0) {
    const d = code % 27;
    ch.push(String.fromCharCode(96 + d));
    code = (code - d) / 27;
  }
  return ch.reverse().join('');
}

// Candidates: [word, count] for everything that makes the top ten.
const cand = [];
let greater = 0;
for (let j = 0; j < cap; j++) {
  const c = counts[j];
  if (c > c10) { greater++; cand.push([decode(keys[j]), c]); }
}
for (let j = 0; j < direct.length; j++) {
  const c = direct[j];
  if (c > c10) { greater++; cand.push([decode(j), c]); }
}
for (const [w, c] of long) {
  if (c > c10) { greater++; cand.push([w, c]); }
}

const need = 10 - greater;
if (need > 0 && c10 > 0) {
  if (long.size === 0) {
    // Keep the `need` lexicographically smallest packed codes tied at c10,
    // comparing left-aligned codes (numeric order = lexicographic order).
    const kept = []; // [aligned, code], sorted ascending by aligned
    const consider = (code) => {
      let l = 1;
      while (code >= POW27[l]) l++;
      const a = code * POW27[11 - l];
      if (kept.length < need) {
        let p = kept.length;
        kept.push([a, code]);
        while (p > 0 && kept[p - 1][0] > a) { kept[p] = kept[p - 1]; p--; }
        kept[p] = [a, code];
      } else if (a < kept[need - 1][0]) {
        let p = need - 1;
        while (p > 0 && kept[p - 1][0] > a) { kept[p] = kept[p - 1]; p--; }
        kept[p] = [a, code];
      }
    };
    for (let j = 0; j < cap; j++) if (counts[j] === c10) consider(keys[j]);
    for (let j = 0; j < direct.length; j++) if (direct[j] === c10) consider(j);
    for (const [, code] of kept) cand.push([decode(code), c10]);
  } else {
    // Long words take part in the tie: materialise only the tied words.
    const ties = [];
    for (let j = 0; j < cap; j++) if (counts[j] === c10) ties.push(decode(keys[j]));
    for (let j = 0; j < direct.length; j++) if (direct[j] === c10) ties.push(decode(j));
    for (const [w, c] of long) if (c === c10) ties.push(w);
    ties.sort();
    for (let j = 0; j < Math.min(need, ties.length); j++) cand.push([ties[j], c10]);
  }
}

cand.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
writeFileSync(outDir + '/' + name.slice(0, -3) + '.out',
  cand.map((r) => r[0] + ' ' + r[1]).join('\n') + (cand.length ? '\n' : ''));
