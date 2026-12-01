# Contributing to Burr

Open a [GitHub issue](https://github.com/sansynx/burr-memory/issues) for bugs and feature proposals. Describe the behavior, host, and Node version. Use synthetic examples and follow the [security policy](SECURITY.md) for vulnerability reports.

## Develop locally

Use Node.js 22.12+ and the committed npm lockfile.

```sh
npm ci
npm run check
npm run test:package
npm pack --dry-run
```

Read [AGENTS.md](AGENTS.md) for the product rules and [ARCHITECTURE.md](ARCHITECTURE.md) before changing storage or runtime boundaries. Include a regression test for a bug fix. Update the relevant skills, templates, and host tests when behavior changes. Keep generated installs, test output, and package tarballs out of commits.

The [CI workflow](.github/workflows/ci.yml) lists the required Node and OS matrix and the pinned host executables for native checks. The [release workflow](.github/workflows/release.yml) documents the manual npm publishing job.

## Regenerate the README diagrams

The Mermaid sources live in [the rendering script](scripts/render-readme-diagrams.mjs). Install the pinned Pele renderer outside the checkout and run the script from the repository root in a POSIX shell:

```sh
burr_pele_dir=$(mktemp -d)
npm install --prefix "$burr_pele_dir" --no-save --no-package-lock --ignore-scripts pele@1.13.0
node scripts/render-readme-diagrams.mjs "$burr_pele_dir"
```

Commit the SVGs in `assets/` alongside source changes. Check the images on light and dark page backgrounds and keep their alternative text in sync with the diagrams.
