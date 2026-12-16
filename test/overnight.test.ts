import test from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { StateManager } from "../src/state.js";
import { ReportManager } from "../src/report.js";
import { Verifier } from "../src/verifier.js";
import { PolicyManager } from "../src/policy.js";
import { Scanners } from "../src/scanners.js";
import { GitManager } from "../src/git.js";

test("Simulated crash mid-shift and resume recovery from state.json", () => {
  const testRunsDir = "runs-test-resume-" + Date.now();
  const stateMgr = new StateManager("run-crash-test", testRunsDir);

  stateMgr.addCheckpoint("task-1", "INIT", true, "Started");
  stateMgr.completeTask("task-1");
  stateMgr.addCheckpoint("task-2", "INIT", true, "Started");

  // Simulate crash and reload state manager
  const stateMgrResumed = new StateManager("run-crash-test", testRunsDir);
  const state = stateMgrResumed.getState();

  assert.strictEqual(state.runId, "run-crash-test");
  assert.deepStrictEqual(state.completedTasks, ["task-1"]);
  assert.ok(state.checkpoints["task-1"]);
  assert.ok(state.checkpoints["task-2"]);

  try {
    fs.rmSync(testRunsDir, { recursive: true, force: true });
  } catch {}
});

test("Morning Report markdown and JSON generation works", () => {
  const testRunsDir = "runs-test-report-" + Date.now();
  const stateMgr = new StateManager("run-report-test", testRunsDir);
  stateMgr.completeTask("task-1");

  const reportMgr = new ReportManager(testRunsDir);
  const report = reportMgr.generateReport(stateMgr.getState());

  assert.strictEqual(report.runId, "run-report-test");
  assert.strictEqual(report.tasksCompleted, 1);

  const jsonPath = path.join(testRunsDir, "morning-report.json");
  const mdPath = path.join(testRunsDir, "MORNING_REPORT.md");

  assert.ok(fs.existsSync(jsonPath));
  assert.ok(fs.existsSync(mdPath));

  try {
    fs.rmSync(testRunsDir, { recursive: true, force: true });
  } catch {}
});
