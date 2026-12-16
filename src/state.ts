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
      checkpoints: {},
      usdSpent: 0,
    };
  }

  public getState(): RunState {
    return { ...this.state };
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
    fs.appendFileSync(this.logPath, JSON.stringify(event) + "\n", "utf8");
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

  public updateUsdSpent(amount: number): void {
    this.state.usdSpent += amount;
    this.saveState();
  }
}
