import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { GitManager } from "./git.js";
import { TaskItem, VerificationResult } from "./types.js";

export class PrManager {
  private prsDir: string;

  constructor(runsDir: string = "runs") {
    this.prsDir = path.resolve(runsDir, "prs");
    fs.mkdirSync(this.prsDir, { recursive: true });
  }

  public createOrDryRunPr(task: TaskItem, worktreePath: string, verification: VerificationResult, dryRun: boolean = false): string {
    const branchName = `nightguard/${task.id}`;
    if (!branchName.startsWith("nightguard/") || branchName === "main" || branchName === "master") {
      throw new Error(`Zero-trust guardrail violation: Refusing to push or open PR for branch '${branchName}'.`);
    }

    const title = `[NightGuard] Automated Remediation for ${task.title}`;
    const body = `### NightGuard Automated Remediation Report
- **Task ID**: ${task.id}
- **Type**: ${task.type}
- **Severity**: ${task.severity}
- **Verification Summary**:
  - Build Passed: ${verification.buildPassed}
  - Tests Passed: ${verification.testsPassed}
  - SonarQube Passed: ${verification.sonarPassed}
  - Flake Soak Rate: ${verification.flakyRate !== undefined ? `${(verification.flakyRate * 100).toFixed(0)}%` : "N/A"}
- **Verification Details**:
${verification.details.map((d) => `  - ${d}`).join("\n")}
`;

    const prBundlePath = path.join(this.prsDir, `${task.id}.md`);
    fs.writeFileSync(prBundlePath, body, "utf8");

    if (dryRun) {
      const dryRunContent = `# Draft PR: ${title}\n\nBranch: ${branchName}\n\n${body}`;
      fs.writeFileSync(prBundlePath, dryRunContent, "utf8");
      return `DRY_RUN: PR bundle written to ${prBundlePath}`;
    }

    // Safety guard: NEVER merge to main, NEVER push to main/master
    const env = GitManager.getSanitizedEnv();
    try {
      const currentBranch = execFileSync("git", ["-C", worktreePath, "branch", "--show-current"], { encoding: "utf8", env }).trim();
      if (currentBranch !== branchName || currentBranch === "main" || currentBranch === "master") {
        throw new Error(`Worktree branch mismatch: expected '${branchName}', got '${currentBranch}'.`);
      }

      execFileSync("git", ["-C", worktreePath, "push", "-u", "--force-with-lease", "origin", branchName], { stdio: "pipe", env });

      // Reuse existing PR if this branch already has one open
      try {
        const existingUrl = execFileSync("gh", ["pr", "view", branchName, "--json", "url", "-q", ".url"], {
          cwd: worktreePath,
          encoding: "utf8",
          stdio: ["pipe", "pipe", "pipe"],
          env,
        }).trim();
        if (existingUrl) {
          return `UPDATED_PR: ${existingUrl}`;
        }
      } catch {
        // No existing PR for this branch; proceed to create Draft PR
      }

      const prOutput = execFileSync(
        "gh",
        ["pr", "create", "--draft", "--title", title, "--body-file", prBundlePath, "--head", branchName],
        { cwd: worktreePath, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], env }
      );
      return prOutput.trim();
    } catch (err: any) {
      const detail = err?.stderr?.toString()?.trim() || err?.message || String(err);
      return `FALLBACK: gh pr create/push failed (${detail}), bundle saved to ${prBundlePath}`;
    }
  }
}
