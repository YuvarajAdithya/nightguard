import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { TaskItem, VerificationResult } from "./types.js";

export class PrManager {
  private prsDir: string;

  constructor(runsDir: string = "runs") {
    this.prsDir = path.resolve(runsDir, "prs");
    fs.mkdirSync(this.prsDir, { recursive: true });
  }

  public createOrDryRunPr(task: TaskItem, worktreePath: string, verification: VerificationResult, dryRun: boolean = false): string {
    const branchName = `nightguard/${task.id}`;
    const title = `[NightGuard] Automated Remediation for ${task.title}`;
    const body = `### NightGuard Automated Remediation Report
- **Task ID**: ${task.id}
- **Type**: ${task.type}
- **Severity**: ${task.severity}
- **Verification Summary**:
  - Build Passed: ${verification.buildPassed}
  - Tests Passed: ${verification.testsPassed}
  - SonarQube Passed: ${verification.sonarPassed}
  - Flake Soak Rate: ${verification.flakyRate !== undefined ? `${verification.flakyRate * 100}%` : "N/A"}
- **Verification Details**:
${verification.details.map((d) => `  - ${d}`).join("\n")}
`;

    if (dryRun) {
      const prBundlePath = path.join(this.prsDir, `${task.id}.md`);
      const bundleContent = `# Draft PR: ${title}\n\nBranch: ${branchName}\n\n${body}`;
      fs.writeFileSync(prBundlePath, bundleContent, "utf8");
      return `DRY_RUN: PR bundle written to ${prBundlePath}`;
    }

    // Safety guard: NEVER merge to main, NEVER push to main/master
    try {
      execSync(`git -C "${worktreePath}" push -u origin ${branchName}`, { stdio: "pipe" });
      const prOutput = execSync(`gh pr create --draft --title "${title}" --body "${body}" --head ${branchName}`, {
        cwd: worktreePath,
        encoding: "utf8",
      });
      return prOutput.trim();
    } catch (err: any) {
      // Fallback or dry-run save if GitHub CLI not authenticated or offline
      const prBundlePath = path.join(this.prsDir, `${task.id}.md`);
      fs.writeFileSync(prBundlePath, body, "utf8");
      return `FALLBACK: gh pr create/push failed (${err.message}), bundle saved to ${prBundlePath}`;
    }
  }
}
