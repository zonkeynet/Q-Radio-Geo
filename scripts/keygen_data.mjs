#!/usr/bin/env node
// Writes a dedicated key outside any checkout. stdout contains its public anchor only.
import { randomBytes } from 'node:crypto';
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadKey } from './sign_news.mjs';
try {
    const [option, path] = process.argv.slice(2);
    if (!['--out', '--inspect'].includes(option) || !path || process.argv.length !== 4) throw Error('arguments');
    const target = resolve(path);
    let parent = dirname(target);
    while (!existsSync(parent) && dirname(parent) !== parent) parent = dirname(parent);
    let inRepo = false;
    try { inRepo = execFileSync('git', ['-C', parent, 'rev-parse', '--is-inside-work-tree'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() === 'true'; } catch { /* a private directory outside Git */ }
    if (inRepo) throw Error('key must be outside a checkout');
    let record;
    if (option === '--inspect') record = JSON.parse(readFileSync(target, 'utf8'));
    else {
        record = { type: 'ed25519', private: randomBytes(32).toString('base64') };
        record.public = loadKey(record).publicHex;
        mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
        writeFileSync(target, JSON.stringify(record) + '\n', { flag: 'wx', mode: 0o600 });
    }
    const key = loadKey(record);
    console.log(JSON.stringify({ keyid: key.keyid, public: key.publicHex }));
} catch { console.error('Data key setup failed. Use --out with a new private path outside Git, or --inspect with an existing key.'); process.exitCode = 1; }
