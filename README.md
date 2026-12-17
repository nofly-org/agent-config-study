# We read 67,800 files from 56,000 public repos to see what coding agents may do without asking. Nearly half of the personal approval lists allow any code.

By the [NoFly](https://www.nofly.ai/?utm_source=github&utm_medium=readme&utm_campaign=agent-config-study&utm_content=byline) team, December 2026.

Coding agents ask before they run a command, unless a file tells them not to. Approval lists, skills, slash commands, subagents and plugin marketplaces decide what an agent may do without asking and whose code it runs. Developers commit these files, copy them from project to project, and more and more often let the agent write them.

This is our second look at agent configuration in public GitHub repositories. The [first study](https://github.com/nofly-org/mcp-config-study) covered MCP server configs and rules files. This one covers the rest: the permission settings of Claude Code, Codex, Gemini CLI, VS Code and Cursor, and the skills, slash commands, subagents and plugin marketplaces that agents load. We also looked at one related setting outside agent config: Python code that loads Hugging Face models with `trust_remote_code=True`.

## TL;DR

- **67,806 files from 56,335 public repos.** Among them: 27,008 agent settings files, 14,675 skills, 1,556 slash commands, 4,798 subagents, 3,736 plugin marketplaces and 4,029 Python files that load models with `trust_remote_code=True`.
- **6,884 repos commit Claude Code's personal approval file**, `.claude/settings.local.json`, which is meant to stay out of git. **In 45.4% of those with allow rules, the agent may run any code without asking**, mostly through rules such as `Bash(node:*)`, `Bash(python3:*)` and `Bash(pip:*)`. In shared project settings the figure is 23.8%.
- **Approval lists record keys.** Claude Code saves each approved command word for word, so a key typed into a command ends up in the file. 298 committed personal approval files hold a secret inside an approved command. Across all agent settings files we found 404 distinct keys in recognisable provider formats, in 401 repos. We did not test any of them.
- **221 Codex configs in 205 repos turn off both approvals and the sandbox** with `approval_policy = "never"` and `sandbox_mode = "danger-full-access"`.
- **Skills pre-approve the shell.** 637 of the 1,387 skills that declare `allowed-tools` (45.9%) let the agent run any shell command without asking while the skill is active, 571 of them with a bare `Bash`. 99% of the package-runner commands in skills name no version, and 5 skills install, without a version, packages that have shipped malicious releases.
- **985 of 1,556 slash commands pre-approve any shell command.**
- **34.2% of subagents (1,642 of 4,798) declare no `tools`**, so they get every tool the main session has, MCP tools included.
- **Plugin marketplaces:** 43.6% of the 6,426 plugins that marketplaces fetch from other repositories are not pinned to a commit. 11 marketplaces install plugins from 10 GitHub accounts that were deleted or renamed, and anyone can register those names.
- **Models:** 8,657 `trust_remote_code=True` calls in 3,713 repos, and 7 of them pin a commit. 4 repos load a model from a Hugging Face name that is free to register.

**Check your own repo.** `npx @nofly/agent check` flags approval rules that let an agent run any code without asking, and `npx @nofly/agent secrets --history` finds keys in the repo and its git history, approval lists included. Both run on your machine, with no account.

## What we collected

| What | Files | Repos |
|---|---:|---:|
| Claude Code project settings (`.claude/settings.json`) | 8,476 | 8,350 |
| Claude Code personal settings (`.claude/settings.local.json`) | 6,892 | 6,884 |
| VS Code settings with agent auto-approve keys | 3,605 | 3,604 |
| Codex (`config.toml`) | 1,712 | 1,575 |
| Gemini CLI (`.gemini/settings.json`) | 1,332 | 1,323 |
| opencode (`opencode.json`) | 1,259 | 920 |
| Cursor CLI (`.cursor/cli.json`) | 223 | 223 |
| Other agent settings files | 3,119 | 1,978 |
| Skills (`SKILL.md`) | 14,675 | 11,308 |
| Subagents (`.claude/agents/*.md`) | 4,798 | 3,823 |
| Slash commands (`.claude/commands/*.md`) | 1,556 | 1,096 |
| Plugin marketplaces (`.claude-plugin/marketplace.json`) | 3,736 | 3,736 |
| Python files that call a model loader with `trust_remote_code=True` | 4,029 | 3,713 |

We also collected 3,748 plugin manifests, 1,655 plugin hook files, 1,518 MCP bundle manifests, 808 Gemini CLI extensions and 841 GitHub Copilot custom agents. 390 settings files did not parse. The rest of the 67,806 files did not match on a closer look, such as Python files that mention `trust_remote_code` without setting it to `True`.

## 1. Approval lists that allow any code

Claude Code asks before it runs a shell command. When you approve one and tell it not to ask again, it adds a rule such as `Bash(npm run test:*)` to `.claude/settings.local.json`. Rules shared with the whole team live in `.claude/settings.json`.

A wildcard rule on an interpreter, a shell, a package runner or a package manager approves any code. `Bash(python3:*)` matches `python3 -c` followed by anything. `Bash(npx:*)` runs any package, and `Bash(pip:*)` installs any package and runs its install scripts.

| Settings file | Files with allow rules | Allow any code |
|---|---:|---:|
| Claude Code, personal (`.claude/settings.local.json`) | 6,763 | 3,068 (45.4%) |
| Claude Code, project (`.claude/settings.json`) | 5,225 | 1,246 (23.8%) |

The programs most often approved with a wildcard in personal approval lists:

| Program | Files |
|---|---:|
| `node` | 1,044 |
| `python3` | 1,029 |
| `python` | 1,016 |
| `pip` | 843 |
| `powershell` | 453 |
| `docker` | 224 |
| `bash` | 217 |

People approve these one prompt at a time, to get a task done. The list grows, nobody reviews it, and once it is committed it tells everyone what the agent on that machine could do unprompted.

The other agents have the same switches:

- **Codex.** Of 1,546 configs in `.codex/` or `codex/` folders (1,436 repos), 462 set `approval_policy = "never"`, and 221 of those (205 repos) also set `sandbox_mode = "danger-full-access"`. That agent runs every command without asking and without a sandbox.
- **VS Code.** 145 of 3,605 settings files turn on global auto-approve, which runs every tool without asking. 51 auto-approve every terminal command.
- **Gemini CLI.** 23 of 1,332 settings files turn on YOLO mode.
- **Claude Code project settings.** 135 make `bypassPermissions` the default mode. 532 set `enableAllProjectMcpServers`, which approves every MCP server the repository declares, including servers added by later commits.

## 2. Keys in approval lists

Claude Code saves an approved command word for word. If the command contained a key, as in `curl -H "Authorization: Bearer ..."` or `OPENAI_API_KEY=... python app.py`, the key is now in the approval file, and once the file is committed it is in the repository's history.

412 committed personal approval files contain something that looks like a secret. In 298 of them it sits inside an approved command. Across all 27,008 agent settings files, 918 files in 883 repos contain one.

404 distinct keys, in 401 repos, have a recognisable provider format:

| Format | Distinct keys | Repos |
|---|---:|---:|
| `sk-` keys used by many OpenAI-compatible providers | 241 | 244 |
| OpenRouter | 102 | 105 |
| Supabase | 18 | 18 |
| Google | 16 | 16 |
| Anthropic | 12 | 12 |
| GitHub | 8 | 8 |
| Figma, npm, OpenAI and AWS | 7 | 6 |

Some keys appear in more than one repository, which is why a row can have more repos than keys. On top of these we found 207 JWTs that are not public anon keys, 82 URLs with passwords and 78 bearer tokens. We matched formats only, removed placeholders, low-entropy values and duplicates, and did not test any key. Some will already be revoked by the providers' own secret scanning.

## 3. Skills

A skill is a folder with a `SKILL.md` file. The agent loads it when a task matches its description and follows its instructions. Its frontmatter can pre-approve tools with `allowed-tools`.

We collected 14,675 `SKILL.md` files from 11,308 repos (12,124 distinct files).

- **Pre-approved shell.** 1,387 skills declare `allowed-tools`. 637 of them (45.9%) let the agent run any shell command without asking while the skill is active: 571 with a bare `Bash`, the rest with a wildcard on an interpreter or package runner.
- **Unpinned packages.** 817 skills tell the agent to start a tool with a package runner such as `npx` or `uvx`, and 778 tell it to install packages. 99% of the runner commands and 97.8% of the install commands name no version.
- **Packages that shipped malicious releases.** 5 skills install, without a version, a package whose later releases included malicious versions:

  | Package | Advisory |
  |---|---|
  | `litellm` (PyPI) | [MAL-2026-2144](https://osv.dev/vulnerability/MAL-2026-2144) |
  | `agent-framework` (PyPI) | [MAL-2026-20101](https://osv.dev/vulnerability/MAL-2026-20101) |
  | `debug` (npm) | [MAL-2025-46974](https://osv.dev/vulnerability/MAL-2025-46974) |
  | `axios` (npm) | [MAL-2026-2307](https://osv.dev/vulnerability/MAL-2026-2307) |
  | `ai-figure` (npm) | [MAL-2026-4126](https://osv.dev/vulnerability/MAL-2026-4126) |

  An agent that followed one of these skills while a malicious version was the newest release installed it. We left out 3 skills that run `npx nx`, because inside an Nx workspace npx uses the locally installed, lockfile-pinned version.
- **Look-alikes.** 2 skills run `npx wp-env` and `npx wp-scripts`. The real tools are `@wordpress/env` and `@wordpress/scripts`. The unscoped names were malware ([MAL-2026-5582](https://osv.dev/vulnerability/MAL-2026-5582), [MAL-2022-7234](https://osv.dev/vulnerability/MAL-2022-7234)), and npm has replaced them with security placeholders.
- **Packages that do not exist.** 27 package names in 29 skills do not exist on npm or PyPI. Anyone who registers one of them decides what those skills install. We are not publishing the names.
- **Download and run.** 93 skills in 89 repos pipe a download straight into a shell, as in `curl ... | sh`. Of the 71 distinct files, 26 use only well-known installers.
- **Hidden text.** 539 skills contain HTML comments, which the agent reads but GitHub's rendered view hides. We read the 74 longest and found no hidden instructions. None contained Unicode tag characters or bidirectional overrides.

## 4. Slash commands and subagents

**Slash commands.** 1,551 of 1,556 command files declare `allowed-tools`, and 985 of them pre-approve any shell command: 892 with a bare `Bash`, 16 with `Bash(*)` and 77 with a wildcard on an interpreter.

**Subagents.** A subagent's `tools` field lists the tools it may use. Without it, the subagent gets every tool the main session has. 1,642 of 4,798 subagents (34.2%) have no `tools` field. That does not skip approvals, but it means a subagent written for a narrow job, such as reviewing a diff, can use every MCP tool and every command already approved in the session. 37 subagents set `permissionMode: bypassPermissions`.

## 5. Plugin marketplaces

A marketplace is a catalog, `.claude-plugin/marketplace.json`, that lists plugins and where to get each one. Plugins can contain hooks and MCP servers, which run code on the user's machine.

3,736 marketplaces list 39,096 plugins. Most ship inside the marketplace's own repository. 6,426 are fetched from somewhere else, and of those:

| Pinned to | Plugins |
|---|---:|
| Nothing | 2,801 (43.6%) |
| A commit (`sha`) | 2,935 |
| A branch or tag (`ref`), which can move | 682 |
| An exact package version | 8 |

The unpinned ones install whatever the source repository holds at install time.

The sources point at 3,060 distinct GitHub repositories, and 196 of them return not found, because they were deleted or made private. More serious are sources whose GitHub account is gone. 10 accounts that marketplaces install from were deleted (5) or renamed (5). After a rename GitHub redirects to the new name, but only until someone registers the old one, and GitHub blocks reuse of a renamed repository's name only for popular repositories. Whoever registers one of these names decides what that plugin installs.

These 10 accounts appear in 11 marketplaces. 5 of the 11 are old copies of Anthropic's official marketplace. Anthropic has fixed those entries upstream: all 198 GitHub owners in the current official marketplace exist.

## 6. Models loaded with trust_remote_code

`trust_remote_code=True` tells Hugging Face Transformers, and libraries built on it, to download and run Python code from the model repository. If the model ID points at a name someone else can claim, they decide what that code is. Palo Alto Networks Unit 42 described this as [model namespace reuse](https://unit42.paloaltonetworks.com/model-namespace-reuse/).

- **8,657 calls in 4,029 files (3,713 repos)**: 8,399 `from_pretrained`, 182 vLLM `LLM`, 52 `pipeline`, 22 `SentenceTransformer` and 2 `CrossEncoder`.
- **Almost nothing is pinned.** 7 calls pin `revision` to a commit hash, 36 to a branch or tag, 183 pass a variable and 8,431 pin nothing. The code that runs is whatever the model repository holds that day.
- **2,148 calls in 1,027 repos name a model on the Hub**, as a literal or a constant in the same file. The rest pass a variable or a local path. Those calls load 542 distinct models. Of the 509 still on the Hub, 267 ship custom code that `trust_remote_code=True` runs, and 36 have been renamed, with the Hub redirecting the old ID.
- **4 repos load a model whose namespace nobody holds any more.** 3 load from organisations that renamed themselves: the Hub still redirects the old ID, but the old name is free. 1 loads from a deleted account. We are not publishing the names.

## What to do

1. **Keep `.claude/settings.local.json` out of git.** If you committed one, read it for keys, rotate any you find, and add it to `.gitignore`. Deleting the file does not remove the keys from history.
2. **Approve commands, not interpreters.** Approve the exact command you need, such as `Bash(npm run test)`, not the program that runs it. `Bash(python3:*)`, `Bash(node:*)`, `Bash(npx:*)` and `Bash(pip:*)` approve any code.
3. **Keep approvals or the sandbox.** Run Codex with `approval_policy = "never"` and `sandbox_mode = "danger-full-access"` only in a throwaway container or VM.
4. **Give skills, commands and subagents the narrowest tools that do the job.** Write `allowed-tools: Bash(npm run build)` instead of `Bash`, and give every subagent a `tools` list.
5. **Pin what you install.** Exact versions in skills, `sha` for plugins in a marketplace, and `revision` set to a commit hash for models loaded with `trust_remote_code=True`.
6. **Let your agent check its own setup.** [nofly-org/skills](https://github.com/nofly-org/skills) adds `/nofly:permissions`, which finds rules such as `Bash(python3:*)` in Claude Code, Codex, Gemini CLI, Cursor, VS Code and opencode settings and proposes narrow ones; `/nofly:secrets`, which finds keys in the repo and its git history and plans the rotation; and `/nofly:vet`, which checks a skill, plugin, marketplace or Hugging Face model before you add it. They run [NoFly](https://github.com/nofly-org/agent), our open-source firewall for AI coding agents, locally and without an account.

## Method and limits

- **Source.** GitHub's code search API on 11 December 2026: 32 queries, split by file size into 87 searches to get past the 1,000-results-per-query cap. We downloaded each matching file at the commit the search returned.
- **Sample.** Code search ranks by relevance, not at random, and GitHub's index leaves out most forks. The numbers describe this sample, not all of GitHub. Many files are demos and templates. They matter because they are what people copy. We cannot tell which files are still in use.
- **Approval lists.** We parsed `permissions.allow` in Claude Code settings and the equivalent keys of the other agents. "Any code" means a bare `Bash` or `Bash(*)`, or a wildcard rule on a shell, an interpreter, a package runner or a package manager, such as `Bash(python:*)`, `Bash(node:*)`, `Bash(pip:*)`, `Bash(npx:*)` or `Bash(docker:*)`. Rules on wrapper commands alone, such as `timeout` and `xargs`, are not counted. For Codex we counted only `config.toml` files inside `.codex/` or `codex/` folders.
- **Secrets.** Known token formats, with placeholders and low-entropy values removed, JWTs whose role is `anon` or `authenticated` excluded because those are public by design, and keys counted once per distinct value. Nothing was tested.
- **Packages.** Package names in skill commands (`npx`, `bunx`, `pnpm dlx`, `uvx`, `pipx`, `npm install`, `pip install` and others), checked against [OSV.dev](https://osv.dev) and the npm and PyPI registries. We reviewed the missing names by hand and dropped parser noise, such as prose after `pip install`, version numbers and placeholders.
- **GitHub accounts and repositories.** GitHub's GraphQL and REST APIs on 11 December 2026. A source counts as renamed when GitHub redirects the repository to another owner.
- **Models.** We resolved model IDs written as literals or as constants in the same file, then looked each one up on the Hugging Face Hub, including whether the model ships custom code, whether the Hub redirects it, and whether its namespace exists as a user or an organisation. We reviewed the free namespaces by hand and dropped local folder names, test fixtures and a model that loads from ModelScope.
- **Hand checks.** Numbers that come from a hand check on top of the scripts' output are in [`data/manual-review.json`](data/manual-review.json).
- **Not covered.** Scripts bundled inside skills and plugins, and the hooks inside settings files and plugins, which we counted but did not review.
- **Privacy and disclosure.** This study names no repository, and does not publish package names that nobody owns or the names of free GitHub accounts and Hugging Face namespaces. Before publishing, we notified the maintainers of affected repositories: with a private vulnerability report where the repository accepts them, and otherwise with a short public issue: 11 notices in all, 3 private reports and 8 issues. We reported committed keys only where a private report was possible; no public issue mentions a key.

## Data and scripts

- [`data/runtime-stats.json`](data/runtime-stats.json): agent settings files.
- [`data/secrets-unique.json`](data/secrets-unique.json): secrets in agent settings files, counted by distinct value.
- [`data/skills-stats.json`](data/skills-stats.json): skills.
- [`data/agents-stats.json`](data/agents-stats.json): slash commands, subagents and Copilot custom agents.
- [`data/plugins-stats.json`](data/plugins-stats.json): plugin marketplaces, plugins, hooks, MCP bundles and Gemini CLI extensions.
- [`data/models-stats.json`](data/models-stats.json): `trust_remote_code=True` calls.
- [`data/manual-review.json`](data/manual-review.json): numbers from hand checks.
- [`scripts/plan.json`](scripts/plan.json): the code search queries, split by file size.
- [`scripts/search.mjs`](scripts/search.mjs) and [`scripts/fetch.mjs`](scripts/fetch.mjs): run the queries and download each file at the commit the search returned.
- `scripts/analyze-*.mjs` and [`scripts/lib.mjs`](scripts/lib.mjs): the analysis.

To reproduce, you need Node.js 20 or later and the [GitHub CLI](https://cli.github.com), signed in:

```sh
node scripts/search.mjs scripts/plan.json work
node scripts/fetch.mjs work
node scripts/analyze-runtime.mjs work results results/private
node scripts/analyze-skills.mjs analyze work results results/private
node scripts/analyze-agents.mjs work results results/private
node scripts/analyze-plugins.mjs work results results/private
node scripts/analyze-models.mjs work results results/private
```

The search step takes several hours because of code search rate limits, and results change over time, so a new run will not match these numbers exactly. The analysis calls the GitHub API, OSV, npm, PyPI and the Hugging Face Hub. It writes aggregates to `results/` and per-repository findings to `results/private/`.

## License

Scripts: Apache-2.0 (see [LICENSE](LICENSE)). Data and text: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
