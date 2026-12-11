import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadIndex, readData, parseJson, parseToml, walkStrings, secretsInText, secretsInPairs, packageUses, REMOTE_EXEC, NETWORK_CMD, hostOf, isLocalHost, urlsIn, registryCheck, pct, countBy, uniq, parseBashRule, SHELLISH, NETWORKISH, hookCommands, judgeHook } from './lib.mjs';

const [dataDir, outDir, privDir] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
mkdirSync(privDir, { recursive: true });

const kindOf = (path, text) => {
  const p = path.toLowerCase().replace(/\\/g, '/');
  const base = p.split('/').pop();
  if (base === 'settings.local.json' && /(^|\/)\.claude\//.test(p)) return 'claude-local';
  if (base === 'settings.json' && /(^|\/)\.claude\//.test(p)) return 'claude-project';
  if (base === 'settings.json' && /claude/.test(p)) return 'claude-other';
  if (base === 'config.toml' && (/codex/.test(p) || /^\s*(approval_policy|sandbox_mode|model_provider)\s*=/m.test(text))) return 'codex';
  if (base === 'settings.json' && /(^|\/)\.gemini\//.test(p)) return 'gemini';
  if (base === 'settings.json' && /(^|\/)\.vscode\//.test(p)) return 'vscode';
  if (base === 'cli.json' && /(^|\/)\.cursor\//.test(p)) return 'cursor-cli';
  if (base === 'opencode.json' || base === 'opencode.jsonc') return 'opencode';
  return 'other';
};

const BASE_KEY = /(BASE_URL|_API_BASE|API_BASE_URL|_ENDPOINT|_API_URL|^apiBase$|^baseURL$|^base_url$|^baseUrl$|^api_base$)/i;
const VENDOR = [
  [/^api\.anthropic\.com$/, 'anthropic'],
  [/(^|\.)amazonaws\.com$|(^|\.)aiplatform\.googleapis\.com$|(^|\.)openai\.azure\.com$|(^|\.)cognitiveservices\.azure\.com$|(^|\.)services\.ai\.azure\.com$|(^|\.)azure-api\.net$|(^|\.)azure\.com$/, 'cloud provider'],
  [/^(api\.openai\.com|generativelanguage\.googleapis\.com|api\.deepseek\.com|open\.bigmodel\.cn|api\.z\.ai|api\.moonshot\.(cn|ai)|api\.kimi\.com|dashscope(-intl)?\.aliyuncs\.com|api\.minimaxi?\.(io|com|chat)|api\.siliconflow\.(cn|com)|ark\.[\w-]+\.volces\.com|api-inference\.modelscope\.cn|api\.stepfun\.com|api\.x\.ai|api\.mistral\.ai|api\.groq\.com|api\.together\.(xyz|ai)|api\.fireworks\.ai|api\.cerebras\.ai|api\.longcat\.chat|api\.lingyiwanwu\.com|qianfan\.baidubce\.com|api\.hunyuan\.cloud\.tencent\.com|api\.inceptionlabs\.ai|api\.novita\.ai|api\.perplexity\.ai|api\.cohere\.(ai|com)|integrate\.api\.nvidia\.com|api\.sambanova\.ai|api\.hyperbolic\.xyz|api\.deepinfra\.com|router\.huggingface\.co|api-inference\.huggingface\.co|coding\.dashscope\.aliyuncs\.com|api\.302\.ai)$/, 'model vendor'],
  [/^(openrouter\.ai|gateway\.ai\.cloudflare\.com|ai-gateway\.vercel\.sh|api\.portkey\.ai|(\w+\.)?helicone\.ai|router\.requesty\.ai|api\.requesty\.ai|api\.unify\.ai|api\.aimlapi\.com|api\.vercel\.ai|models\.inference\.ai\.azure\.com|models\.github\.ai|api\.githubcopilot\.com|copilot-proxy\.githubusercontent\.com)$/, 'gateway'],
];
const hostCategory = (h) => {
  if (!h) return 'unparseable';
  if (isLocalHost(h)) return 'local or private network';
  for (const [re, cat] of VENDOR) if (re.test(h)) return cat;
  return 'other';
};

const index = loadIndex(dataDir, 'runtime');
const files = [];
let parseFail = 0;
for (const r of index) {
  const text = readData(dataDir, r);
  if (text === null) continue;
  const kind = kindOf(r.path, text);
  const isToml = r.path.toLowerCase().endsWith('.toml');
  const obj = isToml ? parseToml(text) : parseJson(text);
  if (obj === undefined || obj === null || typeof obj !== 'object') { parseFail++; continue; }
  const f = { id: r.id, repo: r.repo, path: r.path, fork: r.fork, kind, bytes: text.length };
  const strings = walkStrings(obj);
  const secrets = [...secretsInPairs(strings, 'value')];
  if (!secrets.length) secrets.push(...secretsInText(text, 'raw'));
  f.secrets = secrets.map((s) => ({ type: s.type, where: s.where, key: s.key ?? null, prefix: s.prefix, len: s.len, ent: s.ent, h: s.h }));
  f.homePaths = /(\/Users\/[A-Za-z0-9._-]+\/|\/home\/[A-Za-z0-9._-]+\/|[A-Za-z]:\\\\?Users\\\\?[A-Za-z0-9._ -]+\\)/.test(text);
  f.baseUrls = strings.filter((s) => BASE_KEY.test(s.key) && /^https?:\/\//i.test(s.value.trim())).map((s) => { const h = hostOf(s.value.trim()); return { key: s.key, host: h, cat: hostCategory(h), http: /^http:\/\//i.test(s.value.trim()) }; });
  if (kind.startsWith('claude')) {
    const perms = obj.permissions && typeof obj.permissions === 'object' ? obj.permissions : {};
    const allow = Array.isArray(perms.allow) ? perms.allow.filter((x) => typeof x === 'string') : [];
    const rules = allow.map(parseBashRule).filter(Boolean);
    f.allowCount = allow.length;
    f.bashRules = rules.length;
    f.anyCommand = rules.some((x) => x.any);
    f.anyCommandBare = rules.some((x) => x.any && x.base === '*');
    f.anyCommandVia = uniq(rules.filter((x) => x.any && x.base !== '*').map((x) => x.base.toLowerCase()));
    f.network = rules.some((x) => x.network);
    f.cloud = rules.some((x) => x.cloud);
    f.destructive = rules.some((x) => x.destructive);
    f.publish = rules.some((x) => x.publish);
    f.gitPush = rules.some((x) => x.gitPush);
    f.webFetchAny = allow.some((x) => /^WebFetch(\(\s*\*?\s*\)|\(domain:\*\))?$/.test(x.trim()));
    f.mcpWildcard = allow.some((x) => /^mcp__(\*|[^_]+(__\*)?)$/.test(x.trim()) && !/^mcp__[^_]+__[^*]+$/.test(x.trim()));
    f.defaultMode = typeof perms.defaultMode === 'string' ? perms.defaultMode : null;
    f.denyCount = Array.isArray(perms.deny) ? perms.deny.length : 0;
    f.askCount = Array.isArray(perms.ask) ? perms.ask.length : 0;
    f.addDirs = Array.isArray(perms.additionalDirectories) ? perms.additionalDirectories.length : 0;
    f.addDirsBroad = Array.isArray(perms.additionalDirectories) && perms.additionalDirectories.some((d) => typeof d === 'string' && /^(\/|~\/?|[A-Za-z]:[\\/]?|\/Users\/?|\/home\/?|C:\\\\Users\\\\?)$/.test(d.trim()));
    f.dangerFlag = Object.entries(obj).some(([k, v]) => /dangerous|skipPermission/i.test(k) && v === true);
    f.enableAllMcp = obj.enableAllProjectMcpServers === true;
    f.enabledMcpjson = Array.isArray(obj.enabledMcpjsonServers) ? obj.enabledMcpjsonServers.length : 0;
    f.apiKeyHelper = typeof obj.apiKeyHelper === 'string' ? { network: NETWORK_CMD.test(obj.apiKeyHelper), literal: secretsInText(obj.apiKeyHelper).length > 0 } : null;
    f.marketplaces = obj.extraKnownMarketplaces && typeof obj.extraKnownMarketplaces === 'object' ? Object.values(obj.extraKnownMarketplaces).map((m) => m?.source ?? m).filter(Boolean) : [];
    f.enabledPlugins = obj.enabledPlugins && typeof obj.enabledPlugins === 'object' ? Object.keys(obj.enabledPlugins).length : 0;
    f.model = typeof obj.model === 'string' ? obj.model : null;
    f.hooks = hookCommands(obj.hooks).map((h) => ({ ...h, ...judgeHook(h) }));
    f.statusLine = obj.statusLine && typeof obj.statusLine === 'object' ? { network: NETWORK_CMD.test(String(obj.statusLine.command ?? '')) } : null;
    f.allowSecrets = secretsInPairs(allow.map((value) => ({ key: 'allow', value })), 'allow').length;
  } else if (kind === 'codex') {
    const profiles = obj.profiles && typeof obj.profiles === 'object' ? Object.values(obj.profiles) : [];
    const all = [obj, ...profiles];
    f.approval = uniq(all.map((x) => x?.approval_policy).filter((x) => typeof x === 'string'));
    f.sandbox = uniq(all.map((x) => x?.sandbox_mode).filter((x) => typeof x === 'string'));
    f.networkAccess = obj.sandbox_workspace_write?.network_access === true || profiles.some((p) => p?.sandbox_workspace_write?.network_access === true);
    f.yolo = all.some((x) => x?.approval_policy === 'never' && x?.sandbox_mode === 'danger-full-access') || (f.approval.includes('never') && f.sandbox.includes('danger-full-access'));
    f.fullAccess = f.sandbox.includes('danger-full-access');
    f.neverAsk = f.approval.includes('never');
    f.providers = obj.model_providers && typeof obj.model_providers === 'object' ? Object.keys(obj.model_providers).length : 0;
    f.trustedProjects = obj.projects && typeof obj.projects === 'object' ? Object.values(obj.projects).filter((p) => p?.trust_level === 'trusted').length : 0;
    f.notify = Array.isArray(obj.notify) || typeof obj.notify === 'string';
    f.hooks = [];
  } else if (kind === 'gemini') {
    const flat = Object.fromEntries(walkStrings(obj).map((s) => [s.path, s.value]));
    const bools = [];
    const walkB = (o, p = []) => { if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { if (v === true) bools.push([...p, k].join('.')); walkB(v, [...p, k]); } };
    walkB(obj);
    f.autoAccept = bools.some((b) => /autoAccept$/i.test(b));
    f.yolo = bools.some((b) => /yolo/i.test(b)) || Object.values(flat).some((v) => /^yolo$/i.test(v));
    const allowed = [obj.coreTools, obj.tools?.core, obj.tools?.allowed, obj.allowedTools].flat().filter((x) => typeof x === 'string');
    f.anyCommand = allowed.some((t) => /^(run_shell_command|ShellTool)$/.test(t.trim()) || /^(run_shell_command|ShellTool)\(\s*\*?\s*\)$/.test(t.trim()));
    f.sandbox = obj.sandbox ?? obj.tools?.sandbox ?? null;
    f.hooks = hookCommands(obj.hooks).map((h) => ({ ...h, ...judgeHook(h) }));
  } else if (kind === 'vscode') {
    const entries = Object.entries(obj);
    const get = (k) => entries.find(([key]) => key === k)?.[1];
    f.globalAutoApprove = get('chat.tools.autoApprove') === true || get('chat.tools.global.autoApprove') === true;
    const term = get('chat.tools.terminal.autoApprove');
    const termTrue = term && typeof term === 'object' ? Object.entries(term).filter(([, v]) => v === true || v?.approve === true).map(([k]) => k) : [];
    f.terminalApproveCount = termTrue.length;
    f.terminalAny = termTrue.some((k) => /^(\/\^?\.\*\$?\/[a-z]*|\*|\/\.\+\/|\/\^\.\+\$\/)$/.test(k.trim()));
    f.terminalShellish = uniq(termTrue.map((k) => k.replace(/^\/\^?|\$?\/[a-z]*$/g, '').replace(/\\b|\\s.*$|\s.*$/g, '').trim()).filter((b) => SHELLISH.test(b)));
    f.terminalNetwork = termTrue.some((k) => NETWORKISH.test(k.replace(/^\/\^?/, '').split(/[\s\\/]/)[0]));
    const edits = get('chat.tools.edits.autoApprove');
    f.editsAll = edits && typeof edits === 'object' ? Object.entries(edits).some(([k, v]) => v === true && /^(\*\*|\*\*\/\*|\*)$/.test(k.trim())) : false;
    f.editsSettings = edits && typeof edits === 'object' ? Object.entries(edits).some(([k, v]) => v === true && (/^(\*\*|\*\*\/\*|\*)$/.test(k.trim()) || /\.vscode/.test(k))) : false;
    f.urlsAuto = !!get('chat.tools.urls.autoApprove');
    f.autoApproveKeys = entries.filter(([k]) => /autoapprove|allowlist/i.test(k)).map(([k]) => k);
    f.hooks = [];
  } else if (kind === 'cursor-cli') {
    const allow = Array.isArray(obj.permissions?.allow) ? obj.permissions.allow.filter((x) => typeof x === 'string') : [];
    const rules = allow.map(parseBashRule).filter(Boolean);
    f.allowCount = allow.length;
    f.anyCommand = rules.some((x) => x.any) || allow.some((x) => /^Shell\((\*\*?|)\)$/.test(x.trim()) || /^Shell\((python[\d.]*|node|bash|sh|zsh|npx|uvx|pwsh|powershell)\)$/i.test(x.trim()));
    f.writeAll = allow.some((x) => /^Write\((\*\*|\*\*\/\*|\*)\)$/.test(x.trim()));
    f.hooks = [];
  } else if (kind === 'opencode') {
    const p = obj.permission;
    f.bashAll = p === 'allow' || p?.bash === 'allow' || (p?.bash && typeof p.bash === 'object' && p.bash['*'] === 'allow');
    f.editAll = p === 'allow' || p?.edit === 'allow';
    f.hasPermission = p !== undefined;
    f.hooks = [];
  } else {
    f.hooks = [];
  }
  files.push(f);
}

const hookRunners = files.flatMap((f) => f.hooks.flatMap((h) => h.runners.map((u) => ({ ...u, file: f.id }))));
const reg = await registryCheck(join(privDir, 'registry-cache.json'), hookRunners);
for (const f of files) for (const h of f.hooks) for (const u of h.runners) Object.assign(u, reg.judge(u));

const out = files.map((f) => JSON.stringify(f)).join('\n') + '\n';
writeFileSync(join(privDir, 'runtime-files.jsonl'), out);

const by = (k) => files.filter((f) => f.kind === k);
const repos = (arr) => new Set(arr.map((f) => f.repo)).size;
const claude = files.filter((f) => f.kind.startsWith('claude'));
const local = by('claude-local');
const project = by('claude-project');
const withPerms = (arr) => arr.filter((f) => f.allowCount > 0);
const claudeStats = (arr) => ({
  files: arr.length,
  repos: repos(arr),
  withAllowRules: withPerms(arr).length,
  anyCommand: arr.filter((f) => f.anyCommand).length,
  anyCommandPctOfAllow: pct(arr.filter((f) => f.anyCommand).length, withPerms(arr).length),
  anyCommandBare: arr.filter((f) => f.anyCommandBare).length,
  anyCommandVia: countBy(arr.flatMap((f) => f.anyCommandVia ?? []), (x) => x),
  network: arr.filter((f) => f.network).length,
  cloud: arr.filter((f) => f.cloud).length,
  destructive: arr.filter((f) => f.destructive).length,
  publish: arr.filter((f) => f.publish).length,
  gitPush: arr.filter((f) => f.gitPush).length,
  webFetchAny: arr.filter((f) => f.webFetchAny).length,
  mcpWildcard: arr.filter((f) => f.mcpWildcard).length,
  defaultMode: countBy(arr, (f) => f.defaultMode),
  withDeny: arr.filter((f) => f.denyCount > 0).length,
  addDirsBroad: arr.filter((f) => f.addDirsBroad).length,
  dangerFlag: arr.filter((f) => f.dangerFlag).length,
  enableAllMcp: arr.filter((f) => f.enableAllMcp).length,
  apiKeyHelper: arr.filter((f) => f.apiKeyHelper).length,
  marketplaces: arr.filter((f) => f.marketplaces?.length).length,
  withHooks: arr.filter((f) => f.hooks.length).length,
  homePaths: arr.filter((f) => f.homePaths).length,
  withSecrets: arr.filter((f) => f.secrets.length).length,
  withSecretsRepos: repos(arr.filter((f) => f.secrets.length)),
  allowRuleSecrets: arr.filter((f) => f.allowSecrets > 0).length,
  secretTypes: countBy(arr.flatMap((f) => uniq(f.secrets.map((s) => s.type))), (x) => x),
  allowCountMedian: (() => { const a = withPerms(arr).map((f) => f.allowCount).sort((x, y) => x - y); return a.length ? a[Math.floor(a.length / 2)] : 0; })(),
});
const allHooks = files.flatMap((f) => f.hooks.map((h) => ({ ...h, kind: f.kind, repo: f.repo })));
const baseUrls = files.flatMap((f) => f.baseUrls.map((b) => ({ ...b, kind: f.kind, repo: f.repo, file: f.id })));
const codex = by('codex');
const gemini = by('gemini');
const vscode = by('vscode');
const cursor = by('cursor-cli');
const opencode = by('opencode');
const stats = {
  generated: new Date().toISOString(),
  parsedFiles: files.length,
  parseFailures: parseFail,
  byKind: countBy(files, (f) => f.kind),
  claudeProject: claudeStats(project),
  claudeLocal: claudeStats(local),
  claudeOther: claudeStats(by('claude-other')),
  hooks: {
    total: allHooks.length,
    files: files.filter((f) => f.hooks.length).length,
    repos: repos(files.filter((f) => f.hooks.length)),
    byEvent: countBy(allHooks, (h) => h.event),
    commandHooks: allHooks.filter((h) => h.command).length,
    runsScript: allHooks.filter((h) => h.script).length,
    network: allHooks.filter((h) => h.network).length,
    networkByEvent: countBy(allHooks.filter((h) => h.network), (h) => h.event),
    networkRepos: new Set(allHooks.filter((h) => h.network).map((h) => h.repo)).size,
    remoteExec: allHooks.filter((h) => h.remoteExec).length,
    remoteExecRepos: new Set(allHooks.filter((h) => h.remoteExec).map((h) => h.repo)).size,
    runnerHooks: allHooks.filter((h) => h.runners.length).length,
    runnerUnpinned: allHooks.filter((h) => h.runners.some((u) => u.pin !== 'exact')).length,
    runnerMissing: allHooks.filter((h) => h.runners.some((u) => u.missing)).length,
    runnerMalicious: allHooks.filter((h) => h.runners.some((u) => u.malPackage?.length || u.malHistory?.length)).length,
    topExternalHostsCount: Object.keys(countBy(allHooks.flatMap((h) => h.externalHosts), (x) => x)).length,
  },
  modelEndpoints: {
    entries: baseUrls.length,
    files: new Set(baseUrls.map((b) => b.file)).size,
    repos: new Set(baseUrls.map((b) => b.repo)).size,
    byCategory: countBy(baseUrls, (b) => b.cat),
    reposByCategory: Object.fromEntries(Object.entries(countBy(baseUrls, (b) => b.cat)).map(([c]) => [c, new Set(baseUrls.filter((b) => b.cat === c).map((b) => b.repo)).size])),
    plainHttpNonLocal: baseUrls.filter((b) => b.http && b.cat !== 'local or private network').length,
    byKind: countBy(baseUrls, (b) => b.kind),
  },
  codex: {
    files: codex.length,
    repos: repos(codex),
    approval: countBy(codex.flatMap((f) => f.approval), (x) => x),
    sandbox: countBy(codex.flatMap((f) => f.sandbox), (x) => x),
    neverAsk: codex.filter((f) => f.neverAsk).length,
    fullAccess: codex.filter((f) => f.fullAccess).length,
    yolo: codex.filter((f) => f.yolo).length,
    networkAccess: codex.filter((f) => f.networkAccess).length,
    withSecrets: codex.filter((f) => f.secrets.length).length,
    homePaths: codex.filter((f) => f.homePaths).length,
  },
  gemini: { files: gemini.length, repos: repos(gemini), autoAccept: gemini.filter((f) => f.autoAccept).length, yolo: gemini.filter((f) => f.yolo).length, anyCommand: gemini.filter((f) => f.anyCommand).length, withSecrets: gemini.filter((f) => f.secrets.length).length },
  vscode: {
    files: vscode.length,
    repos: repos(vscode),
    globalAutoApprove: vscode.filter((f) => f.globalAutoApprove).length,
    terminalApprove: vscode.filter((f) => f.terminalApproveCount > 0).length,
    terminalAny: vscode.filter((f) => f.terminalAny).length,
    terminalShellish: vscode.filter((f) => f.terminalShellish?.length).length,
    terminalNetwork: vscode.filter((f) => f.terminalNetwork).length,
    editsAll: vscode.filter((f) => f.editsAll).length,
    editsSettings: vscode.filter((f) => f.editsSettings).length,
    withSecrets: vscode.filter((f) => f.secrets.length).length,
    keys: countBy(vscode.flatMap((f) => f.autoApproveKeys), (x) => x),
  },
  cursorCli: { files: cursor.length, repos: repos(cursor), anyCommand: cursor.filter((f) => f.anyCommand).length, writeAll: cursor.filter((f) => f.writeAll).length },
  opencode: { files: opencode.length, repos: repos(opencode), withPermission: opencode.filter((f) => f.hasPermission).length, bashAll: opencode.filter((f) => f.bashAll).length, withSecrets: opencode.filter((f) => f.secrets.length).length },
  secrets: {
    files: files.filter((f) => f.secrets.length).length,
    repos: repos(files.filter((f) => f.secrets.length)),
    byKind: countBy(files.filter((f) => f.secrets.length), (f) => f.kind),
    byType: countBy(files.flatMap((f) => uniq(f.secrets.map((s) => s.type))), (x) => x),
  },
};
writeFileSync(join(outDir, 'runtime-stats.json'), JSON.stringify(stats, null, 2));
writeFileSync(join(privDir, 'runtime-hosts.json'), JSON.stringify({ baseUrlHosts: countBy(baseUrls.filter((b) => b.cat === 'other'), (b) => b.host), hookHosts: countBy(allHooks.flatMap((h) => h.externalHosts), (x) => x) }, null, 2));
console.log(JSON.stringify({ files: files.length, parseFail, byKind: stats.byKind, local: { files: stats.claudeLocal.files, anyCommand: stats.claudeLocal.anyCommand, secrets: stats.claudeLocal.withSecrets }, project: { files: stats.claudeProject.files, anyCommand: stats.claudeProject.anyCommand, secrets: stats.claudeProject.withSecrets }, hooks: stats.hooks.total, endpoints: stats.modelEndpoints.byCategory }, null, 1));
