import test from "node:test";
import assert from "node:assert";
import { PolicyManager } from "../src/policy.js";
import { StateManager } from "../src/state.js";
import { Scanners } from "../src/scanners.js";
import fs from "node:fs";
import path from "node:path";

test("PolicyManager validates and classifies dependency bumps correctly", () => {
  const policy = new PolicyManager("policy.json");
  const config = policy.getConfig();
  
  assert.strictEqual(config.guardrails.allowMergeToMain, false);
  assert.strictEqual(policy.classifyDependencyBump("patch"), "AUTO_REMEDIATE");
  assert.strictEqual(policy.classifyDependencyBump("minor"), "AUTO_REMEDIATE_WITH_SOAK");
  assert.strictEqual(policy.classifyDependencyBump("major"), "NEEDS_HUMAN");
});

test("StateManager atomic write and recovery works", () => {
  const testRunsDir = "runs-test-" + Date.now();
  const stateMgr = new StateManager("test-run-1", testRunsDir);
  
  stateMgr.addCheckpoint("task-1", "INIT", true, "Started");
  stateMgr.completeTask("task-1");

  const stateMgrReloaded = new StateManager("test-run-1", testRunsDir);
  const state = stateMgrReloaded.getState();

  assert.strictEqual(state.runId, "test-run-1");
  assert.deepStrictEqual(state.completedTasks, ["task-1"]);
  assert.ok(state.checkpoints["task-1"]);

  // Cleanup test runs dir
  try {
    fs.rmSync(testRunsDir, { recursive: true, force: true });
  } catch {}
});

test("Scanners parse npm audit JSON output correctly", () => {
  const auditOutput = JSON.stringify({
    vulnerabilities: {
      "lodash": {
        severity: "high",
        isDirect: true,
        via: ["CVE-2023-1234"],
        effects: [],
        range: "<4.17.21",
        fixAvailable: { name: "lodash", version: "4.17.21", isSemVerMajor: false }
      }
    }
  });

  const scanners = new Scanners();
  const tasks = scanners.parseNpmAudit(auditOutput);

  assert.strictEqual(tasks.length, 1);
  assert.strictEqual(tasks[0].targetPackage, "lodash");
  assert.strictEqual(tasks[0].severity, "HIGH");
  assert.strictEqual(tasks[0].type, "CVE_REMEDIATION");
});
