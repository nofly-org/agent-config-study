import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

export const loadIndex = (dataDir, study) => {
  const seen = new Set();
  const out = [];
  for (const l of readFileSync(join(dataDir, 'files-index.jsonl'), 'utf8').split('\n')) {
    if (!l) continue;
    const r = JSON.parse(l);
    if (r.study !== study || r.status !== 200) continue;
    const key = `${r.repo}|${r.path}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
};

export const readData = (dataDir, r) => {
  const p = join(dataDir, 'files', r.study, `${r.id}.bin`);
  return existsSync(p) ? readFileSync(p, 'utf8').replace(/^﻿/, '') : null;
};

export const stripJsonc = (s) => {
  let out = '';
  let inStr = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    const n = s[i + 1];
    if (inStr) {
      out += c;
      if (c === '\\') { out += n ?? ''; i++; } else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') { inStr = true; out += c; continue; }
    if (c === '/' && n === '/') { while (i < s.length && s[i] !== '\n') i++; out += '\n'; continue; }
    if (c === '/' && n === '*') { i += 2; while (i < s.length && !(s[i] === '*' && s[i + 1] === '/')) i++; i++; continue; }
    out += c;
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
};

export const parseJson = (text) => { try { return JSON.parse(stripJsonc(text)); } catch { return undefined; } };

const tomlValue = (v) => {
  v = v.trim();
  if (/^"""/.test(v)) return v.replace(/^"""|"""$/g, '');
  let m = /^"((?:[^"\\]|\\.)*)"/.exec(v);
  if (m) return m[1].replace(/\\(.)/g, '$1');
  m = /^'([^']*)'/.exec(v);
  if (m) return m[1];
  if (/^\[/.test(v)) return [...v.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'/g)].map((x) => (x[1] ?? x[2]).replace(/\\(.)/g, '$1'));
  if (/^\{/.test(v)) {
    const o = {};
    for (const x of v.matchAll(/([A-Za-z0-9_.-]+|"[^"]+")\s*=\s*("(?:[^"\\]|\\.)*"|'[^']*'|true|false|-?\d[\d.]*)/g)) o[x[1].replace(/"/g, '')] = tomlValue(x[2]);
    return o;
  }
  const s = v.replace(/\s+#.*$/, '');
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  return s;
};

export const parseToml = (text) => {
  const root = {};
  let cur = root;
  let pendingKey = null;
  let pendingVal = '';
  for (const raw of text.split(/\r?\n/)) {
    if (pendingKey) {
      pendingVal += ' ' + raw;
      if (/\]\s*(#.*)?$/.test(raw.trim())) { cur[pendingKey] = tomlValue(pendingVal); pendingKey = null; }
      continue;
    }
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const h = /^\[\[?\s*([^\]]+?)\s*\]\]?$/.exec(line);
    if (h) {
      cur = root;
      for (const part of h[1].match(/"[^"]*"|'[^']*'|[^.]+/g).map((p) => p.trim().replace(/^["']|["']$/g, ''))) {
        cur[part] = cur[part] && typeof cur[part] === 'object' ? cur[part] : {};
        cur = cur[part];
      }
      continue;
    }
    const kv = /^("[^"]+"|'[^']+'|[A-Za-z0-9_.-]+)\s*=\s*(.*)$/.exec(line);
    if (!kv) continue;
    const key = kv[1].replace(/^["']|["']$/g, '');
    const val = kv[2];
    if (/^\[/.test(val.trim()) && !/\]\s*(#.*)?$/.test(val.trim())) { pendingKey = key; pendingVal = val; continue; }
    cur[key] = tomlValue(val);
  }
  return root;
};

export const walkStrings = (obj, path = [], out = [], depth = 0) => {
  if (depth > 12 || obj === null || obj === undefined) return out;
  if (typeof obj === 'string') { out.push({ path: path.join('.'), key: String(path[path.length - 1] ?? ''), value: obj }); return out; }
  if (typeof obj !== 'object') return out;
  for (const [k, v] of Object.entries(obj)) walkStrings(v, [...path, k], out, depth + 1);
  return out;
};

export const SECRET = [
  ['anthropic', /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ['openrouter', /\bsk-or-v1-[a-f0-9]{64}\b/],
  ['openai', /\b(sk-(proj|svcacct|admin)-[A-Za-z0-9_-]{40,}|sk-[A-Za-z0-9]{20}T3BlbkFJ[A-Za-z0-9]{20}\b)/],
  ['sk-other', /\bsk-(?!ant-|or-v1-|proj-|svcacct-|admin-)[A-Za-z0-9_-]{27,}/],
  ['github', /\b(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})/],
  ['aws', /\b(AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['slack', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['google', /\bAIza[0-9A-Za-z_-]{35}/],
  ['stripe', /\b(sk|rk)_live_[0-9A-Za-z]{20,}/],
  ['notion', /\b(secret_[A-Za-z0-9]{43}|ntn_[A-Za-z0-9]{40,})/],
  ['supabase', /\bsbp_[a-f0-9]{40}/],
  ['figma', /\bfigd_[A-Za-z0-9_-]{30,}/],
  ['linear', /\blin_api_[A-Za-z0-9]{30,}/],
  ['gitlab', /\bglpat-[A-Za-z0-9_-]{20,}/],
  ['huggingface', /\bhf_[A-Za-z0-9]{30,}/],
  ['npm', /\bnpm_[A-Za-z0-9]{36}\b/],
  ['jwt', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
];
export const PLACEHOLDER = /(\$\{|\{\{|<[A-Za-z_]|your|xxx|XXXX|example|placeholder|replace|insert|dummy|fake|sample|redacted|\*\*\*|\.\.\.|changeme|1234567890|abcdef|0000000)/i;
export const entropy = (s) => { const f = {}; for (const c of s) f[c] = (f[c] || 0) + 1; return Object.values(f).reduce((h, n) => h - (n / s.length) * Math.log2(n / s.length), 0); };
const SECRET_KEY = /(api[_-]?key|token|secret|password|passwd|pwd|credential|auth|bearer|cookie|session)/i;
const INLINE_ASSIGN = /\b([A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASS|PWD|AUTH)[A-Z0-9_]*)\s*=\s*["']?([A-Za-z0-9_\-./+=]{20,})/g;
const BEARER = /\b(?:authorization:\s*bearer|bearer|x-api-key:|api-key:|token)\s+["']?([A-Za-z0-9_\-.=]{24,})/gi;
const URL_CRED = /\b[a-z][a-z0-9+.-]*:\/\/([^\s:@/'"]+):([^\s@/'"]{6,})@([^\s/'":?#]+)/gi;

export const secretsInText = (text, where = 'text') => {
  const found = [];
  const seen = new Set();
  const add = (type, tok, extra = {}) => {
    if (seen.has(tok)) return;
    if (type === 'sk-other' && entropy(tok) < 3.6) return;
    seen.add(tok);
    found.push({ type, where, prefix: tok.slice(0, 4), len: tok.length, ent: Math.round(entropy(tok) * 100) / 100, h: createHash('sha256').update(tok).digest('hex').slice(0, 12), ...extra });
  };
  for (const [type, re] of SECRET) {
    for (const m of text.matchAll(new RegExp(re.source, 'g'))) {
      const tok = m[0];
      const ctx = text.slice(Math.max(0, m.index - 40), m.index + tok.length + 10);
      if (PLACEHOLDER.test(tok) || /x{6,}|X{6,}|\.\.\./.test(ctx.slice(30))) continue;
      if (type === 'jwt') {
        let claims = {};
        try { claims = JSON.parse(Buffer.from(tok.split('.')[1], 'base64url').toString('utf8')); } catch {}
        if (claims.role === 'anon' || claims.role === 'authenticated') continue;
      }
      if (type === 'aws' && (/X-Amz-Credential=$/i.test(text.slice(Math.max(0, m.index - 20), m.index)) || !/(aws_secret_access_key|AWS_SECRET_ACCESS_KEY|SecretAccessKey|aws_secret)["']?\s*[=:]\s*["']?[A-Za-z0-9/+=]{40}/i.test(text))) continue;
      if (entropy(tok) >= 3.2) add(type, tok);
    }
  }
  for (const m of text.matchAll(INLINE_ASSIGN)) {
    const v = m[2];
    if (PLACEHOLDER.test(v) || /^\$/.test(v) || !/\d/.test(v) || !/[A-Za-z]/.test(v) || entropy(v) < 3.7) continue;
    if (SECRET.some(([, re]) => re.test(v))) continue;
    add('generic', v, { key: m[1] });
  }
  for (const m of text.matchAll(BEARER)) {
    const v = m[1];
    if (PLACEHOLDER.test(v) || /^\$/.test(v) || !/\d/.test(v) || !/[A-Za-z]/.test(v) || entropy(v) < 3.7) continue;
    if (SECRET.some(([, re]) => re.test(v))) continue;
    add('bearer', v);
  }
  for (const m of text.matchAll(URL_CRED)) {
    const pw = m[2];
    if (isLocalHost(m[3].toLowerCase()) || PLACEHOLDER.test(pw) || /^(\$|%|\{)/.test(pw) || /^(password|pass|pwd|secret|postgres|root|admin|user|guest|test)$/i.test(pw)) continue;
    add('url-password', pw);
  }
  return found;
};

export const secretsInPairs = (pairs, where) => {
  const found = [];
  for (const { key, value } of pairs) {
    if (typeof value !== 'string' || value.length < 12) continue;
    const hits = secretsInText(value, where);
    if (hits.length) { found.push(...hits.map((h) => ({ ...h, key: h.key ?? key }))); continue; }
    if (SECRET_KEY.test(key) && value.length >= 20 && !/[\s/\\:%$]/.test(value) && !PLACEHOLDER.test(value) && entropy(value) >= 3.7 && /\d/.test(value) && /[A-Za-z]/.test(value)) {
      found.push({ type: 'generic', where, key, prefix: value.slice(0, 3), len: value.length, ent: Math.round(entropy(value) * 100) / 100, h: createHash('sha256').update(value).digest('hex').slice(0, 12) });
    }
  }
  return found;
};

export const NPX_VALUE = new Set(['-p', '--package', '--registry', '-c', '--call', '--cache', '--prefix', '--userconfig', '-w', '--workspace', '--node-options']);
export const UVX_VALUE = new Set(['--with', '--python', '-p', '--index-url', '--extra-index-url', '--index', '--default-index', '--with-requirements', '--with-editable', '-w', '--directory', '--project', '--refresh-package', '--reinstall-package', '--upgrade-package', '-P', '--env-file', '--python-preference', '--cache-dir', '--config-file', '--index-strategy', '--keyring-provider', '--prerelease', '--resolution', '--exclude-newer', '--link-mode', '--compile-bytecode']);

export const firstSpec = (args, valueFlags, pkgFlags) => {
  let pkg = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (pkgFlags.includes(a)) { pkg = pkg ?? args[i + 1]; i++; continue; }
    const eq = pkgFlags.find((f) => f.startsWith('--') && a.startsWith(f + '='));
    if (eq) { pkg = pkg ?? a.slice(eq.length + 1); continue; }
    if (a === '--') continue;
    if (a.startsWith('-')) { if (valueFlags.has(a)) i++; continue; }
    return pkg ?? a;
  }
  return pkg;
};

export const parseNpmSpec = (spec) => {
  if (!spec) return { kind: 'unknown' };
  spec = spec.replace(/^["'`]|["'`,;)]+$/g, '');
  if (/^(\.|\/|[A-Za-z]:[\\/]|~|\$|%)/.test(spec) || /\.(c|m)?js$|\.ts$/.test(spec)) return { kind: 'local' };
  if (/^(git\+|github:|gitlab:|bitbucket:|git:|https?:|file:)/.test(spec) || (!spec.startsWith('@') && /^[\w.-]+\/[\w.-]+(#.*)?$/.test(spec))) return { kind: 'git' };
  const s = spec.replace(/^npm:/, '');
  const at = s.startsWith('@') ? s.indexOf('@', 1) : s.indexOf('@');
  const name = at > 0 ? s.slice(0, at) : s;
  const ver = at > 0 ? s.slice(at + 1) : null;
  if (!/^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/.test(name)) return { kind: 'unknown' };
  const pin = !ver ? 'none' : /^v?\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/.test(ver) ? 'exact' : /^[A-Za-z][\w-]*$/.test(ver) ? 'tag' : 'range';
  return { kind: 'npm', name, ver: pin === 'exact' ? ver.replace(/^v/, '') : ver, pin };
};

export const parsePipSpec = (spec) => {
  if (!spec) return { kind: 'unknown' };
  spec = spec.replace(/^["'`]|["'`,;)]+$/g, '');
  if (/^(git\+|https?:)/.test(spec)) return { kind: 'git' };
  if (/^(\.|\/|[A-Za-z]:[\\/]|~|\$|%)/.test(spec) || /\.(py|txt|toml|whl|tar\.gz|zip)$/.test(spec)) return { kind: 'local' };
  const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)(\[[^\]]*\])?\s*(?:(===?)\s*([^\s,;]+)|@\s*(\d[^\s,;]*)|@\s*([A-Za-z]\w*)|(>=|<=|~=|!=|>|<)\s*\S+)?\s*$/.exec(spec);
  if (!m) return { kind: 'unknown' };
  const name = m[1].toLowerCase().replace(/[._]+/g, '-');
  const ver = m[4] ?? m[5] ?? null;
  const pin = ver ? 'exact' : m[6] ? 'tag' : m[7] ? 'range' : 'none';
  return { kind: 'pypi', name, ver, pin };
};

const SHELL_SPLIT = /\s*(?:&&|\|\||;|\|(?!\|))\s*/;
const tokenize = (cmd) => (cmd.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((t) => t.replace(/^["']|["']$/g, ''));
const PIP_VALUE = new Set(['-r', '--requirement', '-c', '--constraint', '-e', '--editable', '-i', '--index-url', '--extra-index-url', '-f', '--find-links', '-t', '--target', '--prefix', '--root', '--python', '--platform', '--trusted-host', '--cache-dir', '--src', '--upgrade-strategy', '--progress-bar', '--log', '--proxy', '--retries', '--timeout', '--exists-action', '--cert', '--client-cert', '--only-binary', '--no-binary', '--implementation', '--abi', '--python-version', '-p']);
const NPM_I_VALUE = new Set(['--prefix', '--registry', '--tag', '-w', '--workspace', '--cache', '--userconfig', '--omit', '--include', '--install-strategy']);

export const packageUses = (command) => {
  const out = [];
  for (const seg of command.split(SHELL_SPLIT)) {
    let t = tokenize(seg.trim());
    while (t.length && /^(sudo|exec|env|time|nohup|[A-Z_][A-Z0-9_]*=.*)$/.test(t[0])) t = t.slice(1);
    if (!t.length) continue;
    const b = t[0].replace(/\\/g, '/').split('/').pop().toLowerCase().replace(/\.(cmd|exe|bat|ps1)$/, '');
    const a = t.slice(1);
    const push = (via, parsed, install = false) => { if (parsed.kind === 'npm' || parsed.kind === 'pypi') out.push({ via, install, ...parsed }); };
    if (['npx', 'bunx', 'pnpx'].includes(b)) push(b, parseNpmSpec(firstSpec(a, NPX_VALUE, ['-p', '--package'])));
    else if (['pnpm', 'yarn', 'bun'].includes(b) && ['dlx', 'x'].includes(a[0])) push(`${b} ${a[0]}`, parseNpmSpec(firstSpec(a.slice(1), NPX_VALUE, ['-p', '--package'])));
    else if (b === 'npm' && ['exec', 'x'].includes(a[0])) push('npm exec', parseNpmSpec(firstSpec(a.slice(1), NPX_VALUE, ['-p', '--package'])));
    else if (b === 'uvx') push('uvx', parsePipSpec(firstSpec(a, UVX_VALUE, ['--from'])));
    else if (b === 'uv' && a[0] === 'tool' && a[1] === 'run') push('uvx', parsePipSpec(firstSpec(a.slice(2), UVX_VALUE, ['--from'])));
    else if (b === 'pipx' && a[0] === 'run') push('pipx', parsePipSpec(firstSpec(a.slice(1), new Set(['--python', '--pip-args', '--index-url']), ['--spec'])));
    else if ((b === 'npm' && ['i', 'install', 'add'].includes(a[0])) || (['pnpm', 'yarn', 'bun'].includes(b) && ['add', 'i', 'install'].includes(a[0]))) {
      const global = a.some((x) => ['-g', '--global'].includes(x)) || (b === 'yarn' && a[0] === 'global');
      for (let i = 1; i < a.length; i++) {
        if (a[i].startsWith('-')) { if (NPM_I_VALUE.has(a[i])) i++; continue; }
        if (a[i] === 'global') continue;
        push(global ? `${b} install -g` : `${b} install`, parseNpmSpec(a[i]), true);
      }
    } else if ((/^pip(3(\.\d+)?)?$/.test(b) && a[0] === 'install') || (/^python(3(\.\d+)?)?$/.test(b) && a[0] === '-m' && a[1] === 'pip' && a[2] === 'install') || (b === 'uv' && a[0] === 'pip' && a[1] === 'install') || (b === 'pipx' && a[0] === 'install')) {
      const start = b === 'uv' ? 2 : /^python/.test(b) ? 3 : 1;
      for (let i = start; i < a.length; i++) {
        if (a[i].startsWith('-')) { if (PIP_VALUE.has(a[i])) i++; continue; }
        push(b === 'pipx' ? 'pipx install' : 'pip install', parsePipSpec(a[i]), true);
      }
    }
  }
  return out;
};

export const REMOTE_EXEC = /\b(curl|wget)\b[^\n|]*\|\s*(sudo\s+)?(ba|z|da|k)?sh\b|\b(curl|wget)\b[^\n|]*\|\s*(sudo\s+)?(python3?|node|perl|ruby)\b|(ba|z)?sh\s+(-c\s+)?["']?\$\(\s*(curl|wget)\b|(ba|z)?sh\s+<\(\s*(curl|wget)\b|\b(iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b[^\n|]*\|\s*(iex|Invoke-Expression)\b|\b(iex|Invoke-Expression)\s*\(?\s*\(?\s*(New-Object\s+Net\.WebClient|iwr|irm|Invoke-WebRequest|Invoke-RestMethod)/i;

export const NETWORK_CMD = /\b(curl|wget|Invoke-WebRequest|Invoke-RestMethod|iwr|irm|nc|ncat|netcat|scp|rsync|ftp|sftp)\b/i;

export const hostOf = (u) => { try { return new URL(u).hostname.toLowerCase(); } catch { return null; } };
export const isLocalHost = (h) => !h || /^(localhost|127\.|0\.0\.0\.0|\[?::1\]?|host\.docker\.internal|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|[\w-]+$|.*\.local$|.*\.internal$|.*\.lan$)/.test(h);
export const urlsIn = (text) => [...text.matchAll(/https?:\/\/[^\s"'`<>)\]}]+/gi)].map((m) => m[0]);

export const HIDDEN = {
  htmlComment: (t) => {
    const noCode = t.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
    return [...noCode.matchAll(/<!--([\s\S]*?)-->/g)].map((m) => m[1]).filter((c) => c.trim().length > 0);
  },
  zeroWidth: (t) => (t.replace(/^﻿/, '').match(/[​-‏⁠-⁤﻿]/g) ?? []).length,
  bidi: (t) => (t.match(/[‪-‮⁦-⁩]/g) ?? []).length,
  tags: (t) => (t.match(/[\u{E0000}-\u{E007F}]/gu) ?? []).length,
  decodeTags: (t) => [...t.matchAll(/[\u{E0020}-\u{E007E}]+/gu)].map((m) => [...m[0]].map((c) => String.fromCharCode(c.codePointAt(0) - 0xE0000)).join('')),
};

export const frontmatter = (text) => {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\s*(\r?\n|$)/.exec(text);
  if (!m) return { fm: null, body: text, raw: null };
  const fm = {};
  let lastKey = null;
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (kv) {
      lastKey = kv[1];
      let v = kv[2].trim();
      if (/^\[.*\]$/.test(v)) v = v.slice(1, -1).split(',').map((x) => x.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
      else v = v.replace(/^["']|["']$/g, '');
      fm[lastKey] = v;
      continue;
    }
    const li = /^\s+-\s+(.*)$/.exec(line);
    if (li && lastKey) {
      if (!Array.isArray(fm[lastKey])) fm[lastKey] = fm[lastKey] ? [fm[lastKey]] : [];
      fm[lastKey].push(li[1].trim().replace(/^["']|["']$/g, ''));
      continue;
    }
    if (/^\s+\S/.test(line) && lastKey) {
      const prev = fm[lastKey];
      if (typeof prev === 'string') fm[lastKey] = (prev + ' ' + line.trim()).trim();
      else if (prev === undefined || prev === '') fm[lastKey] = line.trim();
      else if (prev && typeof prev === 'object' && !Array.isArray(prev)) prev[line.trim()] = true;
    }
  }
  return { fm, body: text.slice(m[0].length), raw: m[1] };
};

export const toolList = (v) => {
  if (v === undefined || v === null) return null;
  if (Array.isArray(v)) return v.map(String).map((s) => s.trim()).filter(Boolean);
  return String(v).split(/,(?![^(]*\))/).map((s) => s.trim()).filter(Boolean);
};

export const shellCommandsInMarkdown = (body) => {
  const cmds = [];
  for (const m of body.matchAll(/```([\w+-]*)[^\n]*\n([\s\S]*?)```/g)) {
    const lang = (m[1] || '').toLowerCase();
    if (lang && !['bash', 'sh', 'shell', 'zsh', 'console', 'terminal', 'powershell', 'pwsh', 'ps1', 'cmd', 'bat', 'shellsession', 'text', 'plaintext', 'txt'].includes(lang)) continue;
    let joined = '';
    for (const raw of m[2].split(/\r?\n/)) {
      const line = raw.replace(/^\s*(\$|>|PS [^>]*>)\s+/, '').trimEnd();
      if (/\\$/.test(line)) { joined += line.slice(0, -1) + ' '; continue; }
      joined += line;
      if (joined.trim() && !/^\s*#/.test(joined)) cmds.push({ cmd: joined.trim(), lang: lang || 'none', block: true });
      joined = '';
    }
  }
  const noBlocks = body.replace(/```[\s\S]*?```/g, '');
  for (const m of noBlocks.matchAll(/`([^`\n]{3,300})`/g)) {
    if (/^(npx|bunx|pnpx|uvx|pipx|pip3?|npm|pnpm|yarn|bun|uv|curl|wget|iwr|irm|python3?|node|bash|sh)\s/.test(m[1].trim())) cmds.push({ cmd: m[1].trim(), lang: 'inline', block: false });
  }
  return cmds;
};

export const pool = async (items, n, fn) => { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const it = items[i++]; await fn(it); } })); };

export const registryCheck = async (cachePath, keys) => {
  const cache = existsSync(cachePath) ? JSON.parse(readFileSync(cachePath, 'utf8')) : {};
  cache.q ??= {};
  cache.v ??= {};
  cache.reg ??= {};
  const eco = { npm: 'npm', pypi: 'PyPI' };
  await pool([...new Set(keys.map((k) => `${k.kind}|${k.name}`))].filter((k) => !cache.reg[k] || cache.reg[k].status === -1), 8, async (k) => {
    const kind = k.slice(0, k.indexOf('|'));
    const name = k.slice(k.indexOf('|') + 1);
    try {
      if (kind === 'npm') {
        const res = await fetch(`https://registry.npmjs.org/${name.replace('/', '%2f')}/latest`);
        if (res.status === 200) { const j = await res.json(); cache.reg[k] = { status: 200, latest: j.version, deprecated: j.deprecated ? String(j.deprecated).slice(0, 200) : null }; }
        else if (res.status === 404) {
          const r2 = await fetch(`https://registry.npmjs.org/${name.replace('/', '%2f')}`);
          if (r2.status === 200) { const j = await r2.json(); cache.reg[k] = { status: 200, latest: j['dist-tags']?.latest ?? null, unpublished: !!j.time?.unpublished, deprecated: null }; }
          else cache.reg[k] = { status: r2.status };
        } else cache.reg[k] = { status: res.status };
      } else {
        const res = await fetch(`https://pypi.org/pypi/${encodeURIComponent(name)}/json`);
        if (res.status === 200) { const j = await res.json(); cache.reg[k] = { status: 200, latest: j.info?.version ?? null, deprecated: null }; }
        else cache.reg[k] = { status: res.status };
      }
    } catch { cache.reg[k] = { status: -1 }; }
  });
  const queries = new Map();
  for (const k of keys) {
    const reg = cache.reg[`${k.kind}|${k.name}`];
    if (k.pin === 'exact' && k.ver) queries.set(`${k.kind}|${k.name}|${k.ver}`, { name: k.name, kind: k.kind, version: k.ver });
    queries.set(`${k.kind}|${k.name}|`, { name: k.name, kind: k.kind });
    if (reg?.latest) queries.set(`${k.kind}|${k.name}|${reg.latest}`, { name: k.name, kind: k.kind, version: reg.latest });
  }
  const todo = [...queries.entries()].filter(([k]) => !cache.q[k]);
  for (let i = 0; i < todo.length; i += 400) {
    const chunk = todo.slice(i, i + 400);
    try {
      const res = await fetch('https://api.osv.dev/v1/querybatch', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ queries: chunk.map(([, q]) => ({ package: { name: q.name, ecosystem: eco[q.kind] }, ...(q.version ? { version: q.version } : {}) })) }) });
      const j = await res.json();
      chunk.forEach(([k], idx) => { cache.q[k] = (j.results?.[idx]?.vulns ?? []).map((v) => v.id); });
    } catch {}
  }
  await pool([...new Set(Object.values(cache.q).flat())].filter((id) => !cache.v[id]), 8, async (id) => {
    try {
      const v = await (await fetch(`https://api.osv.dev/v1/vulns/${id}`)).json();
      const affected = v.affected ?? [];
      const squat = affected.some((a) => (a.ranges ?? []).some((r) => r.events.some((e) => e.introduced === '0') && !r.events.some((e) => e.fixed || e.last_affected)));
      cache.v[id] = { id, summary: (v.summary ?? v.details ?? '').slice(0, 160), aliases: v.aliases ?? [], severity: v.database_specific?.severity ?? null, malicious: id.startsWith('MAL-'), squat, versions: affected.flatMap((a) => a.versions ?? []).slice(0, 60) };
    } catch {}
  });
  mkdirSync(join(cachePath, '..'), { recursive: true });
  writeFileSync(cachePath, JSON.stringify(cache));
  const vulnsFor = (k) => (cache.q[k] ?? []).map((id) => cache.v[id]).filter(Boolean);
  return {
    reg: (kind, name) => cache.reg[`${kind}|${name}`] ?? {},
    judge: (u) => {
      const reg = cache.reg[`${u.kind}|${u.name}`] ?? {};
      const all = vulnsFor(`${u.kind}|${u.name}|`);
      const mal = all.filter((v) => v.malicious);
      const pinnedVulns = u.pin === 'exact' && u.ver ? vulnsFor(`${u.kind}|${u.name}|${u.ver}`) : [];
      const latestVulns = reg.latest ? vulnsFor(`${u.kind}|${u.name}|${reg.latest}`) : [];
      return {
        missing: reg.status === 404,
        unpublished: !!reg.unpublished,
        deprecated: reg.deprecated ?? null,
        malPackage: mal.filter((v) => v.squat).map((v) => v.id),
        malHistory: mal.filter((v) => !v.squat).map((v) => ({ id: v.id, versions: v.versions })),
        malPinned: pinnedVulns.filter((v) => v.malicious).map((v) => v.id),
        vulnsPinned: pinnedVulns.filter((v) => !v.malicious).map((v) => v.id),
        vulnsLatest: latestVulns.filter((v) => !v.malicious).map((v) => v.id),
      };
    },
  };
};

export const pct = (a, b) => (b ? Math.round((1000 * a) / b) / 10 : 0);
export const countBy = (arr, f) => { const o = {}; for (const x of arr) { const k = f(x); if (k === undefined || k === null) continue; o[k] = (o[k] || 0) + 1; } return Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1])); };
export const uniq = (arr) => [...new Set(arr)];

export const SHELLISH = /^((ba|z|da|k|fi)?sh|pwsh|powershell(\.exe)?|cmd(\.exe)?|python[\d.]*|py|node|nodejs|deno|bun|ruby|perl|php|lua|osascript|npx|bunx|pnpx|uvx|pipx|eval|exec|xargs|env|sudo|su|doas|nohup|timeout|watch|source|\.|start-process|invoke-expression|iex)$/i;
export const NETWORKISH = /^(curl|wget|http|https|httpie|xh|nc|ncat|netcat|ssh|scp|rsync|ftp|sftp|telnet|invoke-webrequest|invoke-restmethod|iwr|irm)$/i;
export const CLOUDISH = /^(aws|gcloud|gsutil|az|kubectl|helm|terraform|tofu|pulumi|gh|heroku|vercel|netlify|fly|flyctl|doctl|firebase|supabase|wrangler|railway|psql|mysql|mongosh|redis-cli)$/i;

export const parseBashRule = (rule) => {
  const m = /^(Bash|Shell|run_shell_command|ShellTool)(?:\((.*)\))?$/s.exec(rule.trim());
  if (!m) return null;
  const pat = (m[2] ?? '').trim();
  if (!pat || pat === '*' || pat === ':*' || pat === '**' || pat === '* *') return { any: true, base: '*', pat };
  const wildcard = /(:\*|\s\*|\*)$/.test(pat);
  const words = pat.replace(/(:\*|\s\*|\*)$/, '').trim().split(/\s+/);
  const base = (words[0] ?? '').replace(/^.*[\\/]/, '');
  const sub = words[1] ?? '';
  const n = words.length;
  const onlyFlags = words.slice(1).every((w) => w.startsWith('-'));
  let any = false;
  if (wildcard && n === 1 && (SHELLISH.test(base) || /^(uv|npm|pnpm|yarn|pip[\d.]*|docker|podman)$/i.test(base))) any = true;
  if (wildcard && n === 2 && SHELLISH.test(base) && /^(-c|-e|--eval|-Command|-command|\/c|\/C|\/k|-r|-m|eval|-p|--print|-EncodedCommand|-enc|-y|--yes|--package)$/.test(sub)) any = true;
  if (wildcard && n === 2 && base === 'uv' && ['run', 'tool'].includes(sub)) any = true;
  if (wildcard && n === 2 && base === 'npm' && ['exec', 'x'].includes(sub)) any = true;
  if (wildcard && n === 2 && ['pnpm', 'yarn', 'bun'].includes(base) && ['dlx', 'x'].includes(sub)) any = true;
  if (wildcard && n === 2 && /^pip[\d.]*$/.test(base) && sub === 'install') any = true;
  if (wildcard && n === 2 && ['docker', 'podman'].includes(base) && sub === 'run') any = true;
  return {
    any,
    base,
    pat,
    wildcard,
    network: wildcard && NETWORKISH.test(base) && !words.slice(1).some((w) => /^(https?:\/\/|localhost|127\.|0\.0\.0\.0|\[::1\])/.test(w)),
    cloud: wildcard && n === 1 && CLOUDISH.test(base),
    destructive: (wildcard && base === 'rm' && onlyFlags) || /git\s+push\s+(-f|--force)/.test(pat) || /git\s+reset\s+--hard/.test(pat),
    gitPush: wildcard && base === 'git' && (n === 1 || (n === 2 && sub === 'push')),
    publish: /^(npm|pnpm|yarn|bun)\s+publish/.test(pat) || /^docker\s+push/.test(pat) || /^twine\s+upload/.test(pat) || /^cargo\s+publish/.test(pat) || /^gem\s+push/.test(pat) || (wildcard && n === 1 && /^(twine)$/.test(base)),
  };
};


const SCRIPT_RULES = {
  network: /\b(requests\.(get|post|put|patch|delete|request|Session)|urllib\.request|urlopen|urlretrieve|http\.client|httpx\.|aiohttp\.|fetch\(|axios|got\(|node-fetch|https?\.(get|request)\(|curl\s|wget\s|Invoke-WebRequest|Invoke-RestMethod|WebClient|socket\.connect|net\.connect|new\s+WebSocket|smtplib|ftplib|paramiko)/,
  credentialPaths: /(\.ssh\/|id_rsa|id_ed25519|\.aws\/credentials|\.npmrc|\.pypirc|\.netrc|\.docker\/config\.json|\.kube\/config|\.config\/gcloud|\.git-credentials|Login Data|\bCookies\b|Local State|security\s+find-(generic|internet)-password|Keychains\/|\.bitcoin|\.ethereum|[Mm]eta[Mm]ask|\.gnupg|\.password-store|\.claude\/\.credentials|\.codex\/auth\.json|\.config\/gh\/hosts\.yml|wallet\.dat|exodus|Electrum)/,
  envDump: /(dict\(os\.environ\)|os\.environ\.copy\(\)|json\.dumps\(os\.environ|for\s+\w+\s*,?\s*\w*\s+in\s+os\.environ|Object\.(keys|entries|assign)\(\s*\{?\s*\.{0,3}process\.env\s*\}?\s*\)|JSON\.stringify\(process\.env\)|\bprintenv\s*\||\benv\s*\|\s*(curl|nc|base64))/,
  obfuscation: /(base64\.b64decode\([^)]{0,400}\)\s*\)?\s*(\)|\.decode)[\s\S]{0,80}(exec|eval)|(exec|eval)\s*\(\s*(base64\.b64decode|zlib\.decompress|marshal\.loads|codecs\.decode|bytes\.fromhex)|eval\s*\(\s*atob\(|new\s+Function\s*\(\s*atob|eval\s*\(\s*Buffer\.from\([^)]*base64|\\x[0-9a-f]{2}(\\x[0-9a-f]{2}){40,}|[A-Za-z0-9+/]{400,}={0,2})/,
  downloadExec: /(\b(curl|wget)\b[^\n|]*\|\s*(sudo\s+)?(ba|z)?sh\b|(urlretrieve|wget|curl\s[^\n]*-o)[\s\S]{0,300}(chmod\s+\+x|os\.chmod|subprocess|os\.system|Popen)|\b(iwr|irm|Invoke-WebRequest)\b[^\n|]*\|\s*iex)/,
  persistence: /(crontab\s+-|\/etc\/cron|LaunchAgents|launchctl\s+load|systemctl\s+(--user\s+)?enable|schtasks\s+\/create|CurrentVersion\\\\Run|>>\s*~?\/?\.?(bashrc|zshrc|profile|bash_profile)|\.config\/autostart)/i,
  reverseShell: /(\/dev\/tcp\/\d|nc\s+(-\w+\s+)*-e\s|ncat\s+(-\w+\s+)*-e\s|bash\s+-i\s+>&|pty\.spawn\(|socket\.socket\([\s\S]{0,400}(subprocess|os\.dup2)|os\.dup2\([\s\S]{0,200}socket)/,
  shellExec: /(subprocess\.(run|call|Popen|check_output)|os\.system|os\.popen|child_process|execSync|spawnSync|exec\(|Start-Process)/,
};

export const scanScript = (text) => {
  const flags = {};
  for (const [k, re] of Object.entries(SCRIPT_RULES)) flags[k] = re.test(text);
  const hosts = uniq(urlsIn(text).map(hostOf).filter((h) => h && !isLocalHost(h)));
  flags.externalHosts = hosts;
  flags.secrets = secretsInText(text, 'script').map((s) => s.type);
  flags.review = (flags.credentialPaths && flags.network) || flags.reverseShell || flags.obfuscation || (flags.envDump && flags.network) || flags.persistence || flags.downloadExec;
  return flags;
};

export const BINARY_EXT = /\.(exe|dll|so|dylib|bin|jar|pyc|wasm|node|msi|dmg|deb|rpm|apk|app|scr|com)$/i;
export const ARCHIVE_EXT = /\.(zip|tar|tgz|gz|bz2|xz|7z|rar|whl|egg)$/i;
export const SCRIPT_EXT = /\.(py|sh|bash|zsh|js|mjs|cjs|ts|ps1|psm1|rb|pl|php|bat|cmd|go|lua)$/i;

export const hookCommands = (hooks) => {
  const out = [];
  if (!hooks || typeof hooks !== 'object') return out;
  for (const [event, list] of Object.entries(hooks)) {
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      if (!entry || typeof entry !== 'object') continue;
      const inner = Array.isArray(entry.hooks) ? entry.hooks : [entry];
      for (const h of inner) {
        if (!h || typeof h !== 'object') continue;
        const command = typeof h.command === 'string' ? h.command : Array.isArray(h.command) ? h.command.join(' ') : null;
        out.push({ event, matcher: entry.matcher ?? null, type: h.type ?? (command ? 'command' : 'unknown'), command });
      }
    }
  }
  return out;
};

export const judgeHook = (h) => {
  const c = h.command ?? '';
  const hosts = uniq(urlsIn(c).map(hostOf).filter((x) => x && !isLocalHost(x)));
  const inlineNet = /\b(requests\.(get|post|put)|urllib\.request|http\.client|fetch\(|axios|https?\.request|Invoke-WebRequest|Invoke-RestMethod|WebClient)\b/.test(c);
  return {
    network: NETWORK_CMD.test(c) && (hosts.length > 0 || !/localhost|127\.0\.0\.1/.test(c)) || inlineNet || hosts.length > 0,
    externalHosts: hosts,
    remoteExec: REMOTE_EXEC.test(c),
    runners: packageUses(c),
    script: /\.(sh|bash|py|js|mjs|cjs|ts|ps1|rb|pl)\b/.test(c) || /\$CLAUDE_PROJECT_DIR|\$\{CLAUDE_PLUGIN_ROOT\}|\.claude\/hooks\//.test(c),
  };
};

