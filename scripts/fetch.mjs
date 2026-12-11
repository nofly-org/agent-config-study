import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [outDir, studyFilter] = process.argv.slice(2);
const maxBytes = 1024 * 1024;
const concurrency = Number(process.env.FETCH_CONCURRENCY ?? 6);
const indexPath = join(outDir, 'files-index.jsonl');
const seen = new Set(existsSync(indexPath) ? readFileSync(indexPath, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).id) : []);

const items = [];
const keys = new Set();
for (const f of readdirSync(outDir).filter((n) => /^search-.*\.jsonl$/.test(n))) {
  for (const line of readFileSync(join(outDir, f), 'utf8').split('\n').filter(Boolean)) {
    const it = JSON.parse(line);
    if (studyFilter && it.study !== studyFilter) continue;
    const key = `${it.study}|${it.repo}|${it.path}`;
    if (keys.has(key) || !it.commit) continue;
    keys.add(key);
    const id = createHash('sha1').update(key).digest('hex').slice(0, 20);
    if (!seen.has(id)) items.push({ ...it, id });
  }
}
console.log(`to fetch: ${items.length} (already have ${seen.size})`);

let next = 0;
let ok = 0;
let failed = 0;
const worker = async () => {
  while (next < items.length) {
    const it = items[next++];
    const url = `https://raw.githubusercontent.com/${it.repo}/${it.commit}/${it.path.split('/').map(encodeURIComponent).join('/')}`;
    let status = 0;
    let bytes = 0;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(url, { headers: { 'user-agent': 'agent-config-research' } });
        status = res.status;
        if (res.status === 200) {
          const buf = Buffer.from(await res.arrayBuffer());
          bytes = buf.length;
          if (bytes <= maxBytes) {
            mkdirSync(join(outDir, 'files', it.study), { recursive: true });
            writeFileSync(join(outDir, 'files', it.study, `${it.id}.bin`), buf);
          } else status = 413;
          break;
        }
        if (res.status === 404) break;
      } catch (e) {
        status = -1;
      }
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
    if (status === 200) ok++; else failed++;
    appendFileSync(indexPath, JSON.stringify({ id: it.id, study: it.study, repo: it.repo, path: it.path, blob: it.blob, commit: it.commit, fork: it.fork, q: it.q, status, bytes }) + '\n');
    if ((ok + failed) % 500 === 0) console.log(`${new Date().toISOString().slice(11, 19)} fetched ${ok} ok, ${failed} failed`);
  }
};
await Promise.all(Array.from({ length: concurrency }, worker));
console.log(`fetch done: ${ok} ok, ${failed} failed`);
