import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { PolicyManager } from "./policy.js";
import { Scanners } from "./scanners.js";
import { GitManager } from "./git.js";
import { VerificationResult, TaskItem } from "./types.js";

export class Verifier {
  private policy: PolicyManager;
  private scanners: Scanners;
  private git: GitManager;

  constructor(policy: PolicyManager, scanners: Scanners, git: GitManager) {
    this.policy = policy;
    this.scanners = scanners;
    this.git = git;
  }

  public async verifyWorktree(worktreePath: string, task: TaskItem, targetRepoPath: string): Promise<VerificationResult> {
    const details: string[] = [];
    const config = this.policy.getConfig();

    // 0. Ensure target dependencies are available in worktree (npm install if node_modules missing)
    if (!fs.existsSync(path.join(worktreePath, "node_modules"))) {
      try {
        execSync("npm install", { cwd: worktreePath, stdio: "pipe" });
        details.push("Installed dependencies in worktree.");
      } catch (err: any) {
        details.push(`Warning: npm install in worktree failed: ${err.message}`);
      }
    }

    // 1. Validate diff scope
    if (config.guardrails.rejectOutOfScopeDiffs) {
      const inScope = this.git.validateDiffScope(worktreePath);
      if (!inScope) {
        return {
          buildPassed: false,
          testsPassed: false,
          sonarPassed: false,
          details: ["Diff validation failed: out of scope changes or protected files modified."],
        };
      }
      details.push("Diff scope validation passed.");
    }

    // 2. Run build check only if target repo's package.json defines a build script
    let buildPassed = true;
    if (config.verification.requireBuildPass) {
      let hasBuildScript = false;
      try {
        const pkgPath = path.join(worktreePath, "package.json");
        if (fs.existsSync(pkgPath)) {
          const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
          if (pkg.scripts && pkg.scripts.build) {
            hasBuildScript = true;
          }
        }
      } catch {}

      if (hasBuildScript) {
        try {
          execSync("npm run build", { cwd: worktreePath, stdio: "pipe" });
          details.push("Build check passed.");
        } catch (err: any) {
          buildPassed = false;
          details.push(`Build failed: ${err.message}`);
        }
      } else {
        details.push("Build check skipped: no 'build' script defined in package.json.");
      }
    }

    // 3. Run test check
    let testsPassed = true;
    try {
      execSync("npm test", { cwd: worktreePath, stdio: "pipe" });
      details.push("Test suite passed.");
    } catch (err: any) {
      testsPassed = false;
      details.push(`Test suite failed: ${err.message}`);
    }

    // 4. Run flaky test soak verification if task is FLAKY_TEST or soak required
    let flakyRate: number | undefined;
    if (task.type === "FLAKY_TEST" || config.verification.flakeSoakIterations > 0) {
      const soakIterations = config.verification.flakeSoakIterations || 5;
      const soakResults = this.scanners.runFlakyTestDetector(worktreePath, "npm test", soakIterations);
      const overall = soakResults.find((r) => r.testName === "suite-overall");
      flakyRate = overall ? overall.passRate : 1.0;
      details.push(`Flake soak test pass rate: ${flakyRate * 100}% over ${soakIterations} iterations.`);
      if (flakyRate < 1.0) {
        testsPassed = false;
      }
    }

    // 5. SonarQube quality gate check
    let sonarPassed = true;
    if (config.verification.requireSonarQualityGatePass) {
      const sonarResult = await this.scanners.checkSonarQualityGate(task.id);
      sonarPassed = sonarResult.passed;
      details.push(`SonarQube Quality Gate status: ${sonarResult.status}`);
    }

    return {
      buildPassed,
      testsPassed,
      sonarPassed,
      flakyRate,
      details,
    };
  }
}
