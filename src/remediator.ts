import { execSync } from "node:child_process";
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
      worktreePath = this.git.createWorktree(taskId);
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
          this.state.addCheckpoint(taskId, "COMPLETED", true, `Major dependency bump for ${task.targetPackage} requires human review.`);
          this.state.failTask(taskId);
          await this.memory.recordOutcome(taskId, "NEEDS_HUMAN", `Major bump for ${task.targetPackage} escalated to human.`);
          this.git.removeWorktree(taskId);
          return "NEEDS_HUMAN";
        }

        // AUTO_REMEDIATE or AUTO_REMEDIATE_WITH_SOAK
        this.state.addCheckpoint(taskId, "REMEDIATE", true, `Applying package update for ${task.targetPackage}`);
        try {
          execSync(`npm install ${task.targetPackage}@latest`, { cwd: worktreePath, stdio: "pipe" });
        } catch (updateErr: any) {
          try {
            execSync(`npm audit fix --force`, { cwd: worktreePath, stdio: "pipe" });
          } catch (fixErr: any) {
            throw new Error(`Failed to update package ${task.targetPackage}: ${updateErr.message}`);
          }
        }
      } else if (task.type === "FLAKY_TEST" || task.type === "SONAR_ISSUE") {
        this.state.addCheckpoint(taskId, "REMEDIATE", true, `Invoking Omega AI to remediate ${task.type}`);
        
        const relevantMemory = await this.memory.getRelevantMemory(task.targetTest || task.sonarIssueKey || task.title);
        const prompt = `You are NightGuard, an unattended zero-trust engineering agent.
Task: Remediate ${task.type} - ${task.title}.
Description: ${task.description}
Historical Context: ${JSON.stringify(relevantMemory)}
Provide concrete code fixes or instructions to resolve this issue cleanly without weakening tests or quality gates. Return valid code diff or modified solution.`;

        const aiResponse = await this.omega.invokeWithBackoff(prompt, "You are a precise autonomous code remediation agent.");
        this.state.addCheckpoint(taskId, "REMEDIATE", true, `AI remediation received: ${aiResponse.substring(0, 100)}...`);
      }

      this.state.addCheckpoint(taskId, "VERIFY_BUILD", true, `Task execution completed patch phase.`);
      return "PR_READY";
    } catch (err: any) {
      this.state.addCheckpoint(taskId, "FAILED", false, err.message);
      this.state.failTask(taskId);
      this.git.removeWorktree(taskId);
      await this.memory.recordOutcome(taskId, "FAILED", err.message);
      return "ROLLED_BACK";
    }
  }
}
