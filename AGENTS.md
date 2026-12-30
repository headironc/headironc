# Repository Guidelines (`headironc/headironc`)

Delta-only repository contract for Archer Leung's GitHub profile repository. Write all code, identifiers, comments, commits, and documentation in English.

## 1. Architecture and Scope

This repository hosts the profile `README.md`, generated light and dark SVG cards under `assets/`, a zero-dependency Node.js GraphQL renderer, a deterministic verifier, and GitHub Actions workflows. Treat `assets/*.svg` as generated artifacts and never edit them manually.

## 2. Adopted Policies and Project Overrides

- Adopts shared writing, Git/GitHub, and identifier conventions (use whole-word identifiers; avoid `admin`, `auth`, and `db` abbreviations).
- Keep scripts and workflow files at `<= 500` lines and functions at `<= 150` lines.
- Keep zero runtime `npm` dependencies; use only Node.js built-ins and pinned GitHub Actions commit SHAs.
- Never print, log, or commit access tokens.

## 3. File Routing

- [README.md](./README.md) — Public GitHub profile content and `<picture>` card embeds.
- [scripts/render-stats.mjs](./scripts/render-stats.mjs) — GitHub GraphQL fetcher and light/dark SVG renderer (replaces external Vercel stats hosting).
- [scripts/verify-profile.mjs](./scripts/verify-profile.mjs) — Offline syntax, renderer unit, SVG XML, link, and whitespace verifier.
- [assets/](./assets/) — Generated static SVG cards (`stats-light.svg`, `stats-dark.svg`, `top-langs-light.svg`, `top-langs-dark.svg`).
- [.github/workflows/ci.yml](./.github/workflows/ci.yml) — Push and ready-PR verification gate.
- [.github/workflows/update-stats.yml](./.github/workflows/update-stats.yml) — Scheduled daily refresh committing card changes as `github-actions[bot]`.

## 4. Verification and Delivery

- Run `node scripts/verify-profile.mjs` and `git diff --check` before every commit and push.
- Refresh cards locally with `node scripts/render-stats.mjs` (reads the active `gh` token in memory).
- Automated refreshes in GitHub Actions require repository secret `STATS_TOKEN` to include private contributions; when unset, `update-stats.yml` preserves existing cards and exits cleanly with a notice.
- Branch `main` blocks force-pushes and deletions while allowing fast-forward automated refreshes.
