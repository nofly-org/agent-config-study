import { execFile } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const [planPath, outDir] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const plan = JSON.parse(readFileSync(planPath, 'utf8'));
const statePath = join(outDir, 'search-state.json');
const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : { done: {}, totals: {} };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const gap = 6700;

const run = (q, page) => new Promise((resolve) => {
  execFile('gh', ['api', '-X', 'GET', 'search/code', '-f', `q=${q}`, '-f', 'per_page=100', '-f', `page=${page}`], { maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
    resolve({ ok: !err, stdout, stderr: String(stderr || (err && err.message) || '') });
  });
});

const fetchPage = async (q, page) => {
  for (let attempt = 0; attempt < 8; attempt++) {
    const r = await run(q, page);
    if (r.ok) return JSON.parse(r.stdout);
    if (/rate limit|secondary|abuse|HTTP 403|HTTP 429/i.test(r.stderr)) {
      console.log(`rate-limited on "${q}" p${page}, waiting 65s`);
      await sleep(65000);
      continue;
    }
    if (/HTTP 422/.test(r.stderr)) return { error: r.stderr.slice(0, 300) };
    console.log(`error on "${q}" p${page}: ${r.stderr.slice(0, 200)}; retry in 20s`);
    await sleep(20000);
  }
  return { error: 'gave up' };
};

let requests = 0;
for (const entry of plan) {
  for (const shard of entry.shards) {
    const q = `${entry.q} ${shard}`.trim();
    for (let page = 1; page <= 10; page++) {
      const key = `${q}|${page}`;
      if (state.done[key] !== undefined) {
        if (state.done[key] < 100) break;
        continue;
      }
      if (requests > 0) await sleep(gap);
      requests++;
      const res = await fetchPage(q, page);
      if (res.error) {
        console.log(`skip "${q}" p${page}: ${res.error}`);
        state.done[key] = 0;
        writeFileSync(statePath, JSON.stringify(state));
        break;
      }
      state.totals[q] = res.total_count;
      const items = res.items || [];
      for (const it of items) {
        const m = /\/blob\/([0-9a-f]{40})\//.exec(it.html_url || '');
        appendFileSync(join(outDir, `search-${entry.study}.jsonl`), JSON.stringify({
          study: entry.study, q, page, repo: it.repository.full_name, path: it.path, blob: it.sha, commit: m ? m[1] : null, fork: it.repository.fork,
        }) + '\n');
      }
      state.done[key] = items.length;
      writeFileSync(statePath, JSON.stringify(state));
      console.log(`${new Date().toISOString().slice(11, 19)} ${entry.study} "${q}" p${page}: ${items.length} items (total ${res.total_count}${res.incomplete_results ? ', incomplete' : ''})`);
      if (items.length < 100 || page * 100 >= Math.min(res.total_count, 1000)) break;
    }
  }
}
console.log(`search done, ${requests} requests`);
