// The child's own storage: a folder that is a checkout of its own branch (`child-data`). Nothing here touches the main
// program's data branch.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';

export const DIR = path.resolve(process.env.CHILD_DIR || 'child-data');
export const REF = path.resolve(process.env.REF_DIR || 'ref-data'); // read-only checkout of the main `data` branch
const p = (rel) => path.join(DIR, rel);

export function readJSON(rel, def = null) { try { return JSON.parse(fs.readFileSync(p(rel), 'utf8')); } catch { return def; } }
export function writeJSON(rel, obj) { fs.mkdirSync(path.dirname(p(rel)), { recursive: true }); fs.writeFileSync(p(rel), JSON.stringify(obj)); }
export function readRef(rel, def = null) { try { return JSON.parse(fs.readFileSync(path.join(REF, rel), 'utf8')); } catch { return def; } }
export function listRef(rel) { try { return fs.readdirSync(path.join(REF, rel)); } catch { return []; } }

// A stored day: bars as arrays [t, o, h, l, c, v] inside a gzip file (about 20x smaller than JSON text).
export function saveDay(day) {
  const o = { ...day, symbols: day.symbols.map((s) => ({ ...s, bars: s.bars.map((b) => [Date.parse(b.t), b.o, b.h, b.l, b.c, b.v]) })) };
  fs.mkdirSync(p('bars'), { recursive: true });
  fs.writeFileSync(p(`bars/${day.day}.json.gz`), zlib.gzipSync(JSON.stringify(o)));
}
export function loadDay(ymd) {
  try {
    const o = JSON.parse(zlib.gunzipSync(fs.readFileSync(p(`bars/${ymd}.json.gz`))).toString());
    return { ...o, symbols: o.symbols.map((s) => ({ ...s, bars: s.bars.map(([t, op, h, l, c, v]) => ({ t, o: op, h, l, c, v })) })) };
  } catch { return null; }
}
export function storedDays() { try { return fs.readdirSync(p('bars')).filter((f) => f.endsWith('.json.gz')).map((f) => f.slice(0, 10)).sort(); } catch { return []; } }
export function prune(keep = 60) { for (const d of storedDays().slice(0, -keep)) { try { fs.unlinkSync(p(`bars/${d}.json.gz`)); } catch { /* already gone */ } } }

const ID = ['-c', 'user.name=smart-money-child', '-c', 'user.email=smart-money-child@users.noreply.github.com'];
const git = (args) => execFileSync('git', [...ID, ...args], { cwd: DIR, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
export function sync(message = 'child') {
  if (!process.env.GIT_SYNC) return false;
  try {
    git(['add', '-A']);
    if (!git(['status', '--porcelain']).trim()) return true;
    git(['commit', '-q', '-m', `${message} [skip ci] [vercel skip]`]);
    try { git(['push', '-q', 'origin', 'HEAD:child-data']); } catch { git(['pull', '-q', '--rebase', '-X', 'theirs', 'origin', 'child-data']); git(['push', '-q', 'origin', 'HEAD:child-data']); }
    return true;
  } catch (e) { console.warn('child sync', e.stderr ? e.stderr.toString() : e.message); return false; }
}

// The main universe file lists objects ({ s: 'NVDA', ... }); older copies may hold plain strings. Returns the set of symbols.
export function universeSyms(ref) {
  return new Set(((ref && ref.symbols) || []).map((x) => (typeof x === 'string' ? x : x && x.s)).filter(Boolean));
}
