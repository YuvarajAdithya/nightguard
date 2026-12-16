# NightGuard

**NightGuard** is an unattended, zero-trust autonomous engineering remediation agent built with TypeScript, Node.js, and `@future-agi/omega-sdk`. It discovers dependency CVEs and flaky tests in a target repository, isolates every fix in a dedicated `git` worktree, verifies changes against strict build/test/soak gates, and opens Draft Pull Requests without ever touching `main`.

## Architecture & Key Capabilities

* **Isolated Git Worktrees (`src/git.ts`)**: Every task executes on its own `nightguard/<task-id>` branch inside an ephemeral worktree. Guardrails strictly block execution or pushes on `main`/`master` or detached `HEAD`.
* **Policy-Driven Remediation (`policy.json`, `src/policy.ts`, `src/remediator.ts`)**:
  * Safe `patch`/`minor` CVEs are patched via `npm audit fix` (never `--force`).
  * Breaking `major` bumps are automatically escalated to `NEEDS_HUMAN`.
  * Flaky tests are diagnosed and repaired via Omega AI (`Gemini 2.5 Flash` / `Gemini 3.5 Flash Lite` with automatic fallback to `Groq`).
* **Strict Verification Gates (`src/verifier.ts`)**: Validates diff scope, builds, zero-regression tests, 20-iteration flake soak testing (`100%` pass rate required for `FLAKY_TEST` tasks), and optional SonarQube Cloud Quality Gate checks.
* **Crash-Safe Atomic Checkpointing (`src/state.ts`, `src/runner.ts`)**: Uses deterministic task IDs and atomic `state.json` rename writes. After a hard `SIGKILL`, `--resume` prunes orphaned worktrees, skips completed tasks, increments `resumeCount`, and finishes remaining work.
* **Zero-Trust Secret Isolation**: Target-repository subprocesses (`npm`, `git`, `gh`) run under a sanitized environment stripped of `GEMINI_API_KEY`, `GOOGLE_API_KEY`, `GROQ_API_KEY`, and `SONAR_TOKEN`.
* **Morning Report (`src/report.ts`)**: Outputs structured `runs/morning-report.json` and human-readable `runs/MORNING_REPORT.md` summaries with task outcomes, resume counts, and AI spend.

## Verified End-to-End Results

Tested live against [`YuvarajAdithya/nightguard-demo-target`](https://github.com/YuvarajAdithya/nightguard-demo-target):

| PR | Branch | Task | Verification Outcome |
| :--- | :--- | :--- | :--- |
| [#1](https://github.com/YuvarajAdithya/nightguard-demo-target/pull/1) | `nightguard/cve-lodash` | High CVE (`lodash`) | Build & tests passed (0 regressions) |
| [#2](https://github.com/YuvarajAdithya/nightguard-demo-target/pull/2) | `nightguard/cve-minimist` | Critical CVE (`minimist`) | Build & tests passed (0 regressions) |
| [#3](https://github.com/YuvarajAdithya/nightguard-demo-target/pull/3) | `nightguard/flaky-test-auth-test-js` | Flaky test (`authentication_timeout_flaky`) | Omega AI fix + **100% soak pass (20/20)** |

* **Live `SIGKILL` Crash-Resume Verified**: Terminated mid-task during `cve-minimist` with `kill -9`; `--resume` pruned the orphaned worktree, skipped `cve-lodash`, and finished **3/3 tasks** with `Resume Count: 1` and zero changes to `main`.

## Quickstart

```bash
npm install
npm run build
npm test
```

### Configuration (Optional `.env`)

NightGuard loads API keys from environment variables (with read-only fallback to `~/.omega/connect.json` for Gemini/Groq):

```env
GEMINI_API_KEY=your_gemini_key
GROQ_API_KEY=your_groq_key
# Optional SonarQube Cloud Quality Gate check
SONAR_TOKEN=your_sonar_token
SONAR_HOST_URL=https://sonarcloud.io
SONAR_PROJECT_KEY=your_project_key
```

### CLI Usage

```bash
# Dry-run shift (generates markdown PR bundles in runs/prs/ without pushing)
node dist/cli.js shift --target /path/to/repo --dry-run

# Live shift (pushes nightguard/* branches and opens Draft PRs via gh CLI)
node dist/cli.js shift --target /path/to/repo

# Resume an interrupted shift after a crash
node dist/cli.js shift --target /path/to/repo --resume

# Print the latest Morning Report
node dist/cli.js report
```
