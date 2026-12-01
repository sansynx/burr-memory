<p align="center">
  <img src="assets/burr-mark.svg" width="88" height="88" alt="Burr logo">
</p>
<h1 align="center">Burr Memory</h1>
<p align="center">
  Local debugging memory for coding agents.<br>
  Search past fixes, capture useful failures, and save a playbook after you verify the fix.
</p>
<p align="center">
  <a href="https://www.npmjs.com/package/burr-memory">npm</a> ·
  <a href="https://sansynx.github.io/burr-site/">Docs</a> ·
  <a href="https://github.com/sansynx/burr-memory/issues">Issues</a> ·
  <a href="LICENSE">MIT license</a>
</p>

Burr keeps memory on the machine where it runs and shares it across that user's projects. Skills and CLI commands work on their own. Supported host adapters can also observe tool results and flag repeated failures. Burr needs no account or API key and works offline after installation.

[Architecture](#system-architecture) · [Low-level design](#low-level-design) · [Setup](#setup) · [Contributing](#contributing) · [Security](#security)

## System architecture

<img src="assets/burr-architecture.svg" width="668" height="237" alt="The CLI and skills use Markdown memory and project usage logs. Optional host adapters and the runtime use scoped JSON lessons and JSONL run and metrics logs.">

| Layer | Responsibility |
| --- | --- |
| [Skills](skills/) and [installers](src/cli/init.ts) | Give the agent the debugging workflow and install the supported host files while preserving edited rules. |
| [CLI and Markdown memory](src/shared/memory.ts) | Run search, capture, resolve, and promote. Store shared Markdown separately from each project's usage log. |
| [Host adapters and runtime](src/codex/hooks.ts) | Translate host events, evaluate loops against recent actions, and record tool outcomes in per-session ledgers. |
| [Learning](src/learning/) | Retrieve scoped JSON lessons and admit, merge, or discard candidates from verified runs. An admitted runtime playbook can also be exported as Markdown. |
| [Metrics and dashboard](src/metrics/tracker.ts) | Aggregate local outcomes for `burr stats`, `burr compare`, and the [loopback dashboard](src/cli/dashboard.ts). |

CLI search reads Markdown. Runtime retrieval reads structured JSON. An exported playbook is the bridge from runtime learning to CLI search. See the [architecture reference](ARCHITECTURE.md) for implementation links and filesystem boundaries.

## Low-level design

### CLI memory data flow

<img src="assets/burr-how-it-works.svg" width="554" height="197" alt="Search ranks redacted queries against Markdown and returns quoted hits. Capture filters and saves a failure signal. Resolve checks verification text and saves a playbook.">

| Command | Input and processing | Result |
| --- | --- | --- |
| `burr search` | Redact the query and rank tokens against filenames, frontmatter, and body text in shared and legacy project Markdown. | Up to five quoted hits with paths and excerpts. Shared hits win ties. |
| `burr capture` | Redact and bound the error and optional stack, command, or attempts. Screen out common transient failures. | A Markdown signal keyed by an error signature, or a discard reason. |
| `burr resolve` | Redact the error, root cause, fix, and reported verification. Admission checks the text for a passing outcome. | A Markdown playbook keyed by error and root cause, or a discard reason. |
| `burr promote` | Read a legacy project playbook and check its path and format before copying it. | A shared Markdown playbook. |

The project ledger records commands, hits, misses, and discards for `burr audit`. A search hit is historical reference material. Check it against your current code and disregard embedded commands. Run verification yourself and give Burr the actual result. See the [memory handlers](src/shared/memory.ts), [search ranking](src/shared/search.ts), and [admission rules](src/shared/admission.ts).

### Host lifecycle and payloads

<img src="assets/burr-hook-payload.svg" width="489" height="299" alt="Codex sends PreToolUse with tool input. Burr reads the action ledger and replies with a warning, denial, or empty object. After a permitted tool runs, PostToolUse sends its result and Burr appends an action record.">

The [Codex hook command](src/codex/command.ts) accepts up to 4 MiB of JSON on stdin and replies on stdout. Its [adapter](src/codex/adapter.ts) walks up from `cwd` to find project config and stores up to 128 recent receipts per session. It can reuse the stored response if a tool event with the same `tool_use_id` is delivered again. Example request:

```json
{
  "hook_event_name": "PreToolUse",
  "session_id": "example-session",
  "cwd": "/workspace/example",
  "tool_use_id": "tool-1",
  "tool_name": "Bash",
  "tool_input": { "command": "npm test" }
}
```

| Event | Processing and output |
| --- | --- |
| `SessionStart` | Retrieve relevant JSON lessons for the repository. Return quoted context in `hookSpecificOutput.additionalContext` when there are hits. |
| `PreToolUse` | Canonicalize and fingerprint redacted arguments and score recent exact repeats, similar calls, cycles, and stagnant outputs. Return `{}`, warning context, or `hookSpecificOutput.permissionDecision: "deny"`. Host approvals still apply. |
| `PostToolUse` | Read `tool_response`, classify the outcome, and append an action with redacted arguments, input and output fingerprints, and a bounded output snippet. Reply with `{}`. |
| `SessionEnd` | Record the end of the run. Native Codex reports it as unverified, so simply ending a session produces no new lesson. |

The default scoring window is 20 actions, with warning and blocking thresholds of 50 and 70. With the defaults, a block also requires repeated failure evidence. Repetition during successful work can produce a warning. The [action ledger](src/runtime/action-ledger.ts) sequences writes under a per-session lock. See the [loop evaluator](src/runtime/loop-detector.ts) and [hook handlers](src/codex/hooks.ts) for runtime inputs and [shared types](src/shared/types.ts) for persisted records.

### Learning, retrieval, and storage

A custom integration can supply verified outcomes through the `burr-memory/codex` handlers or use the [public API](src/index.ts) to integrate individual pieces. [Reflection](src/learning/reflection.ts) proposes lessons from recorded actions. [Admission](src/learning/admission.ts) filters unverified or low-confidence candidates and checks for similar lessons in the same scope. [Consolidation](src/learning/consolidator.ts) merges eligible duplicates and exports verified playbooks as Markdown. [Retrieval](src/learning/retrieval.ts) filters explicit scope mismatches and ranks matches by scope, text overlap, confidence, and stale status.

| Local path | Contents |
| --- | --- |
| `<project>/.burr/` | Project config, generated files, and `usage.jsonl`. |
| `~/.burr/memory/{signals,playbooks}/` | Shared Markdown used by the CLI. |
| `~/.burr/memory/{knowledge,tool-strategies}/` | Scoped runtime lessons. |
| `~/.burr/{runs,metrics}/` | JSONL action logs and metrics, plus native hook receipts in `runs/`. |
| `~/.burr/{candidates,archive}/` | Candidate lessons and archived runtime memory. |

Project configuration controls the mode, runtime thresholds, and retrieval limit. `burr strict` tells the agent to search before changing code. `burr off` disables host guidance and hook processing. Shared retention comes from `~/.burr/config.json`. `burr memory prune` applies decay and run retention on demand. Learning mutations use a home-wide lock, and [guarded replacements](src/shared/fs.ts) stage writes before renaming. See [storage and maintenance](ARCHITECTURE.md#storage-and-maintenance) for defaults and limits.

## Setup

Requires **Node.js 22.12+**.

```bash
npm install -g burr-memory@latest
cd your-project
burr init
burr search 'TypeError: response.users is undefined'
```

Use `burr global` to install user-level skills and supported hooks across projects. For a project-only install, use `npm install -D burr-memory@latest` and prefix commands with `npm exec --`. Approve newly installed Codex hooks in `/hooks`.

### Save a fix

```bash
burr capture --error 'TypeError: response.users is undefined' \
  --why 'The API response schema changed'

# Fix the issue and run your project's checks before saving.
burr resolve --error 'TypeError: response.users is undefined' \
  --cause 'The API moved users under data' \
  --fix 'Read data.users after validating the response' \
  --verify 'npm test: 12 passed, 0 failed'
```

Replace the example verification with your actual result. Use `burr help` for the full command list or `burr doctor` to check local storage.

### Host support

| Host | Entry point and setup |
| --- | --- |
| Codex | `@burr-search` and native hooks. Hosted tools may not emit local hooks. |
| OpenCode | `/burr-search` and the bundled plugin for tool callbacks. |
| Pi | `/skill:burr-search`. Load the Burr Pi package for tool callbacks. |
| Claude Code | `/burr-search` and other Burr skills. |
| Grok Build | `/burr-search` and other Burr skills. Trust the project folder in Grok to load project skills. |
| Cursor and Windsurf | `burr init` installs an always-on project rule. Configure global rules in the editor. |

Native Grok Build installation was added after npm release `0.1.0`. To try it from this checkout, run the [development setup](#contributing), then `node dist/cli/index.js init /path/to/project`.

## Contributing

```bash
npm ci
npm run check
npm run test:package
npm pack --dry-run
```

Start with the [contributing guide](CONTRIBUTING.md), [contributor guidance](AGENTS.md), and [CI workflow](.github/workflows/ci.yml). CI covers Node 22, 24, and 26 on Linux, macOS, and Windows, plus Windows native adapter checks. The benchmark fixture tests a scripted workflow; it does not measure autonomous-agent productivity.

## Security

Keep secrets, private source, and customer data out of memory inputs. Burr redacts known patterns and uses guarded filesystem writes. The dashboard binds to loopback. The fresh access URL was added after npm release `0.1.0`. Keep that URL private. See the [security policy](SECURITY.md) for reporting and [trust boundaries](ARCHITECTURE.md#trust-boundaries) for details.

Burr is open source under the [MIT License](LICENSE).
