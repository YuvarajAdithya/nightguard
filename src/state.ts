import fs from "node:fs";
import path from "node:path";
import { RunState, StepCheckpoint, StepName, ShiftLogEvent } from "./types.js";

export class StateManager {
  private statePath: string;
  private logPath: string;
  private state: RunState;

  constructor(runId: string = `run-${Date.now()}`, runsDir: string = "runs") {
    fs.mkdirSync(runsDir, { recursive: true });
    this.statePath = path.join(runsDir, "state.json");
    this.logPath = path.join(runsDir, "night-shift.log");

    if (fs.existsSync(this.statePath)) {
      try {
        const raw = fs.readFileSync(this.statePath, "utf8");
        this.state = JSON.parse(raw);
        // Ensure escalatedTasks array exists for backward compatibility
        if (!this.state.escalatedTasks) {
          this.state.escalatedTasks = [];
        }
        if (!this.state.resumeCount) {
          this.state.resumeCount = 0;
        }
      } catch {
        this.state = this.createNewState(runId);
      }
    } else {
      this.state = this.createNewState(runId);
      this.saveState();
    }
  }

  private createNewState(runId: string): RunState {
    return {
      runId,
      startTime: new Date().toISOString(),
      status: "RUNNING",
      completedTasks: [],
      failedTasks: [],
      escalatedTasks: [],
      checkpoints: {},
      usdSpent: 0,
      resumeCount: 0,
    };
  }

  public setStatus(status: "RUNNING" | "COMPLETED" | "FAILED"): void {
    this.state.status = status;
    this.saveState();
  }

  public getState(): RunState {
    return JSON.parse(JSON.stringify(this.state));
  }

  public reloadState(): RunState {
    if (fs.existsSync(this.statePath)) {
      try {
        const raw = fs.readFileSync(this.statePath, "utf8");
        this.state = JSON.parse(raw);
        if (!this.state.escalatedTasks) {
          this.state.escalatedTasks = [];
        }
        if (!this.state.resumeCount) {
          this.state.resumeCount = 0;
        }
      } catch {}
    }
    return this.getState();
  }

  public incrementResumeCount(): void {
    if (this.state.resumeCount === undefined) {
      this.state.resumeCount = 0;
    }
    this.state.resumeCount++;
    this.saveState();
  }

  public saveState(): void {
    const tmpPath = `${this.statePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(this.state, null, 2), "utf8");
    fs.renameSync(tmpPath, this.statePath);
  }

  public logEvent(level: ShiftLogEvent["level"], message: string, taskId?: string, meta?: Record<string, unknown>): void {
    const event: ShiftLogEvent = {
      timestamp: new Date().toISOString(),
      runId: this.state.runId,
      taskId,
      level,
      message,
      meta,
    };
    try {
      fs.appendFileSync(this.logPath, JSON.stringify(event) + "\n", "utf8");
    } catch {}
  }

  public addCheckpoint(taskId: string, step: StepName, success: boolean, message?: string): void {
    if (!this.state.checkpoints[taskId]) {
      this.state.checkpoints[taskId] = [];
    }
    const checkpoint: StepCheckpoint = {
      step,
      timestamp: new Date().toISOString(),
      success,
      message,
    };
    this.state.checkpoints[taskId].push(checkpoint);
    this.logEvent(success ? "INFO" : "ERROR", `Task ${taskId} step ${step}: ${success ? "SUCCESS" : "FAILED"} ${message || ""}`, taskId);
    this.saveState();
  }

  public completeTask(taskId: string): void {
    if (!this.state.completedTasks.includes(taskId)) {
      this.state.completedTasks.push(taskId);
    }
    this.saveState();
  }

  public failTask(taskId: string): void {
    if (!this.state.failedTasks.includes(taskId)) {
      this.state.failedTasks.push(taskId);
    }
    this.saveState();
  }

  public escalateTask(taskId: string): void {
    if (!this.state.escalatedTasks) {
      this.state.escalatedTasks = [];
    }
    if (!this.state.escalatedTasks.includes(taskId)) {
      this.state.escalatedTasks.push(taskId);
    }
    this.saveState();
  }

  public updateUsdSpent(amount: number): void {
    this.state.usdSpent += amount;
    this.saveState();
  }
}
