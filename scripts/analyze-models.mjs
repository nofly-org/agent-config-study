import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadIndex, readData, pool, pct, countBy, uniq } from './lib.mjs';

const [dataDir, outDir, privDir] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
mkdirSync(privDir, { recursive: true });

const CALL = /\b(from_pretrained|SentenceTransformer|CrossEncoder|pipeline|snapshot_download|LLM|load_checkpoint_and_dispatch)\s*\(/g;
const callBody = (text, start) => {
  let depth = 1;
  let i = start;
  let q = null;
  while (i < text.length && i - start < 4000) {
    const c = text[i];
    if (q) { if (c === '\\') { i += 2; continue; } if (c === q) q = null; }
    else if (c === '"' || c === "'") q = c;
    else if (c === '(') depth++;
    else if (c === ')') { depth--; if (depth === 0) return text.slice(start, i); }
    i++;
  }
  return null;
};
const topArgs = (body) => {
  const out = [];
  let depth = 0;
  let q = null;
  let cur = '';
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (q) { cur += c; if (c === '\\') { cur += body[++i] ?? ''; continue; } if (c === q) q = null; continue; }
    if (c === '"' || c === "'") { q = c; cur += c; continue; }
    if ('([{'.includes(c)) depth++;
    if (')]}'.includes(c)) depth--;
    if (c === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
};
const lit = (s) => { const m = /^[rbuf]{0,2}(["'])((?:(?!\1).)*)\1$/s.exec((s ?? '').trim()); return m ? m[2] : null; };
const resolveIdent = (text, expr) => {
  expr = expr.trim();
  const id = /^[A-Za-z_]\w*$/.test(expr) ? expr : null;
  if (id) {
    const m = new RegExp(`^\\s*(?:self\\.)?${id}\\s*(?::\\s*[\\w\\[\\], ]+)?=\\s*(["'])([^"'\\n]+)\\1\\s*(#.*)?$`, 'm').exec(text);
    if (m) return m[2];
    const f = new RegExp(`\\b${id}\\s*:\\s*[\\w\\[\\], ]+=\\s*field\\([^)]*default\\s*=\\s*(["'])([^"'\\n]+)\\1`).exec(text);
    if (f) return f[2];
  }
  const attr = /^(?:self\.)?(?:args|opt|opts|cfg|config|hparams|params|model_args|script_args|training_args|FLAGS)\.(\w+)$/.exec(expr);
  if (attr) {
    const name = attr[1];
    const alts = uniq([name, name.replace(/_/g, '-')]).map((n) => n.replace(/[-]/g, '\\-')).join('|');
    const m = new RegExp(`add_argument\\(\\s*["']--(?:${alts})["'][^)]*?default\\s*=\\s*(["'])([^"'\\n]+)\\1`, 's').exec(text);
    if (m) return m[2];
    const d = new RegExp(`\\b${name}\\s*:\\s*[\\w\\[\\], ]+=\\s*(?:field\\([^)]*default\\s*=\\s*)?(["'])([^"'\\n]+)\\1`).exec(text);
    if (d) return d[2];
  }
  return null;
};
const LOCALISH = /^(models?|checkpoints?|ckpts?|outputs?|results?|weights?|pretrained(_models?)?|data|datasets?|saved(_models?)?|runs|logs|tmp|temp|exp|experiments?|local|path|your[-_]?\w*|my[-_]?\w*|user(name)?|org(anization)?|model[-_]?(name|path|id)|cache|downloads?|assets|resources|ckpt|save|output_dir|work_dirs?|artifacts?|base_models?|hf_models?|llms?|mnt|home|root|workspace|content|kaggle|drive|gdrive|tests?|fixtures?|examples?|dummy|fake|test-org|hf-internal-testing|internal-testing)$/i;
const HF_ID = /^[A-Za-z0-9][\w.-]{0,95}\/[\w.-]{1,96}$/;

const calls = [];
let files = 0;
for (const r of loadIndex(dataDir, 'models')) {
  if (!r.path.endsWith('.py')) continue;
  const text = readData(dataDir, r);
  if (text === null) continue;
  let any = false;
  for (const m of text.matchAll(CALL)) {
    const body = callBody(text, m.index + m[0].length);
    if (!body || !/trust_remote_code\s*=\s*True/.test(body)) continue;
    any = true;
    const args = topArgs(body);
    const kw = Object.fromEntries(args.filter((a) => /^\w+\s*=/.test(a)).map((a) => { const i = a.indexOf('='); return [a.slice(0, i).trim(), a.slice(i + 1).trim()]; }));
    const pos = args.find((a) => !/^\w+\s*=/.test(a) && !/^\*/.test(a));
    const expr = kw.pretrained_model_name_or_path ?? kw.model_name_or_path ?? kw.model ?? kw.repo_id ?? kw.model_id ?? kw.model_name_or_path ?? (m[1] === 'pipeline' ? (args[1] && !/^\w+\s*=/.test(args[1]) ? args[1] : null) : pos);
    let id = lit(expr);
    let how = id ? 'literal' : null;
    if (!id && expr) { id = resolveIdent(text, expr); how = id ? 'resolved' : 'dynamic'; }
    const revExpr = kw.revision;
    const rev = revExpr === undefined ? 'none' : lit(revExpr) ? (/^[0-9a-f]{40}$/i.test(lit(revExpr)) ? 'sha' : 'ref') : 'variable';
    const codeRev = kw.code_revision === undefined ? 'none' : lit(kw.code_revision) ? (/^[0-9a-f]{40}$/i.test(lit(kw.code_revision)) ? 'sha' : 'ref') : 'variable';
    let hub = null;
    if (id) {
      const clean = id.trim().replace(/^https?:\/\/huggingface\.co\//, '').replace(/\/$/, '');
      if (HF_ID.test(clean) && !LOCALISH.test(clean.split('/')[0]) && !/\.(bin|pt|pth|safetensors|ckpt|json|gguf)$/i.test(clean)) hub = clean;
      else if (/^[\w.-]+$/.test(clean) && !/[\\/]/.test(clean) && !LOCALISH.test(clean)) hub = clean;
    }
    calls.push({ file: r.id, repo: r.repo, path: r.path, fork: r.fork, fn: m[1], how, id: hub, rawId: id ? id.slice(0, 120) : null, rev, codeRev });
  }
  if (any) files++;
}

const cachePath = join(privDir, 'hf-cache.json');
const hf = existsSync(cachePath) ? JSON.parse(readFileSync(cachePath, 'utf8')) : { models: {}, ns: {} };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = async (url) => {
  for (let a = 0; a < 5; a++) {
    try {
      const res = await fetch(url, { headers: { 'user-agent': 'agent-config-research' }, redirect: 'follow' });
      if (res.status === 429) { await sleep(30000 * (a + 1)); continue; }
      let j = null;
      if (res.status === 200) { try { j = await res.json(); } catch {} }
      return { status: res.status, j };
    } catch { await sleep(3000); }
  }
  return { status: -1, j: null };
};
const ids = uniq(calls.map((c) => c.id).filter((x) => x && x.includes('/')));
await pool(ids.filter((id) => !hf.models[id] || hf.models[id].status < 0), 4, async (id) => {
  const { status, j } = await get(`https://huggingface.co/api/models/${id}`);
  hf.models[id] = { status, id: j?.id ?? null, gated: j?.gated ?? null, py: j?.siblings ? j.siblings.filter((s) => /\.py$/.test(s.rfilename)).length : null, lastModified: j?.lastModified ?? null };
});
const nsToCheck = uniq(ids.filter((id) => hf.models[id]?.status !== 200 || (hf.models[id]?.id && hf.models[id].id.toLowerCase() !== id.toLowerCase())).map((id) => id.split('/')[0]));
await pool(nsToCheck.filter((n) => !hf.ns[n] || hf.ns[n] < 0), 4, async (n) => {
  const u = await get(`https://huggingface.co/api/users/${n}/overview`);
  if (u.status === 200) { hf.ns[n] = 'user'; return; }
  const o = await get(`https://huggingface.co/api/organizations/${n}/overview`);
  hf.ns[n] = o.status === 200 ? 'org' : (u.status === 404 && o.status === 404) ? 'missing' : `unknown-${u.status}-${o.status}`;
});
writeFileSync(cachePath, JSON.stringify(hf));

for (const c of calls) {
  if (!c.id || !c.id.includes('/')) continue;
  const m = hf.models[c.id] ?? {};
  c.hfStatus = m.status ?? null;
  c.renamedTo = m.status === 200 && m.id && m.id.toLowerCase() !== c.id.toLowerCase() ? m.id : null;
  c.customCode = m.py ?? null;
  c.nsState = (m.status !== 200 || c.renamedTo) ? (hf.ns[c.id.split('/')[0]] ?? null) : 'exists';
}
writeFileSync(join(privDir, 'models-calls.jsonl'), calls.map((c) => JSON.stringify(c)).join('\n') + '\n');

const repos = (arr) => new Set(arr.map((c) => c.repo)).size;
const hubCalls = calls.filter((c) => c.id && c.id.includes('/'));
const notFound = hubCalls.filter((c) => c.hfStatus !== 200 && c.hfStatus !== null && c.hfStatus > 0);
const nsMissing = hubCalls.filter((c) => c.nsState === 'missing');
const stats = {
  generated: new Date().toISOString(),
  filesWithTrustRemoteCode: files,
  repos: repos(calls),
  calls: calls.length,
  byFunction: countBy(calls, (c) => c.fn),
  idResolution: countBy(calls, (c) => c.how ?? 'none'),
  hubCalls: hubCalls.length,
  hubCallRepos: repos(hubCalls),
  revision: countBy(calls, (c) => c.rev),
  revisionPinnedShaPct: pct(calls.filter((c) => c.rev === 'sha').length, calls.length),
  codeRevision: countBy(calls, (c) => c.codeRev),
  uniqueModels: ids.length,
  modelsFound: ids.filter((id) => hf.models[id]?.status === 200).length,
  modelsWithCustomCode: ids.filter((id) => (hf.models[id]?.py ?? 0) > 0).length,
  modelsNotFound: ids.filter((id) => hf.models[id]?.status !== 200).length,
  modelsNotFoundByStatus: countBy(ids.filter((id) => hf.models[id]?.status !== 200), (id) => hf.models[id]?.status),
  modelsRenamed: ids.filter((id) => hf.models[id]?.status === 200 && hf.models[id].id && hf.models[id].id.toLowerCase() !== id.toLowerCase()).length,
  notFoundRepos: repos(notFound),
  namespaceMissing: { models: uniq(nsMissing.map((c) => c.id)).length, namespaces: uniq(nsMissing.map((c) => c.id.split('/')[0])).length, repos: repos(nsMissing), renamedButOldNamespaceFree: uniq(nsMissing.filter((c) => c.renamedTo).map((c) => c.id)).length },
  namespaceStates: countBy(uniq(hubCalls.map((c) => c.id.split('/')[0])), (n) => hf.ns[n] ?? 'not-checked'),
  topNamespaces: Object.fromEntries(Object.entries(countBy(hubCalls, (c) => c.id.split('/')[0])).slice(0, 25)),
};
writeFileSync(join(outDir, 'models-stats.json'), JSON.stringify(stats, null, 2));
console.log(JSON.stringify(stats, null, 1));
