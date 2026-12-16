export type TaskType = "CVE_REMEDIATION" | "FLAKY_TEST" | "SONAR_ISSUE";

export type RemediationAction = 
  | "AUTO_REMEDIATE"
  | "AUTO_REMEDIATE_WITH_SOAK"
  | "NEEDS_HUMAN";

export interface PolicyConfig {
  version: string;
  concurrency: {
    maxActiveTasks: number;
    isolatedWorktreePerTask: boolean;
  };
  dependencies: {
    patch: RemediationAction;
    minor: RemediationAction;
    major: RemediationAction;
    criticalCvePriority: boolean;
  };
  verification: {
    requireBuildPass: boolean;
    requireNoBaselineRegression: boolean;
    requireSonarQualityGatePass: boolean;
    flakeSoakIterations: number;
    maxRetriesPerTask: number;
  };
  guardrails: {
    allowMergeToMain: boolean;
    rejectOutOfScopeDiffs: boolean;
    rollbackOnFailure: boolean;
    maxRunUsd: number;
  };
  rateLimit: {
    minDelayBetweenAiTasksMs: number;
    backoffSeconds: number[];
    fallbackModels: string[];
  };
}

export interface TaskItem {
  id: string;
  type: TaskType;
  title: string;
  description: string;
  severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  semverBump?: "patch" | "minor" | "major";
  targetPackage?: string;
  targetTest?: string;
  sonarIssueKey?: string;
}

export type StepName = 
  | "INIT"
  | "WORKTREE_CREATE"
  | "SCAN"
  | "AI_PLAN"
  | "REMEDIATE"
  | "VERIFY_BUILD"
  | "VERIFY_TESTS"
  | "VERIFY_SONAR"
  | "CLEANUP"
  | "COMPLETED"
  | "FAILED";

export interface StepCheckpoint {
  step: StepName;
  timestamp: string;
  success: boolean;
  message?: string;
}

export interface VerificationResult {
  buildPassed: boolean;
  testsPassed: boolean;
  sonarPassed: boolean;
  flakyRate?: number;
  details: string[];
}

export interface RunState {
  runId: string;
  startTime: string;
  status: "RUNNING" | "COMPLETED" | "FAILED" | "PAUSED";
  currentTaskId?: string;
  completedTasks: string[];
  failedTasks: string[];
  escalatedTasks: string[];
  checkpoints: Record<string, StepCheckpoint[]>;
  usdSpent: number;
  resumeCount: number;
}

export interface ShiftLogEvent {
  timestamp: string;
  runId: string;
  taskId?: string;
  level: "INFO" | "WARN" | "ERROR" | "SUCCESS";
  message: string;
  meta?: Record<string, unknown>;
}

export interface MorningReport {
  runId: string;
  startTime: string;
  endTime: string;
  status: string;
  tasksAttempted: number;
  tasksCompleted: number;
  tasksFailed: number;
  usdSpent: number;
  resumeCount: number;
  escalatedTasks: string[];
  events: ShiftLogEvent[];
}
