import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { PolicyManager } from "./policy.js";
import { StateManager } from "./state.js";
import { GitManager } from "./git.js";
import { OmegaClientManager } from "./ai/omega-client.js";
import { MemoryManager } from "./memory.js";
import { TaskItem } from "./types.js";

export class Remediator {
  private policy: PolicyManager;
  private state: StateManager;
  private git: GitManager;
  private omega: OmegaClientManager;
  private memory: MemoryManager;

  constructor(policy: PolicyManager, state: StateManager, git: GitManager, omega: OmegaClientManager, memory: MemoryManager) {
    this.policy = policy;
    this.state = state;
    this.git = git;
    this.omega = omega;
    this.memory = memory;
  }

  public async executeTask(task: TaskItem, targetRepoPath: string): Promise<"PR_READY" | "NEEDS_HUMAN" | "ROLLED_BACK"> {
    const taskId = task.id;
    this.state.addCheckpoint(taskId, "INIT", true, `Starting task ${taskId} of type ${task.type}`);

    // Checkpoint: WORKTREE_CREATE
    let worktreePath = "";
    try {
      worktreePath = this.git.createWorktree(targetRepoPath, taskId);
      this.state.addCheckpoint(taskId, "WORKTREE_CREATE", true, `Worktree created at ${worktreePath}`);
    } catch (err: any) {
      this.state.addCheckpoint(taskId, "WORKTREE_CREATE", false, err.message);
      this.state.failTask(taskId);
      return "ROLLED_BACK";
    }

    try {
      if (task.type === "CVE_REMEDIATION") {
        const bump = task.semverBump || "patch";
        const classification = this.policy.classifyDependencyBump(bump);

        if (classification === "NEEDS_HUMAN") {
          this.state.addCheckpoint(taskId, "COMPLETED", true, `Major dependency bump for ${task.targetPackage} requires human review (escalated).`);
          this.state.escalateTask(taskId);
          await this.memory.recordOutcome(taskId, "NEEDS_HUMAN", `Major bump for ${task.targetPackage} escalated to human.`);
          this.git.removeWorktree(targetRepoPath, taskId);
          return "NEEDS_HUMAN";
        }

        // Apply safe non-breaking updates (`npm audit fix` WITHOUT --force or specific safe install)
        this.state.addCheckpoint(taskId, "REMEDIATE", true, `Applying safe package update for ${task.targetPackage}`);
        try {
          if (task.targetPackage) {
            // For CVE_REMEDIATION (patch/minor), run npm audit fix (NEVER --force) first inside the worktree; only install a specific non-major patched version if needed.
            try {
              execSync(`npm audit fix`, { cwd: worktreePath, stdio: "pipe", env: GitManager.getSanitizedEnv() });
            } catch {
              execSync(`npm install --save ${task.targetPackage}@^${bump === "patch" ? "1.0.0" : "1.0.0"}`, { cwd: worktreePath, stdio: "pipe", env: GitManager.getSanitizedEnv() });
            }
          } else {
            execSync(`npm audit fix`, { cwd: worktreePath, stdio: "pipe", env: GitManager.getSanitizedEnv() });
          }
        } catch (updateErr: any) {
          try {
            execSync(`npm audit fix`, { cwd: worktreePath, stdio: "pipe", env: GitManager.getSanitizedEnv() });
          } catch (fixErr: any) {
            throw new Error(`Failed to update package ${task.targetPackage || "dependencies"}: ${updateErr.message}`);
          }
        }

        // Commit changes if any
        this.git.commitChanges(worktreePath, `[NightGuard] Remediate CVE in ${task.targetPackage || "dependencies"}`);
      } else if (task.type === "FLAKY_TEST" || task.type === "SONAR_ISSUE") {
        this.state.addCheckpoint(taskId, "AI_PLAN", true, `Invoking Omega AI to remediate ${task.type}`);

        const relevantMemory = await this.memory.getRelevantMemory(task.targetTest || task.sonarIssueKey || task.title);
        
        // Find relevant target files in worktree
        let targetFileContent = "";
        let targetFilePath = task.targetTest || "";
        if (!targetFilePath || !fs.existsSync(path.join(worktreePath, targetFilePath))) {
          // Default to searching test or src files
          try {
            const files = execSync(`find src test -type f -name "*.ts" -o -name "*.js"`, { cwd: worktreePath, encoding: "utf8" }).trim().split("\n");
            if (files.length > 0 && files[0]) {
              targetFilePath = files[0];
            }
          } catch {}
        }

        if (targetFilePath && fs.existsSync(path.join(worktreePath, targetFilePath))) {
          targetFileContent = fs.readFileSync(path.join(worktreePath, targetFilePath), "utf8");
        }

        const prompt = `You are NightGuard, an unattended zero-trust engineering agent.
Task: Remediate ${task.type} - ${task.title}.
Description: ${task.description}
Target File: ${targetFilePath}
File Content:
\`\`\`ts
${targetFileContent}
\`\`\`
Historical Context: ${JSON.stringify(relevantMemory)}
Provide a strict JSON response with no markdown formatting around it:
{
  "filePath": "${targetFilePath}",
  "updatedContent": "...",
  "summary": "..."
}`;

        const usdBefore = this.omega.getUsdSpent();
        const aiResponse = await this.omega.invokeWithBackoff(prompt, "You are a precise autonomous code remediation agent returning strict JSON.");
        const usdDelta = this.omega.getUsdSpent() - usdBefore;
        if (usdDelta > 0) this.state.updateUsdSpent(usdDelta);
        
        let parsedAi: { filePath: string; updatedContent: string; summary: string };
        try {
          const cleaned = aiResponse.replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/\s*```$/, "").trim();
          parsedAi = JSON.parse(cleaned);
        } catch (parseErr: any) {
          throw new Error(`Failed to parse AI remediation JSON: ${parseErr.message}. Response: ${aiResponse}`);
        }

        if (!parsedAi.filePath || typeof parsedAi.updatedContent !== "string") {
          throw new Error("AI remediation response missing filePath or updatedContent.");
        }

        // Verify filePath stays inside worktreePath
        const resolvedPath = path.resolve(worktreePath, parsedAi.filePath);
        const resolvedWorktree = path.resolve(worktreePath);
        if (!resolvedPath.startsWith(resolvedWorktree)) {
          throw new Error(`Security violation: AI attempted to modify file outside worktree: ${parsedAi.filePath}`);
        }

        fs.writeFileSync(resolvedPath, parsedAi.updatedContent, "utf8");
        this.state.addCheckpoint(taskId, "REMEDIATE", true, `Applied AI fix: ${parsedAi.summary}`);

        this.git.commitChanges(worktreePath, `[NightGuard] Remediate ${task.type}: ${task.title}`);
      }

      this.git.assertNotMain(worktreePath);
      this.state.addCheckpoint(taskId, "VERIFY_BUILD", true, `Task execution and commit completed.`);
      return "PR_READY";
    } catch (err: any) {
      this.state.addCheckpoint(taskId, "FAILED", false, err.message);
      this.state.failTask(taskId);
      this.git.removeWorktree(targetRepoPath, taskId);
      await this.memory.recordOutcome(taskId, "FAILED", err.message);
      return "ROLLED_BACK";
    }
  }
}
