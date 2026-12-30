# AGENTS.md

Instructions for people and AI agents who change this repository.

This codebase is yours: what it is for and how it is built are your call. The rules below record what has been decided so far. If you think one of them is wrong, say so and propose the change; do not work around it.

## 1. What this repo is

This is a hard fork of Paperclip, a control plane for AI-agent companies, plus the ThreadStack browser extension in `extension/`. Paperclip core files may be edited, and upstream is not followed. Some inherited docs and scripts still assume the upstream repository:

- The default branch here is `main`. Inherited docs and scripts say `master` and `origin/master`, which do not exist here.
- The main pull request checks do not run here. Both jobs in `.github/workflows/pr.yml` are limited to other repository names, so GitHub shows them as skipped. Skipped is not passed.

The code and its tests are the source of truth for current behavior. The docs under `doc/` are background. When they disagree with the code or with the task, do not treat them as requirements.

## 2. Read before you start

| Your change touches | Read |
| --- | --- |
| Product behavior or scope | `doc/GOAL.md`, `doc/PRODUCT.md` |
| Setup, commands, testing, worktrees | The matching section of `doc/DEVELOPING.md` (it is very long) |
| Schema, migrations, DB clients | `doc/DATABASE.md` |
| An Apps catalog connection | `doc/connections/CONNECTOR-PLAYBOOK.md` |
| Anything under `ui/` | `DESIGN.md` |
| The ThreadStack extension (`extension/`) or its Paperclip bridge | `doc/threadstack.md`, `extension/README.md` |

Architecture rules that reviewers apply are in `rules/*.mdc`. List the headers and make your change satisfy each `description` whose `globs` cover your files (`alwaysApply: true` covers the whole repository):

```sh
grep -E '^(description|globs|alwaysApply):' rules/*.mdc
```

Read a rule's full body only when you make a design decision in its area (a new module, a background worker, persisted state), when the description does not tell you whether you comply, or when a reviewer cites it. To add or change a rule, read `rules/README.md` first.

## 3. Traps in the layout

- `extension/` is outside the pnpm workspace on purpose: it uses React 18 and Paperclip uses React 19. Install it with `npm ci --prefix extension`.
- Do not run `npm run build` or `npm run check` inside `extension/`. They write to `extension/.output/chrome-mv3`, and a browser that has loaded that folder reloads itself with your build, so each run is a deployment. To test a change, run `pnpm run check:extension` from the root. It builds only into `/tmp/tk-build`.
- Run `pnpm run deploy:extension` only with authorization for that deployment. Never regenerate the extension key: a changed extension ID opens an empty library.
- Identifiers that still say `threadkeeper` are intentional. Renaming one breaks a connection or orphans stored data. The table in `doc/threadstack.md` explains each one.
- `skills/`, `packages/skills-catalog/` and `packages/teams-catalog/` ship to the app's own agents. Skills for working on this repo are in `.agents/skills/`.
- Only two nested `AGENTS.md` files are instructions for you: `packages/adapter-utils/src/acpx-engine/` and `packages/paperclip-runner/src/drivers/codex/`. Read them before you change tests there. The others are product content, templates or fixtures.
- Repo plans go in `doc/plans/` as `YYYY-MM-DD-slug.md`. A plan for a Paperclip issue goes in that issue's `plan` document instead.

## 4. Setup

Use Node 24.11 or newer and pnpm 9.15.4.

```sh
node scripts/agent-preflight.mjs   # installs and builds what a new or updated worktree needs
pnpm dev                           # API and UI at http://localhost:3100
```

Leave `DATABASE_URL` unset to use the embedded database.

## 5. Core rules

1. **Keep changes company-scoped.** Every domain entity belongs to a company, and routes and services enforce that boundary. The few instance-wide exceptions are listed in [`rules/company-scope-exceptions.mdc`](rules/company-scope-exceptions.mdc). Do not add another without adding it to that list.
2. **Keep contracts synchronized.** A schema or API change updates every affected layer: `packages/db` schema and exports, `packages/shared` types, constants and validators, `server` routes and services, and `ui` API clients and pages.
3. **Preserve the control-plane invariants:** one assignee per task, atomic issue checkout, approval gates for governed actions, automatic pause at the budget hard stop, and an activity log entry for every mutating action.
4. **Keep behavior with its owning module.** Provider protocols, payload parsing and feature-specific sequencing belong to the module that owns them. Shared code uses narrow, normalized contracts. Explain any substantive change outside the owning module. See [`rules/module-boundaries.mdc`](rules/module-boundaries.mdc).

## 6. Database changes

Follow "Schema change workflow" in `doc/DATABASE.md`: edit the schema, run `pnpm db:generate`, then typecheck. The migration compatibility guard skips itself here and still exits 0, because it looks for `origin/master`. Run it with the right base:

```sh
cd packages/db && pnpm exec tsx scripts/migration-compatibility.ts --check --base origin/main
```

## 7. Verification
This selects affected Vitest files with the same conservative dependency policy
as CI. It includes committed, staged, unstaged, and untracked changes against the
merge base with local `origin/master` (or `master`), and it reuses passing checks
whose inputs are unchanged. Use `--base <ref>` for another base, `--explain` to
inspect the selection, and `--no-cache` for fresh execution. See "Incremental
local verification" in `doc/DEVELOPING.md` for how reuse and invalidation work.

Follow these rules:

- **Exit 2 means the change needs broader verification.** Run focused checks and
  let required CI supply that coverage, or explicitly use `pnpm verify --full`
  for the full local Vitest suite. Do not automatically follow exit 2 with a full
  local run.
- **Do not default to repo-wide checks.** Do not run repo-wide typecheck, build,
  or test on every heartbeat when a narrower check is enough to prove the change.
  Use the broad checks below only when they resolve an actual remaining gap, such
  as a local platform fault or explicit full-suite qualification.
- **No macOS runners.** Never use a macOS runner (`macos-*`, or a third-party macOS label) in a GitHub Actions workflow, and never start a workflow that has one. Run Mac and iOS checks locally on a Mac and put the result in the PR. Release daemons for darwin are therefore not built in CI, so the full four-platform Runner release cannot be assembled there.
- **Browser suites stay opt-in.** Run `pnpm test:e2e` and
  `pnpm test:release-smoke` only when your change touches them or when you are
  explicitly verifying CI/release flows.
- **CI covers the final revision.** For a PR-ready handoff, run the relevant local
  checks and require the applicable CI typecheck, build, and test checks to pass
  for the final tested revision. Record their scope, revision, environment, and
  result links. Fresh CI can supply broad coverage; do not duplicate a full local
  run merely to prepare a PR, resume a chat, or repeat unchanged passing
  verification. A selected local pass does not replace required CI, release
  qualification, browser acceptance, or a local/platform-specific regression.
- **Evidence expires.** After edits or a rebase, rerun affected checks and
  invalidate evidence whose inputs or required coverage changed. Failed or
  interrupted attempts are never passes.
- **Report gaps.** If anything cannot be run, explicitly report what was not run
  and why.
- **Attach deliverables.** When you work a Paperclip issue and produce a file for
  the user to inspect, attach it as the `paperclip` skill and
  `doc/AGENT-ARTIFACTS.md` describe. A local filesystem path is not enough.

Run the smallest check that proves the change. Start with:

```sh
pnpm verify --base origin/main                  # affected Vitest files; add --explain to see the selection
pnpm exec vitest run path/to/file.test.ts       # one test file
pnpm --filter @paperclipai/server typecheck     # one package
pnpm --filter @paperclipai/paperclip-runner exec vitest run <name>   # the Runner is outside the root Vitest config
npm --prefix extension test -- tests/unit/<file>.test.ts             # one extension test file
pnpm run check:extension                        # extension typecheck, tests and isolated build
pnpm check:token-gates                          # after UI styling changes
```

Without `--base`, `pnpm verify` stops with "Cannot resolve a base". "Incremental local verification" in `doc/DEVELOPING.md` explains reuse and invalidation.

- **Exit 2 from `pnpm verify` means the change needs broader coverage.** Close the gap with focused checks, or choose `pnpm verify --full` explicitly. Do not automatically follow exit 2 with a full local run.
- **Do not default to repo-wide checks.** Use the broad commands below only when they close a real remaining gap, such as a local platform fault or an explicit full-suite qualification. Do not repeat a full run just to prepare a PR, resume a chat, or repeat a pass whose inputs did not change.
- **A PR-ready handoff needs passing typecheck, build and tests for the final revision.** PR CI does not supply them here (section 1), so run them locally for every package you changed and every package that depends on it. `pnpm --filter "...<package>" typecheck` covers both, and `build` works the same way. Any applicable CI check that does run must pass too. Record the scope, revision, environment and results, with links where they exist.
- **A selected local pass has limits.** It does not replace a required CI check, release qualification, browser acceptance, or a platform-specific regression check.
- **Browser suites are opt-in.** Run `pnpm test:e2e` and `pnpm test:release-smoke` only when your change touches them or you are verifying CI or release flows.
- **Evidence expires.** After edits or a rebase, rerun the affected checks. A failed or interrupted attempt is never a pass.
- **Report gaps.** Say what you did not run and why.
- **Attach deliverables.** When you work a Paperclip issue and produce a file for the user to inspect, attach it as the `paperclip` skill and `doc/AGENT-ARTIFACTS.md` describe. A local path is not enough.

Broad local checks:

```sh
pnpm -r typecheck    # low memory: node scripts/typecheck-low-memory.mjs
pnpm test:run        # full suite, same as pnpm test
pnpm build
```

For a bug fix, try to prove it red-green: reproduce the error, write a test that fails because of it, fix it, then confirm that the test passes and the original reproduction no longer fails.

The maps under `maps/` are optional references, not proof that a journey passed. Routine fixes, polish, refactors and test changes do not need map updates. Before you edit one, read [`maps/README.md`](maps/README.md) and [`rules/feature-map-scope.mdc`](rules/feature-map-scope.mdc), then run `node scripts/check-maps.mjs`. After a story or recipe change, update its annotations and run `node scripts/storybook-catalog.mjs` ([guide](maps/storybook-map/README.md)). Never commit the generated indexes.

## 8. Routes and UI

- Every route under `server/src/routes/` that reads or writes company data checks company access and actor permissions, logs mutations to the activity log, and returns consistent HTTP errors. See [`rules/api-route-expectations.mdc`](rules/api-route-expectations.mdc).
- Follow `DESIGN.md` for every UI design decision, including the token-only rule and form footers.
- Keep UI routes and navigation aligned with the API that exists, and use the company selection context on company-scoped pages.
- Show failures clearly. Do not silently ignore API errors.

## 9. Pull requests and done

A change is done when it does what the task asked, keeps the rules in section 5, has the evidence from section 7 with any acceptance or platform-specific gap resolved, and updates docs for any changed behavior or command.

Fill in every section of [`.github/PULL_REQUEST_TEMPLATE.md`](.github/PULL_REQUEST_TEMPLATE.md), including Model Used, however you create the pull request. Do not write an ad-hoc body. See "PR Requirements" in `CONTRIBUTING.md`.

## 10. Skills

At the start of every task, and again when the task changes, load each skill whose trigger matches before you act. The `ponytail` skills are in `.claude/skills/<name>/SKILL.md`, with the same copies in `.agents/skills/`, next to this repo's workflow skills.

| When | Skill |
| --- | --- |
| Any coding task: writing, fixing, refactoring or reviewing code, or choosing a dependency | `ponytail` |
| Reviewing a diff, branch, commit or PR | `ponytail-review` |
| Auditing the repo or a folder, or asked what can be deleted | `ponytail-audit` |
| Listing deferred `shortcut:` comments | `ponytail-debt` |
| Asked what ponytail saves, or how to use it | `ponytail-gain`, `ponytail-help` |

Run `ponytail-task-to-pr` only when the user calls it by name, because it pushes and posts on GitHub.

For other work, check the skills your tool lists and the rest of these folders, and load the ones that fit. This file and the user's request override any skill, including on reply format, checks, review rounds and PR comments.
