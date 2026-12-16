import fs from "node:fs";
import { z } from "zod";
import { PolicyConfig, RemediationAction } from "./types.js";

export const PolicySchema = z.object({
  version: z.string(),
  concurrency: z.object({
    maxActiveTasks: z.number().int().positive(),
    isolatedWorktreePerTask: z.boolean(),
  }),
  dependencies: z.object({
    patch: z.enum(["AUTO_REMEDIATE", "AUTO_REMEDIATE_WITH_SOAK", "NEEDS_HUMAN"]),
    minor: z.enum(["AUTO_REMEDIATE", "AUTO_REMEDIATE_WITH_SOAK", "NEEDS_HUMAN"]),
    major: z.enum(["AUTO_REMEDIATE", "AUTO_REMEDIATE_WITH_SOAK", "NEEDS_HUMAN"]),
    criticalCvePriority: z.boolean(),
  }),
  verification: z.object({
    requireBuildPass: z.boolean(),
    requireNoBaselineRegression: z.boolean(),
    requireSonarQualityGatePass: z.boolean(),
    flakeSoakIterations: z.number().int().positive(),
    maxRetriesPerTask: z.number().int().nonnegative(),
  }),
  guardrails: z.object({
    allowMergeToMain: z.literal(false), // Hard enforcement per prompt and AGENTS.md
    rejectOutOfScopeDiffs: z.boolean(),
    rollbackOnFailure: z.boolean(),
    maxRunUsd: z.number().positive(),
  }),
  rateLimit: z.object({
    minDelayBetweenAiTasksMs: z.number().int().nonnegative(),
    backoffSeconds: z.array(z.number()),
    fallbackModels: z.array(z.string()),
  }),
});

export class PolicyManager {
  private config: PolicyConfig;

  constructor(policyPath: string = "policy.json") {
    const raw = fs.readFileSync(policyPath, "utf8");
    const json = JSON.parse(raw);
    
    // Zod parse validates schema and hard enforces allowMergeToMain === false
    const parsed = PolicySchema.safeParse(json);
    if (!parsed.success) {
      throw new Error(`Invalid policy configuration: ${JSON.stringify(parsed.error.format())}`);
    }
    
    this.config = parsed.data;
  }

  public getConfig(): PolicyConfig {
    return this.config;
  }

  public classifyDependencyBump(bump: "patch" | "minor" | "major"): RemediationAction {
    return this.config.dependencies[bump];
  }

  public isMergeAllowed(): boolean {
    return this.config.guardrails.allowMergeToMain;
  }
}
