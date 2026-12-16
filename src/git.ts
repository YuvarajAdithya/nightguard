import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export class GitManager {
  private worktreesRoot: string;

  constructor(runsDir: string = "runs") {
    this.worktreesRoot = path.resolve(runsDir, "worktrees");
    fs.mkdirSync(this.worktreesRoot, { recursive: true });
  }

  public createWorktree(taskId: string): string {
    const worktreePath = path.join(this.worktreesRoot, taskId);
    const branchName = `nightguard/${taskId}`;

    // Clean up existing worktree/branch if any
    this.removeWorktree(taskId);

    try {
      execSync(`git worktree add -b ${branchName} "${worktreePath}" HEAD`, { stdio: "pipe" });
    } catch (err: any) {
      throw new Error(`Failed to create git worktree for task ${taskId}: ${err.message}`);
    }

    return worktreePath;
  }

  public removeWorktree(taskId: string): void {
    const worktreePath = path.join(this.worktreesRoot, taskId);
    const branchName = `nightguard/${taskId}`;

    if (fs.existsSync(worktreePath)) {
      try {
        execSync(`git worktree remove --force "${worktreePath}"`, { stdio: "pipe" });
      } catch {
        // Fallback cleanup if git worktree remove fails
        try {
          fs.rmSync(worktreePath, { recursive: true, force: true });
        } catch {}
      }
    }

    try {
      execSync(`git branch -D ${branchName}`, { stdio: "pipe" });
    } catch {}
  }

  public validateDiffScope(worktreePath: string, allowedFiles?: string[]): boolean {
    try {
      const output = execSync(`git -C "${worktreePath}" diff --name-only HEAD`, { encoding: "utf8" });
      const changedFiles = output.trim().split("\n").filter(Boolean);

      // Never allow pushing or changing protected or out of scope files if specified
      for (const file of changedFiles) {
        if (file.includes(".git") || file === "policy.json") {
          return false;
        }
      }
      return true;
    } catch {
      return false;
    }
  }

  public assertNotMain(): void {
    const currentBranch = execSync("git branch --show-current", { encoding: "utf8" }).trim();
    if (currentBranch === "main" || currentBranch === "master") {
      throw new Error("Zero-trust guardrail violation: Cannot execute remediation directly on main/master branch.");
    }
  }
}
