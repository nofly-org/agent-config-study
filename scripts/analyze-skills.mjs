import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { loadIndex, readData, frontmatter, toolList, parseBashRule, shellCommandsInMarkdown, packageUses, REMOTE_EXEC, HIDDEN, secretsInText, urlsIn, hostOf, isLocalHost, registryCheck, scanScript, BINARY_EXT, ARCHIVE_EXT, SCRIPT_EXT, pct, countBy, uniq } from './lib.mjs';

const [mode, dataDir, outDir, privDir, study = 'skills'] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
mkdirSync(privDir, { recursive: true });

const loc = (p) => {
  const s = p.replace(/\\/g, '/');
  if (/(^|\/)\.claude\/skills\//.test(s)) return 'claude-project';
  if (/(^|\/)\.github\/skills\//.test(s)) return 'copilot';
  if (/(^|\/)\.codex\/skills\//.test(s)) return 'codex';
  if (/(^|\/)\.agents\/skills\//.test(s)) return 'agents';
  if (/(^|\/)\.cursor\/skills\//.test(s)) return 'cursor';
  if (/(^|\/)plugins\/[^/]+\/skills\//.test(s)) return 'plugin';
  return 'other';
};
const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');

const index = loadIndex(dataDir, study).filter((r) => /(^|\/)SKILL\.md$/.test(r.path));
const treesPath = join(privDir, 'skill-trees.jsonl');
const blobsDir = join(privDir, 'skill-blobs');

if (mode === 'prep-dirs') {
  const want = uniq(index.map((r) => `${r.repo}|${r.commit}|${dirOf(r.path)}`)).map((k) => { const [repo, commit, dir] = k.split('|'); return { repo, commit, dir }; });
  writeFileSync(join(privDir, 'skill-dirs.json'), JSON.stringify(want));
  console.log(`skill dirs: ${want.length}`);
  process.exit(0);
}

const trees = new Map();
if (existsSync(treesPath)) for (const l of readFileSync(treesPath, 'utf8').split('\n').filter(Boolean)) { const j = JSON.parse(l); trees.set(`${j.repo}|${j.commit}|${j.dir}`, j); }

if (mode === 'prep-blobs') {
  const want = [];
  for (const t of trees.values()) {
    const scripts = t.entries.filter((e) => e.type === 'blob' && SCRIPT_EXT.test(e.path) && !e.binary && (e.size ?? 0) <= 300000 && (e.size ?? 0) > 0);
    scripts.sort((a, b) => (/\/scripts\//.test(b.path) ? 1 : 0) - (/\/scripts\//.test(a.path) ? 1 : 0));
    for (const e of scripts.slice(0, 8)) want.push({ repo: t.repo, commit: t.commit, path: e.path, tag: t.dir });
  }
  writeFileSync(join(privDir, 'skill-blob-list.json'), JSON.stringify(want));
  console.log(`script blobs to fetch: ${want.length}`);
  process.exit(0);
}

const blobIndex = new Map();
if (existsSync(join(blobsDir, 'blobs-index.jsonl'))) for (const l of readFileSync(join(blobsDir, 'blobs-index.jsonl'), 'utf8').split('\n').filter(Boolean)) { const j = JSON.parse(l); if (j.status === 200) blobIndex.set(`${j.repo}|${j.commit}|${j.path}`, j.id); }

const RAW_HOST = /raw\.githubusercontent\.com|gist\.githubusercontent\.com|gist\.github\.com\/[^/\s]+\/[a-f0-9]+\/raw|pastebin\.com\/raw|transfer\.sh|paste\.ee|hastebin|0x0\.st|termbin/i;
const skills = [];
const hiddenSamples = [];
for (const r of index) {
  const text = readData(dataDir, r);
  if (text === null) continue;
  const { fm, body } = frontmatter(text);
  const norm = text.replace(/\s+/g, ' ').trim();
  const s = { id: r.id, repo: r.repo, path: r.path, fork: r.fork, loc: loc(r.path), hash: createHash('sha1').update(norm).digest('hex').slice(0, 16), bytes: text.length };
  s.hasFrontmatter = !!fm;
  s.name = fm?.name ?? null;
  const tools = toolList(fm?.['allowed-tools'] ?? fm?.['allowed_tools'] ?? fm?.allowedTools);
  s.allowedTools = tools;
  const rules = (tools ?? []).map(parseBashRule).filter(Boolean);
  s.bashAny = rules.some((x) => x.any);
  s.bashAnyBare = rules.some((x) => x.any && x.base === '*');
  s.bashAnyVia = uniq(rules.filter((x) => x.any && x.base !== '*').map((x) => x.base.toLowerCase()));
  s.bashNetwork = rules.some((x) => x.network);
  s.bashRules = rules.length;
  s.hasHooks = !!fm && Object.prototype.hasOwnProperty.call(fm, 'hooks');
  s.modelInvocationOff = fm?.['disable-model-invocation'] === 'true';
  const cmds = shellCommandsInMarkdown(body);
  s.commands = cmds.length;
  s.uses = cmds.flatMap((c) => packageUses(c.cmd));
  s.remoteExec = cmds.some((c) => REMOTE_EXEC.test(c.cmd));
  s.rawFetch = cmds.some((c) => RAW_HOST.test(c.cmd));
  const comments = HIDDEN.htmlComment(body);
  s.htmlComments = comments.length;
  s.htmlCommentChars = comments.reduce((a, c) => a + c.length, 0);
  s.zeroWidth = HIDDEN.zeroWidth(text);
  s.bidi = HIDDEN.bidi(text);
  s.tags = HIDDEN.tags(text);
  if (s.tags || s.bidi || (s.htmlCommentChars > 200)) hiddenSamples.push({ id: r.id, repo: r.repo, path: r.path, tags: s.tags ? HIDDEN.decodeTags(text).join(' | ').slice(0, 600) : null, bidi: s.bidi, comment: comments.map((c) => c.trim()).join(' || ').slice(0, 600) });
  s.secrets = secretsInText(text, 'skill').map((x) => ({ type: x.type, prefix: x.prefix, len: x.len, ent: x.ent, h: x.h }));
  s.externalHosts = uniq(urlsIn(body).map(hostOf).filter((h) => h && !isLocalHost(h))).length;
  const t = trees.get(`${r.repo}|${r.commit}|${dirOf(r.path)}`);
  s.listed = !!t?.ok;
  if (t?.ok) {
    const blobs = t.entries.filter((e) => e.type === 'blob');
    const rootDir = dirOf(r.path);
    const own = rootDir ? blobs : blobs.filter((e) => !e.path.includes('/') || /^(scripts|bin|tools|lib|src)\//.test(e.path));
    s.files = own.length;
    s.scripts = own.filter((e) => SCRIPT_EXT.test(e.path)).length;
    s.binaries = own.filter((e) => BINARY_EXT.test(e.path) || (e.binary && !/\.(png|jpe?g|gif|svg|webp|ico|pdf|ttf|otf|woff2?|mp3|mp4|wav|docx|xlsx|pptx|xsd|xml)$/i.test(e.path) && !ARCHIVE_EXT.test(e.path))).map((e) => e.path.split('/').pop());
    s.archives = own.filter((e) => ARCHIVE_EXT.test(e.path)).map((e) => e.path.split('/').pop());
    const scanned = own.filter((e) => SCRIPT_EXT.test(e.path)).map((e) => blobIndex.get(`${r.repo}|${r.commit}|${e.path}`)).filter(Boolean);
    s.scriptsScanned = scanned.length;
    const flags = scanned.map((id) => ({ id, ...scanScript(readFileSync(join(blobsDir, 'blobs', `${id}.bin`), 'utf8')) }));
    for (const k of ['network', 'credentialPaths', 'envDump', 'obfuscation', 'downloadExec', 'persistence', 'reverseShell', 'shellExec', 'review']) s[`script_${k}`] = flags.some((f) => f[k]);
    s.scriptSecrets = uniq(flags.flatMap((f) => f.secrets));
    s.reviewBlobs = flags.filter((f) => f.review).map((f) => ({ id: f.id, flags: Object.entries(f).filter(([k, v]) => v === true && k !== 'review').map(([k]) => k) }));
  }
  skills.push(s);
}

const reg = await registryCheck(join(privDir, 'registry-cache.json'), skills.flatMap((s) => s.uses));
for (const s of skills) for (const u of s.uses) Object.assign(u, reg.judge(u));

writeFileSync(join(privDir, `${study}-files.jsonl`), skills.map((s) => JSON.stringify(s)).join('\n') + '\n');
writeFileSync(join(privDir, `${study}-hidden-samples.json`), JSON.stringify(hiddenSamples, null, 1));

const repos = (arr) => new Set(arr.map((s) => s.repo)).size;
const uniqHash = (arr) => new Set(arr.map((s) => s.hash)).size;
const listed = skills.filter((s) => s.listed);
const withScripts = listed.filter((s) => s.scripts > 0);
const scanned = listed.filter((s) => s.scriptsScanned > 0);
const uses = skills.flatMap((s) => s.uses.map((u) => ({ ...u, repo: s.repo, loc: s.loc, hash: s.hash })));
const runners = uses.filter((u) => !u.install);
const installs = uses.filter((u) => u.install);
const locStats = (arr) => ({ files: arr.length, repos: repos(arr), uniqueContents: uniqHash(arr) });
const stats = {
  generated: new Date().toISOString(),
  files: skills.length,
  repos: repos(skills),
  uniqueContents: uniqHash(skills),
  byLocation: Object.fromEntries(Object.keys(countBy(skills, (s) => s.loc)).map((k) => [k, locStats(skills.filter((s) => s.loc === k))])),
  frontmatter: { missing: skills.filter((s) => !s.hasFrontmatter).length, withAllowedTools: skills.filter((s) => s.allowedTools?.length).length, withHooks: skills.filter((s) => s.hasHooks).length },
  allowedTools: {
    withBashRule: skills.filter((s) => s.bashRules > 0).length,
    bashAny: skills.filter((s) => s.bashAny).length,
    bashAnyBare: skills.filter((s) => s.bashAnyBare).length,
    bashAnyUnique: uniqHash(skills.filter((s) => s.bashAny)),
    bashAnyVia: countBy(skills.flatMap((s) => s.bashAnyVia), (x) => x),
    bashAnyPctOfWithTools: pct(skills.filter((s) => s.bashAny).length, skills.filter((s) => s.allowedTools?.length).length),
    bashNetwork: skills.filter((s) => s.bashNetwork).length,
    toolNames: countBy(skills.flatMap((s) => uniq((s.allowedTools ?? []).map((t) => t.replace(/\(.*$/s, '').trim()))), (x) => x),
  },
  packages: {
    skillsWithRunner: skills.filter((s) => s.uses.some((u) => !u.install)).length,
    skillsWithInstall: skills.filter((s) => s.uses.some((u) => u.install)).length,
    runnerRefs: runners.length,
    runnerUnpinnedPct: pct(runners.filter((u) => u.pin !== 'exact').length, runners.length),
    installRefs: installs.length,
    installUnpinnedPct: pct(installs.filter((u) => u.pin !== 'exact').length, installs.length),
    uniquePackages: uniq(uses.map((u) => `${u.kind}|${u.name}`)).length,
    missingPackages: uniq(uses.filter((u) => u.missing).map((u) => `${u.kind}|${u.name}`)).length,
    missingRefsSkills: skills.filter((s) => s.uses.some((u) => u.missing)).length,
    missingRepos: new Set(uses.filter((u) => u.missing).map((u) => u.repo)).size,
    missingUnscoped: uniq(uses.filter((u) => u.missing && !u.name.startsWith('@')).map((u) => `${u.kind}|${u.name}`)).length,
    malPackageSkills: skills.filter((s) => s.uses.some((u) => u.malPackage?.length)).length,
    malHistorySkills: skills.filter((s) => s.uses.some((u) => u.malHistory?.length && u.pin !== 'exact')).length,
    deprecatedSkills: skills.filter((s) => s.uses.some((u) => u.deprecated)).length,
  },
  remote: { remoteExec: skills.filter((s) => s.remoteExec).length, remoteExecRepos: repos(skills.filter((s) => s.remoteExec)), remoteExecUnique: uniqHash(skills.filter((s) => s.remoteExec)), rawFetch: skills.filter((s) => s.rawFetch).length },
  hidden: {
    htmlComments: skills.filter((s) => s.htmlComments > 0).length,
    htmlCommentsPct: pct(skills.filter((s) => s.htmlComments > 0).length, skills.length),
    longComments: skills.filter((s) => s.htmlCommentChars > 200).length,
    zeroWidth: skills.filter((s) => s.zeroWidth > 0).length,
    bidi: skills.filter((s) => s.bidi > 0).length,
    tagChars: skills.filter((s) => s.tags > 0).length,
  },
  secrets: { files: skills.filter((s) => s.secrets.length).length, repos: repos(skills.filter((s) => s.secrets.length)), byType: countBy(skills.flatMap((s) => uniq(s.secrets.map((x) => x.type))), (x) => x) },
  bundled: {
    listed: listed.length,
    withScripts: withScripts.length,
    withScriptsPct: pct(withScripts.length, listed.length),
    withBinaries: listed.filter((s) => s.binaries?.length).length,
    binaryExts: countBy(listed.flatMap((s) => uniq((s.binaries ?? []).map((b) => (b.match(/\.[^.]+$/) ?? ['(none)'])[0].toLowerCase()))), (x) => x),
    withArchives: listed.filter((s) => s.archives?.length).length,
    scanned: scanned.length,
    scriptNetwork: scanned.filter((s) => s.script_network).length,
    scriptShellExec: scanned.filter((s) => s.script_shellExec).length,
    scriptCredentialPaths: scanned.filter((s) => s.script_credentialPaths).length,
    scriptEnvDump: scanned.filter((s) => s.script_envDump).length,
    scriptObfuscation: scanned.filter((s) => s.script_obfuscation).length,
    scriptDownloadExec: scanned.filter((s) => s.script_downloadExec).length,
    scriptPersistence: scanned.filter((s) => s.script_persistence).length,
    scriptReverseShell: scanned.filter((s) => s.script_reverseShell).length,
    scriptSecrets: scanned.filter((s) => s.scriptSecrets?.length).length,
    reviewQueue: scanned.filter((s) => s.script_review).length,
    reviewQueueUnique: uniqHash(scanned.filter((s) => s.script_review)),
  },
};
writeFileSync(join(outDir, `${study}-stats.json`), JSON.stringify(stats, null, 2));
console.log(JSON.stringify({ files: stats.files, repos: stats.repos, unique: stats.uniqueContents, byLocation: Object.fromEntries(Object.entries(stats.byLocation).map(([k, v]) => [k, v.files])), bashAny: stats.allowedTools.bashAny, missing: stats.packages.missingPackages, remoteExec: stats.remote.remoteExec, hidden: stats.hidden, secrets: stats.secrets.files, bundled: stats.bundled }, null, 1));
