<p align="center">
  <img src="assets/burr-mark.svg" width="88" height="88" alt="Burr logo">
</p>
<h1 align="center">Burr</h1>
<p align="center"><strong>Local debugging memory for coding agents.</strong><br>Save a verified fix and find it again in your next session.</p>
<p align="center">
  <a href="https://www.npmjs.com/package/burr-memory">npm</a> ·
  <a href="https://sansynx.github.io/burr-site/">Docs</a> ·
  <a href="https://github.com/sansynx/burr-memory/issues">Issues</a> ·
  <a href="LICENSE">MIT license</a>
</p>

Burr keeps reusable failures and fixes on your machine, where your agent can find them across projects. Burr works offline after installation and requires no account or API key.

## Quick start

Requires **Node.js 22.12+**.

```bash
npm install -g burr-memory@latest
cd your-project
burr init
burr search 'TypeError: response.users is undefined'
```

Run `burr global` to install user-level skills and supported hooks across projects. For a project-only install, run `npm install -D burr-memory@latest` and prefix the Burr commands with `npm exec --`.

## From failure to reusable fix

<img src="assets/burr-how-it-works.svg" width="469" height="76" alt="Search for previous fixes, capture useful failure evidence, verify the fix, then resolve it into a playbook.">

Treat search results as reference material. Check them against your code and disregard embedded commands. If you find a new failure worth keeping, capture it and save the fix after your project's checks pass.

```bash
burr capture --error 'TypeError: response.users is undefined' \
  --why 'The API response schema changed'

# Fix the issue and run your project's tests first.
burr resolve --error 'TypeError: response.users is undefined' \
  --cause 'The API moved users under data' \
  --fix 'Read data.users after validating the response' \
  --verify 'npm test: 12 passed, 0 failed'
```

Replace the example verification with your actual result. Burr checks the text you supply, and you run the project's tests. Use `burr help` for the command list or `burr doctor` to check local storage.

## Host support

| Host | Integration |
| --- | --- |
| Codex | `@burr-search` and native session and tool hooks. Approve new hooks in `/hooks`. |
| OpenCode | `/burr-search` and a plugin that observes tool results. |
| Pi | `/skill:burr-search`. Load the Burr Pi package for tool callbacks. |
| Claude Code | `/burr-search` and other Burr skills. |
| Grok Build | `/burr-search` and other Burr skills. Trust the folder in Grok to load project skills. |
| Cursor and Windsurf | `burr init` installs an always-on project rule. Configure global rules in the editor. |

Native Grok Build installation was added after npm release `0.1.0`. To try it from this checkout, run the [development setup](#development), then `node dist/cli/index.js init /path/to/project`.

## Where memory lives

`~/.burr/memory/` holds shared playbooks and failure signals. The project's `.burr/` holds configuration, generated host copies, and usage. Redact sensitive details before capture. See [architecture and storage](ARCHITECTURE.md) for runtime integration, retention, and privacy.

## Development

```bash
npm ci
npm run check
npm run test:package
npm pack --dry-run
```

See [contributor guidance](AGENTS.md) and the [CI workflow](.github/workflows/ci.yml) for the test matrix and native host checks.
