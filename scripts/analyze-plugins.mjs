import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadIndex, readData, parseJson, hookCommands, judgeHook, packageUses, secretsInText, registryCheck, pool, pct, countBy, uniq } from './lib.mjs';

const [dataDir, outDir, privDir] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
mkdirSync(privDir, { recursive: true });

const kindOf = (p) => {
  const s = p.replace(/\\/g, '/').toLowerCase();
  const base = s.split('/').pop();
  if (base === 'marketplace.json' && /(^|\/)\.claude-plugin\//.test(s)) return 'marketplace';
  if (base === 'plugin.json' && /(^|\/)\.claude-plugin\//.test(s)) return 'plugin';
  if (base === 'hooks.json' && /(^|\/)\.cursor\//.test(s)) return 'cursor-hooks';
  if (base === 'hooks.json') return 'plugin-hooks';
  if (base === 'manifest.json') return 'mcp-bundle';
  if (base === 'gemini-extension.json') return 'gemini-extension';
  return null;
};

const serverUses = (servers) => {
  if (!servers || typeof servers !== 'object' || Array.isArray(servers)) return [];
  return Object.values(servers).flatMap((s) => (s && typeof s === 'object' && typeof s.command === 'string' ? packageUses([s.command, ...(Array.isArray(s.args) ? s.args.map(String) : [])].join(' ')) : []));
};

const ghRepo = (s) => {
  const m = /^(?:https?:\/\/|git@|git\+https?:\/\/)?(?:www\.)?github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?(?:#.*)?$/i.exec(s.trim());
  return m ? `${m[1]}/${m[2]}` : null;
};

const sourceOf = (src) => {
  if (typeof src === 'string') {
    if (/^(\.{1,2}\/|\/|\.$)/.test(src)) return { type: 'local' };
    const gh = ghRepo(src);
    if (gh) return { type: 'github', repo: gh, pin: 'none' };
    return /^https?:|^git[@+:]/.test(src) ? { type: 'git', pin: 'none' } : { type: 'local' };
  }
  if (!src || typeof src !== 'object') return { type: 'unknown' };
  const sha = [src.sha, src.commit, src.ref].find((x) => typeof x === 'string' && /^[0-9a-f]{40}$/i.test(x));
  const pin = sha ? 'sha' : (src.ref || src.tag || src.branch || src.version) ? 'ref' : 'none';
  if (src.source === 'github' || src.repo) { const repo = typeof src.repo === 'string' ? (ghRepo(src.repo) ?? src.repo.replace(/\.git$/, '')) : null; return { type: 'github', repo, pin }; }
  if (src.source === 'url' || src.source === 'git' || src.url) { const repo = typeof src.url === 'string' ? ghRepo(src.url) : null; return { type: repo ? 'github' : 'git', repo, pin }; }
  if (src.source === 'npm' || src.package) return { type: 'npm', pkg: src.package ?? null, pin: src.version && /^\d+\.\d+\.\d+$/.test(src.version) ? 'exact' : 'none' };
  if (typeof src.path === 'string') return { type: 'local' };
  return { type: 'unknown' };
};

const rows = [];
for (const r of loadIndex(dataDir, 'plugins')) {
  const kind = kindOf(r.path);
  if (!kind) continue;
  const text = readData(dataDir, r);
  if (text === null) continue;
  const obj = parseJson(text);
  if (!obj || typeof obj !== 'object') continue;
  const row = { id: r.id, repo: r.repo, path: r.path, kind, fork: r.fork };
  row.secrets = secretsInText(text, kind).map((x) => ({ type: x.type, h: x.h }));
  if (kind === 'marketplace') {
    const plugins = Array.isArray(obj.plugins) ? obj.plugins.filter((p) => p && typeof p === 'object') : [];
    row.plugins = plugins.length;
    row.sources = plugins.map((p) => ({ name: typeof p.name === 'string' ? p.name : null, ...sourceOf(p.source) }));
    row.inlineHooks = plugins.filter((p) => p.hooks && typeof p.hooks === 'object').length;
    row.inlineMcp = plugins.filter((p) => p.mcpServers && typeof p.mcpServers === 'object').length;
    row.strictFalse = plugins.filter((p) => p.strict === false).length;
    row.uses = plugins.flatMap((p) => serverUses(p.mcpServers));
    row.hooks = plugins.flatMap((p) => hookCommands(p.hooks?.hooks ?? p.hooks)).map((h) => ({ ...h, ...judgeHook(h) }));
  } else if (kind === 'plugin') {
    row.components = ['commands', 'agents', 'hooks', 'mcpServers', 'skills', 'outputStyles', 'lspServers'].filter((k) => obj[k] !== undefined);
    row.uses = serverUses(obj.mcpServers);
    row.hooks = obj.hooks && typeof obj.hooks === 'object' ? hookCommands(obj.hooks.hooks ?? obj.hooks).map((h) => ({ ...h, ...judgeHook(h) })) : [];
  } else if (kind === 'plugin-hooks' || kind === 'cursor-hooks') {
    row.hooks = hookCommands(obj.hooks ?? obj).map((h) => ({ ...h, ...judgeHook(h) }));
    row.uses = [];
  } else if (kind === 'mcp-bundle') {
    const cfg = obj.server?.mcp_config;
    if (!obj.server && !obj.dxt_version && !obj.manifest_version) continue;
    row.serverType = obj.server?.type ?? null;
    row.uses = cfg && typeof cfg.command === 'string' ? packageUses([cfg.command, ...(Array.isArray(cfg.args) ? cfg.args.map(String) : [])].join(' ')) : [];
    row.sensitiveConfig = obj.user_config && typeof obj.user_config === 'object' ? Object.values(obj.user_config).filter((u) => u?.sensitive === true).length : 0;
    row.hooks = [];
  } else if (kind === 'gemini-extension') {
    row.uses = serverUses(obj.mcpServers);
    row.servers = obj.mcpServers && typeof obj.mcpServers === 'object' ? Object.keys(obj.mcpServers).length : 0;
    row.hooks = [];
  }
  rows.push(row);
}

const reg = await registryCheck(join(privDir, 'registry-cache.json'), rows.flatMap((x) => [...x.uses, ...x.hooks.flatMap((h) => h.runners)]));
for (const x of rows) { for (const u of x.uses) Object.assign(u, reg.judge(u)); for (const h of x.hooks) for (const u of h.runners) Object.assign(u, reg.judge(u)); }

const cachePath = join(privDir, 'github-cache.json');
const gcache = existsSync(cachePath) ? JSON.parse(readFileSync(cachePath, 'utf8')) : { repos: {}, users: {} };
const gh = (path) => new Promise((res) => execFile('gh', ['api', path, '--jq', '{full_name: .full_name, login: .login, type: .type, archived: .archived}'], { maxBuffer: 1 << 24 }, (e, so, se) => {
  if (!e) { try { return res({ status: 200, ...JSON.parse(so) }); } catch { return res({ status: 200 }); } }
  const msg = String(se || e.message);
  res({ status: /HTTP 404|Not Found/i.test(msg) ? 404 : /HTTP 451|blocked|DMCA/i.test(msg) ? 451 : /rate limit|HTTP 403|HTTP 429/i.test(msg) ? 429 : -1, msg: msg.slice(0, 120) });
}));
const extRepos = uniq(rows.filter((x) => x.kind === 'marketplace').flatMap((x) => x.sources.filter((s) => s.type === 'github' && s.repo).map((s) => s.repo.toLowerCase())));
const ghGraphql = (query) => new Promise((res) => execFile('gh', ['api', 'graphql', '-f', `query=${query}`], { maxBuffer: 1 << 26 }, (e, so) => {
  let j = null;
  try { j = JSON.parse(so); } catch {}
  res(j?.data ?? null);
}));
const todoRepos = extRepos.filter((k) => !gcache.repos[k] || gcache.repos[k].status < 0 || gcache.repos[k].status === 429);
for (let i = 0; i < todoRepos.length; i += 50) {
  const chunk = todoRepos.slice(i, i + 50);
  const q = '{' + chunk.map((k, n) => { const [o, r] = k.split('/'); return `r${n}: repository(owner: ${JSON.stringify(o ?? '')}, name: ${JSON.stringify(r ?? '')}) { nameWithOwner isArchived }`; }).join(' ') + '}';
  const data = await ghGraphql(q);
  if (!data) continue;
  chunk.forEach((k, n) => { const r = data[`r${n}`]; if (r) gcache.repos[k] = { status: 200, full_name: r.nameWithOwner, archived: r.isArchived }; });
}
await pool(extRepos.filter((k) => !gcache.repos[k] || ![200, 404, 451].includes(gcache.repos[k].status)), 4, async (k) => {
  let r = await gh(`repos/${k}`);
  if (r.status === 429) { await new Promise((s) => setTimeout(s, 60000)); r = await gh(`repos/${k}`); }
  gcache.repos[k] = r;
});
const owners = uniq(extRepos.filter((k) => gcache.repos[k]?.status === 404 || (gcache.repos[k]?.status === 200 && gcache.repos[k].full_name && gcache.repos[k].full_name.toLowerCase() !== k)).map((k) => k.split('/')[0]));
await pool(owners.filter((o) => !gcache.users[o] || gcache.users[o].status < 0 || gcache.users[o].status === 429), 4, async (o) => { gcache.users[o] = await gh(`users/${o}`); });
writeFileSync(cachePath, JSON.stringify(gcache));
for (const x of rows.filter((y) => y.kind === 'marketplace')) {
  for (const s of x.sources.filter((y) => y.type === 'github' && y.repo)) {
    const k = s.repo.toLowerCase();
    const g = gcache.repos[k] ?? {};
    s.repoStatus = g.status ?? null;
    s.renamed = g.status === 200 && g.full_name && g.full_name.toLowerCase() !== k ? g.full_name : null;
    const owner = k.split('/')[0];
    s.ownerMissing = (g.status === 404 || s.renamed) ? gcache.users[owner]?.status === 404 : false;
    s.ownerRenamedAway = !!(s.renamed && s.renamed.toLowerCase().split('/')[0] !== owner && gcache.users[owner]?.status === 404);
  }
}

writeFileSync(join(privDir, 'plugins-files.jsonl'), rows.map((x) => JSON.stringify(x)).join('\n') + '\n');

const repos = (arr) => new Set(arr.map((x) => x.repo)).size;
const mk = rows.filter((x) => x.kind === 'marketplace');
const srcs = mk.flatMap((x) => x.sources.map((s) => ({ ...s, repo0: x.repo })));
const ext = srcs.filter((s) => ['github', 'git', 'npm'].includes(s.type));
const pl = rows.filter((x) => x.kind === 'plugin');
const hk = rows.filter((x) => x.kind === 'plugin-hooks' || x.kind === 'cursor-hooks');
const allHooks = rows.flatMap((x) => x.hooks.map((h) => ({ ...h, kind: x.kind, repo: x.repo })));
const uses = rows.flatMap((x) => [...x.uses, ...x.hooks.flatMap((h) => h.runners)].map((u) => ({ ...u, kind: x.kind, repo: x.repo })));
const stats = {
  generated: new Date().toISOString(),
  byKind: countBy(rows, (x) => x.kind),
  marketplaces: {
    files: mk.length,
    repos: repos(mk),
    plugins: srcs.length,
    sourceTypes: countBy(srcs, (s) => s.type),
    external: ext.length,
    externalPin: countBy(ext, (s) => s.pin),
    externalUnpinnedPct: pct(ext.filter((s) => s.pin === 'none').length, ext.length),
    marketplacesWithExternal: mk.filter((x) => x.sources.some((s) => ['github', 'git', 'npm'].includes(s.type))).length,
    githubSourcesUnique: extRepos.length,
    githubMissing: uniq(srcs.filter((s) => s.repoStatus === 404).map((s) => s.repo.toLowerCase())).length,
    githubRenamed: uniq(srcs.filter((s) => s.renamed).map((s) => s.repo.toLowerCase())).length,
    ownerMissing: uniq(srcs.filter((s) => s.ownerMissing).map((s) => s.repo.toLowerCase())).length,
    ownerMissingMarketplaces: new Set(srcs.filter((s) => s.ownerMissing).map((s) => s.repo0)).size,
    ownerRenamedAway: uniq(srcs.filter((s) => s.ownerRenamedAway).map((s) => s.repo.toLowerCase())).length,
    inlineHooks: mk.filter((x) => x.inlineHooks).length,
    inlineMcp: mk.filter((x) => x.inlineMcp).length,
  },
  plugins: { files: pl.length, repos: repos(pl), components: countBy(pl.flatMap((x) => x.components), (c) => c), withHooks: pl.filter((x) => x.components.includes('hooks')).length, withMcp: pl.filter((x) => x.components.includes('mcpServers')).length },
  hookFiles: { files: hk.length, repos: repos(hk), byKind: countBy(hk, (x) => x.kind) },
  hooks: {
    total: allHooks.length,
    byEvent: countBy(allHooks, (h) => h.event),
    runsScript: allHooks.filter((h) => h.script).length,
    network: allHooks.filter((h) => h.network).length,
    networkByEvent: countBy(allHooks.filter((h) => h.network), (h) => h.event),
    remoteExec: allHooks.filter((h) => h.remoteExec).length,
    runnerHooks: allHooks.filter((h) => h.runners.length).length,
  },
  packages: {
    refs: uses.length,
    unpinnedPct: pct(uses.filter((u) => u.pin !== 'exact').length, uses.length),
    missing: uniq(uses.filter((u) => u.missing).map((u) => `${u.kind}|${u.name}`)).length,
    missingRepos: new Set(uses.filter((u) => u.missing).map((u) => u.repo)).size,
    malicious: new Set(uses.filter((u) => u.malPackage?.length || (u.malHistory?.length && u.pin !== 'exact')).map((u) => u.repo)).size,
  },
  bundles: { files: rows.filter((x) => x.kind === 'mcp-bundle').length, serverType: countBy(rows.filter((x) => x.kind === 'mcp-bundle'), (x) => x.serverType), withSensitiveConfig: rows.filter((x) => x.kind === 'mcp-bundle' && x.sensitiveConfig).length },
  geminiExtensions: { files: rows.filter((x) => x.kind === 'gemini-extension').length, withServers: rows.filter((x) => x.kind === 'gemini-extension' && x.servers).length },
  secrets: { files: rows.filter((x) => x.secrets.length).length, byType: countBy(rows.flatMap((x) => uniq(x.secrets.map((s) => s.type))), (t) => t) },
};
writeFileSync(join(outDir, 'plugins-stats.json'), JSON.stringify(stats, null, 2));
console.log(JSON.stringify(stats, null, 1));
