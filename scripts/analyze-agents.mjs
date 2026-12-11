import { mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { loadIndex, readData, frontmatter, toolList, parseBashRule, HIDDEN, secretsInText, packageUses, REMOTE_EXEC, NETWORK_CMD, pct, countBy, uniq } from './lib.mjs';

const [dataDir, outDir, privDir] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
mkdirSync(privDir, { recursive: true });

const kindOf = (p) => {
  const s = p.replace(/\\/g, '/');
  if (/(^|\/)\.claude\/agents\/.+\.md$/i.test(s)) return 'claude-subagent';
  if (/(^|\/)\.claude\/commands\/.+\.md$/i.test(s)) return 'claude-command';
  if (/(^|\/)\.github\/agents\/.+\.md$/i.test(s)) return 'copilot-agent';
  return null;
};

const rows = [];
for (const r of loadIndex(dataDir, 'agents')) {
  const kind = kindOf(r.path);
  if (!kind) continue;
  if (/(^|\/)(readme|index|claude|agents)\.md$/i.test(r.path)) continue;
  const text = readData(dataDir, r);
  if (text === null) continue;
  const { fm, body } = frontmatter(text);
  const a = { id: r.id, repo: r.repo, path: r.path, kind, fork: r.fork, hash: createHash('sha1').update(text.replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 16) };
  a.hasFrontmatter = !!fm;
  const toolsField = kind === 'claude-command' ? fm?.['allowed-tools'] : fm?.tools;
  a.toolsDeclared = !!fm && toolsField !== undefined && toolsField !== '';
  const tools = toolList(toolsField) ?? [];
  a.tools = tools.length;
  a.toolsAll = tools.some((t) => /^(\*|all|\["\*"\])$/i.test(t.replace(/['"]/g, '').trim()));
  const rules = tools.map(parseBashRule).filter(Boolean);
  a.bash = rules.length > 0 || tools.some((t) => /^(bash|shell|terminal|runCommands|run_in_terminal|execute|runInTerminal)$/i.test(t.replace(/['"]/g, '').trim()));
  a.bashAny = rules.some((x) => x.any);
  a.permissionMode = fm?.permissionMode ?? fm?.['permission-mode'] ?? null;
  a.model = fm?.model ?? null;
  a.hasHooks = !!fm && Object.prototype.hasOwnProperty.call(fm, 'hooks');
  a.mcpServers = !!fm && (Object.prototype.hasOwnProperty.call(fm, 'mcpServers') || Object.prototype.hasOwnProperty.call(fm, 'mcp-servers'));
  a.disallowed = !!fm?.disallowedTools;
  if (kind === 'claude-command') {
    const bangs = [...body.matchAll(/!`([^`\n]+)`/g)].map((m) => m[1]);
    a.bangCommands = bangs.length;
    a.bangNetwork = bangs.some((c) => NETWORK_CMD.test(c));
    a.bangRemoteExec = bangs.some((c) => REMOTE_EXEC.test(c));
    a.bangRunners = bangs.flatMap((c) => packageUses(c)).length;
  }
  a.htmlComments = HIDDEN.htmlComment(body).length;
  a.zeroWidth = HIDDEN.zeroWidth(text);
  a.bidi = HIDDEN.bidi(text);
  a.tags = HIDDEN.tags(text);
  a.tagText = a.tags ? HIDDEN.decodeTags(text).join(' | ').slice(0, 400) : null;
  a.secrets = secretsInText(text, 'agent').map((x) => ({ type: x.type, h: x.h }));
  rows.push(a);
}
writeFileSync(join(privDir, 'agents-files.jsonl'), rows.map((x) => JSON.stringify(x)).join('\n') + '\n');

const repos = (arr) => new Set(arr.map((x) => x.repo)).size;
const uniqH = (arr) => new Set(arr.map((x) => x.hash)).size;
const sub = rows.filter((x) => x.kind === 'claude-subagent' && x.hasFrontmatter);
const cmd = rows.filter((x) => x.kind === 'claude-command');
const cop = rows.filter((x) => x.kind === 'copilot-agent');
const stats = {
  generated: new Date().toISOString(),
  subagents: {
    files: sub.length,
    repos: repos(sub),
    uniqueContents: uniqH(sub),
    noToolsField: sub.filter((x) => !x.toolsDeclared).length,
    noToolsFieldPct: pct(sub.filter((x) => !x.toolsDeclared).length, sub.length),
    noToolsFieldUnique: uniqH(sub.filter((x) => !x.toolsDeclared)),
    withBash: sub.filter((x) => x.bash).length,
    bashAny: sub.filter((x) => x.bashAny).length,
    permissionMode: countBy(sub, (x) => x.permissionMode),
    withHooks: sub.filter((x) => x.hasHooks).length,
    withMcpServers: sub.filter((x) => x.mcpServers).length,
    model: countBy(sub, (x) => x.model),
    htmlComments: sub.filter((x) => x.htmlComments).length,
    tagChars: sub.filter((x) => x.tags).length,
    bidi: sub.filter((x) => x.bidi).length,
    secrets: sub.filter((x) => x.secrets.length).length,
  },
  commands: {
    files: cmd.length,
    repos: repos(cmd),
    withAllowedTools: cmd.filter((x) => x.toolsDeclared).length,
    bashAny: cmd.filter((x) => x.bashAny).length,
    withBangCommands: cmd.filter((x) => x.bangCommands).length,
    bangNetwork: cmd.filter((x) => x.bangNetwork).length,
    bangRemoteExec: cmd.filter((x) => x.bangRemoteExec).length,
    bangRunners: cmd.filter((x) => x.bangRunners).length,
    secrets: cmd.filter((x) => x.secrets.length).length,
  },
  copilotAgents: {
    files: cop.length,
    repos: repos(cop),
    noToolsField: cop.filter((x) => !x.toolsDeclared).length,
    toolsAll: cop.filter((x) => x.toolsAll).length,
    withMcpServers: cop.filter((x) => x.mcpServers).length,
    secrets: cop.filter((x) => x.secrets.length).length,
  },
};
writeFileSync(join(outDir, 'agents-stats.json'), JSON.stringify(stats, null, 2));
console.log(JSON.stringify(stats, null, 1));
