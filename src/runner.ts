import { PolicyManager } from "./policy.js";
import { StateManager } from "./state.js";
import { GitManager } from "./git.js";
import { Scanners } from "./scanners.js";
import { OmegaClientManager } from "./ai/omega-client.js";
import { MemoryManager } from "./memory.js";
import { Remediator } from "./remediator.js";
import { Verifier } from "./verifier.js";
import { PrManager } from "./pr.js";
import { ReportManager } from "./report.js";
import { TaskItem } from "./types.js";
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";

export class ShiftRunner {
  private policy: PolicyManager;
  private state: StateManager;
  private git: GitManager;
  private scanners: Scanners;
  private omega: OmegaClientManager;
  private memory: MemoryManager;
  private remediator: Remediator;
  private verifier: Verifier;
  private prManager: PrManager;
  private reportManager: ReportManager;
  private runsDir: string;

  constructor(policyPath: string = "policy.json", runsDir: string = "runs") {
    this.runsDir = runsDir;
    this.policy = new PolicyManager(policyPath);
    this.state = new StateManager(`run-${Date.now()}`, runsDir);
    this.git = new GitManager(runsDir);
    this.scanners = new Scanners();
    this.omega = new OmegaClientManager(this.policy.getConfig().rateLimit);
    this.memory = new MemoryManager(runsDir);
    this.remediator = new Remediator(this.policy, this.state, this.git, this.omega, this.memory);
    this.verifier = new Verifier(this.policy, this.scanners, this.git);
    this.prManager = new PrManager(runsDir);
    this.reportManager = new ReportManager(runsDir);
  }

  public async runShift(targetRepoPath: string, options: { once?: boolean; dryRun?: boolean } = {}): Promise<void> {
    const absTarget = path.resolve(targetRepoPath);
    this.state.logEvent("INFO", `Starting overnight shift on target repo: ${absTarget}`);

    // 1. Discover tasks: npm audit against target repo
    let tasks: TaskItem[] = [];
    try {
      const auditTasks = this.scanners.runAndParseNpmAudit(absTarget);
      for (const t of auditTasks) {
        // Deterministic task IDs: cve-<pkgName>
        const pkgName = t.targetPackage || "dep";
        t.id = `cve-${pkgName}`;
        tasks.push(t);
      }
    } catch (err: any) {
      this.state.logEvent("WARN", `npm audit discovery encountered issue: ${err.message}`);
    }

    // 2. Discover flaky tests if test suite exists and locate actual test file under test/ (e.g. test/server.test.js) instead of hardcoding package.json
    try {
      const flakyResults = this.scanners.runFlakyTestDetector(absTarget, "npm test", 5);
      
      // Locate test files under test/
      let actualTestFile = "test/server.test.js";
      try {
        const testFiles = execSync(`find test -type f -name "*.test.js" -o -name "*.spec.js" -o -name "*.test.ts"`, { cwd: absTarget, encoding: "utf8" }).trim().split("\n").filter(Boolean);
        if (testFiles.length > 0 && testFiles[0]) {
          actualTestFile = testFiles[0];
        }
      } catch {}

      for (const res of flakyResults) {
        if (res.passRate < 1.0 && res.testName !== "suite-overall") {
          const sanitizedFile = actualTestFile.replace(/[\/\.]/g, "-");
          tasks.push({
            id: `flaky-${sanitizedFile}`,
            type: "FLAKY_TEST",
            title: `Flaky Test Detected (${res.testName})`,
            description: `Test suite passed with pass rate ${res.passRate * 100}% over iterations. Failing test: ${res.testName}`,
            severity: "MEDIUM",
            targetTest: actualTestFile,
          });
        }
      }
      if (tasks.length === 0 && flakyResults.some(r => r.passRate < 1.0)) {
        const sanitizedFile = actualTestFile.replace(/[\/\.]/g, "-");
        tasks.push({
          id: `flaky-${sanitizedFile}`,
          type: "FLAKY_TEST",
          title: `Flaky Test Detected`,
          description: `Test suite exhibited flaky behaviour.`,
          severity: "MEDIUM",
          targetTest: actualTestFile,
        });
      }
    } catch {}

    // Remove the hardcoded sample lodash task fallback from src/runner.ts; if no tasks are discovered, log cleanly and exit.
    if (tasks.length === 0) {
      this.state.logEvent("INFO", "No CVE vulnerabilities or flaky tests discovered. Shift complete.");
    }

    await this.processTasks(tasks, absTarget, options);
  }

  public async resumeShift(targetRepoPath: string, options: { once?: boolean; dryRun?: boolean } = {}): Promise<void> {
    const absTarget = path.resolve(targetRepoPath);
    this.state.reloadState();
    this.state.incrementResumeCount();
    this.state.logEvent("INFO", `Resuming overnight shift from saved state checkpoint on target repo: ${absTarget}`);

    // Prune orphaned worktrees from SIGKILL crash
    try {
      const worktreesRoot = path.resolve(this.runsDir, "worktrees");
      if (fs.existsSync(worktreesRoot)) {
        const entries = fs.readdirSync(worktreesRoot);
        for (const entry of entries) {
          this.git.removeWorktree(absTarget, entry);
        }
      }
    } catch {}

    // Rediscover tasks or pick up pending ones
    let tasks: TaskItem[] = [];
    try {
      const auditTasks = this.scanners.runAndParseNpmAudit(absTarget);
      for (const t of auditTasks) {
        const pkgName = t.targetPackage || "dep";
        t.id = `cve-${pkgName}`;
        tasks.push(t);
      }
    } catch {}

    try {
      const flakyResults = this.scanners.runFlakyTestDetector(absTarget, "npm test", 5);
      let actualTestFile = "test/server.test.js";
      try {
        const testFiles = execSync(`find test -type f -name "*.test.js" -o -name "*.spec.js" -o -name "*.test.ts"`, { cwd: absTarget, encoding: "utf8" }).trim().split("\n").filter(Boolean);
        if (testFiles.length > 0 && testFiles[0]) {
          actualTestFile = testFiles[0];
        }
      } catch {}

      for (const res of flakyResults) {
        if (res.passRate < 1.0 && res.testName !== "suite-overall") {
          const sanitizedFile = actualTestFile.replace(/[\/\.]/g, "-");
          tasks.push({
            id: `flaky-${sanitizedFile}`,
            type: "FLAKY_TEST",
            title: `Flaky Test Detected (${res.testName})`,
            description: `Test suite passed with pass rate ${res.passRate * 100}% over iterations.`,
            severity: "MEDIUM",
            targetTest: actualTestFile,
          });
        }
      }
    } catch {}

    await this.processTasks(tasks, absTarget, options);
  }

  private async processTasks(tasks: TaskItem[], targetRepoPath: string, options: { once?: boolean; dryRun?: boolean } = {}): Promise<void> {
    const stateData = this.state.getState();

    for (const task of tasks) {
      if (stateData.completedTasks.includes(task.id) || stateData.failedTasks.includes(task.id) || (stateData.escalatedTasks && stateData.escalatedTasks.includes(task.id))) {
        this.state.logEvent("INFO", `Skipping already completed/failed/escalated task ${task.id}`);
        continue;
      }

      this.state.logEvent("INFO", `Executing task ${task.id}: ${task.title}`, task.id);
      const outcome = await this.remediator.executeTask(task, targetRepoPath);

      if (outcome === "PR_READY") {
        const worktreePath = path.resolve(this.runsDir, "worktrees", task.id);
        const verification = await this.verifier.verifyWorktree(worktreePath, task, targetRepoPath);

        if (verification.buildPassed && verification.testsPassed && verification.sonarPassed) {
          const prResult = this.prManager.createOrDryRunPr(task, worktreePath, verification, options.dryRun);
          this.state.logEvent("SUCCESS", `Task ${task.id} verified and PR created/bundled: ${prResult}`, task.id);
          this.state.completeTask(task.id);
          this.git.removeWorktree(targetRepoPath, task.id);
        } else {
          this.state.logEvent("ERROR", `Task ${task.id} failed verification: ${JSON.stringify(verification.details)}`, task.id);
          this.state.failTask(task.id);
          this.git.removeWorktree(targetRepoPath, task.id);
        }
      } else if (outcome === "NEEDS_HUMAN") {
        this.state.logEvent("WARN", `Task ${task.id} escalated to human review.`, task.id);
      }

      if (options.once) {
        break;
      }
    }

    this.reportManager.generateReport(this.state.getState());
    this.state.setStatus("COMPLETED");
    this.reportManager.generateReport(this.state.getState());
    this.state.logEvent("SUCCESS", "Overnight shift completed successfully.");
  }

  public getReport(): any {
    return this.reportManager.generateReport(this.state.getState());
  }
}
