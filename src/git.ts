import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export class GitManager {
  private worktreesRoot: string;

  constructor(runsDir: string = "runs") {
    this.worktreesRoot = path.resolve(runsDir, "worktrees");
    fs.mkdirSync(this.worktreesRoot, { recursive: true });
  }

  // 2. Add a sanitized childEnv helper (stripping GEMINI_API_KEY, GOOGLE_API_KEY, GROQ_API_KEY, SONAR_TOKEN) for all target-repo execSync calls.
  public static getSanitizedEnv(): NodeJS.ProcessEnv {
    const env = { ...process.env };
    delete env.GEMINI_API_KEY;
    delete env.GOOGLE_API_KEY;
    delete env.GROQ_API_KEY;
    delete env.SONAR_TOKEN;
    return env;
  }
  public createWorktree(targetRepoPath: string, taskId: string): string {
    const worktreePath = path.join(this.worktreesRoot, taskId);
    const branchName = `nightguard/${taskId}`;

    // Clean up existing worktree/branch if any
    this.removeWorktree(targetRepoPath, taskId);

    try {
      // Ensure target repo path is absolute
      const absTarget = path.resolve(targetRepoPath);
      execSync(`git -C "${absTarget}" worktree add -b ${branchName} "${worktreePath}" HEAD`, { stdio: "pipe", env: GitManager.getSanitizedEnv() });
    } catch (err: any) {
      throw new Error(`Failed to create git worktree for task ${taskId} on target repo ${targetRepoPath}: ${err.message}`);
    }

    return worktreePath;
  }

  public removeWorktree(targetRepoPath: string, taskId: string): void {
    const worktreePath = path.join(this.worktreesRoot, taskId);
    const branchName = `nightguard/${taskId}`;
    const absTarget = path.resolve(targetRepoPath);

    if (fs.existsSync(worktreePath)) {
      try {
        execSync(`git -C "${absTarget}" worktree remove --force "${worktreePath}"`, { stdio: "pipe", env: GitManager.getSanitizedEnv() });
      } catch {
        // Fallback cleanup if git worktree remove fails
        try {
          fs.rmSync(worktreePath, { recursive: true, force: true });
        } catch {}
      }
    }

    try {
      execSync(`git -C "${absTarget}" branch -D ${branchName}`, { stdio: "pipe", env: GitManager.getSanitizedEnv() });
    } catch {}
  }

  public validateDiffScope(worktreePath: string, allowedFiles?: string[]): boolean {
    try {
      const output = execSync(`git -C "${worktreePath}" diff --name-only HEAD`, { encoding: "utf8", env: GitManager.getSanitizedEnv() });
      const changedFiles = output.trim().split("\n").filter(Boolean);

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

  public assertNotMain(worktreePath: string): void {
    try {
      const currentBranch = execSync(`git -C "${worktreePath}" branch --show-current`, { encoding: "utf8", env: GitManager.getSanitizedEnv() }).trim();
      if (currentBranch === "main" || currentBranch === "master" || !currentBranch) {
        throw new Error(`Zero-trust guardrail violation: Worktree branch is '${currentBranch}', cannot execute on main/master or detached HEAD.`);
      }
    } catch (err: any) {
      throw new Error(`Zero-trust guardrail violation: Failed to verify worktree branch: ${err.message}`);
    }
  }

  public commitChanges(worktreePath: string, message: string): boolean {
    this.assertNotMain(worktreePath);
    try {
      // Check if there are any modified or untracked files
      const status = execSync(`git -C "${worktreePath}" status --porcelain`, { encoding: "utf8", env: GitManager.getSanitizedEnv() }).trim();
      if (!status) {
        return false; // No diff/changes to commit
      }

      execSync(`git -C "${worktreePath}" add -A`, { stdio: "pipe", env: GitManager.getSanitizedEnv() });
      execSync(`git -C "${worktreePath}" commit -m "${message.replace(/"/g, '\\"')}"`, { stdio: "pipe", env: GitManager.getSanitizedEnv() });
      return true;
    } catch (err: any) {
      throw new Error(`Failed to commit changes in worktree ${worktreePath}: ${err.message}`);
    }
  }
}
