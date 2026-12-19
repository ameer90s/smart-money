// The shadow's own storage: a folder that is a checkout of its own branch (`shadow-data`). Nothing here writes to the
// main program's data branch; the main `data` branch is only read (universe list, Shariah cache, settings snapshot).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const DIR = path.resolve(process.env.SHADOW_DIR || 'shadow-data');
export const REF = path.resolve(process.env.REF_DIR || 'ref-data');
const p = (rel) => path.join(DIR, rel);

export function readJSON(rel, def = null) { try { return JSON.parse(fs.readFileSync(p(rel), 'utf8')); } catch { return def; } }
export function writeJSON(rel, obj) { fs.mkdirSync(path.dirname(p(rel)), { recursive: true }); fs.writeFileSync(p(rel), JSON.stringify(obj, null, 1)); }
export function exists(rel) { return fs.existsSync(p(rel)); }
export function readRef(rel, def = null) { try { return JSON.parse(fs.readFileSync(path.join(REF, rel), 'utf8')); } catch { return def; } }

const BRANCH = process.env.SHADOW_BRANCH || 'shadow-data'; // tests write to a branch of their own
const ID = ['-c', 'user.name=smart-money-shadow', '-c', 'user.email=smart-money-shadow@users.noreply.github.com'];
const git = (args) => execFileSync('git', [...ID, ...args], { cwd: DIR, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
export function sync(message = 'shadow') {
  if (!process.env.GIT_SYNC) return false;
  try {
    git(['add', '-A']);
    if (!git(['status', '--porcelain']).trim()) return true;
    git(['commit', '-q', '-m', `${message} [skip ci] [vercel skip]`]);
    try { git(['push', '-q', 'origin', `HEAD:${BRANCH}`]); } catch { git(['pull', '-q', '--rebase', '-X', 'theirs', 'origin', BRANCH]); git(['push', '-q', 'origin', `HEAD:${BRANCH}`]); }
    return true;
  } catch (e) { console.warn('shadow sync', e.stderr ? e.stderr.toString() : e.message); return false; }
}
