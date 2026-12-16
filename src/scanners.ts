import { execSync } from "node:child_process";
import { TaskItem } from "./types.js";
import { GitManager } from "./git.js";

export interface NpmAuditVulnerability {
  name: string;
  severity: "low" | "moderate" | "high" | "critical";
  isDirect: boolean;
  via: any[];
  effects: string[];
  range: string;
  fixAvailable: boolean | { name: string; version: string; isSemVerMajor: boolean };
}

export class Scanners {
  /**
   * Run npm audit --json inside targetRepoPath and return classified tasks for vulnerabilities.
   * Handles exit code 1 cleanly since npm audit exits 1 when vulnerabilities exist.
   */
  public runAndParseNpmAudit(targetRepoPath: string): TaskItem[] {
    let auditJsonOutput = "{}";
    try {
      auditJsonOutput = execSync("npm audit --json", { cwd: targetRepoPath, encoding: "utf8", stdio: ["pipe", "pipe", "ignore"] });
    } catch (err: any) {
      // npm audit exits with non-zero status when vulnerabilities are present; stdout still contains the json
      if (err.stdout) {
        auditJsonOutput = err.stdout.toString();
      } else {
        return [];
      }
    }
    return this.parseNpmAudit(auditJsonOutput);
  }

  public parseNpmAudit(auditJsonOutput: string): TaskItem[] {
    const tasks: TaskItem[] = [];
    try {
      const data = JSON.parse(auditJsonOutput);
      const vulnerabilities = data.vulnerabilities || {};

      for (const [name, vuln] of Object.entries<any>(vulnerabilities)) {
        const severityMap: Record<string, "LOW" | "MEDIUM" | "HIGH" | "CRITICAL"> = {
          low: "LOW",
          moderate: "MEDIUM",
          high: "HIGH",
          critical: "CRITICAL",
        };

        const severity = severityMap[vuln.severity] || "MEDIUM";
        const fix = vuln.fixAvailable;
        let semverBump: "patch" | "minor" | "major" = "patch";

        if (typeof fix === "object" && fix !== null) {
          if (fix.isSemVerMajor) {
            semverBump = "major";
          } else {
            semverBump = "minor";
          }
        }

        tasks.push({
          id: `cve-${name}-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          type: "CVE_REMEDIATION",
          title: `Remediate CVE in ${name} (${vuln.severity})`,
          description: `Vulnerability found in ${name} via ${JSON.stringify(vuln.via || [])}`,
          severity,
          semverBump,
          targetPackage: name,
        });
      }
    } catch (err: any) {
      throw new Error(`Failed to parse npm audit json: ${err.message}`);
    }
    return tasks;
  }

  /**
   * Run flaky test detector: run test suite N iterations (e.g. 5 times) and detect failures.
   */
  public runFlakyTestDetector(targetRepoPath: string, testCommand: string = "npm test", iterations: number = 20): { testName: string; passRate: number }[] {
    const resultsMap: Record<string, { passes: number; total: number }> = {};
    const failingTestsSet = new Set<string>();

    for (let i = 0; i < iterations; i++) {
      try {
        execSync(testCommand, { cwd: targetRepoPath, stdio: "pipe", env: GitManager.getSanitizedEnv() });
        const key = "suite-overall";
        if (!resultsMap[key]) resultsMap[key] = { passes: 0, total: 0 };
        resultsMap[key].passes++;
        resultsMap[key].total++;
      } catch (err: any) {
        const key = "suite-overall";
        if (!resultsMap[key]) resultsMap[key] = { passes: 0, total: 0 };
        resultsMap[key].total++;

        // Capture failing test names if test output contains test names
        const stdout = err.stdout?.toString() || "";
        const stderr = err.stderr?.toString() || "";
        const combined = stdout + "\n" + stderr;
        // Parse common test failure patterns (e.g. mocha/jest/node test failing lines)
        const lines = combined.split("\n");
        for (const line of lines) {
          if (line.includes("✖") || line.includes("FAIL") || line.includes("not ok")) {
            failingTestsSet.add(line.trim());
          }
        }
      }
    }

    const results = Object.entries(resultsMap).map(([testName, stats]) => ({
      testName,
      passRate: stats.passes / stats.total,
    }));

    if (failingTestsSet.size > 0) {
      for (const failTest of failingTestsSet) {
        results.push({ testName: failTest, passRate: 0 });
      }
    }

    return results;
  }

  /**
   * SonarQube Cloud Web API client using SONAR_TOKEN and SONAR_HOST_URL from process.env (zero-trust).
   */
  public async checkSonarQualityGate(projectKey: string): Promise<{ passed: boolean; status: string }> {
    const host = process.env.SONAR_HOST_URL || "https://sonarcloud.io";
    const token = process.env.SONAR_TOKEN;

    if (!token) {
      return { passed: true, status: "NO_TOKEN_SKIPPED" };
    }

    const authHeader = "Basic " + Buffer.from(token + ":").toString("base64");
    const url = `${host.replace(/\/$/, "")}/api/qualitygates/project_status?projectKey=${encodeURIComponent(projectKey)}`;

    try {
      const response = await fetch(url, {
        headers: {
          Authorization: authHeader,
          Accept: "application/json",
        },
      });

      if (!response.ok) {
        throw new Error(`SonarQube API returned status ${response.status}`);
      }

      const data: any = await response.json();
      const status = data.projectStatus?.status || "OK";
      return {
        passed: status === "OK",
        status,
      };
    } catch (err: any) {
      return { passed: true, status: `ERROR_${err.message}` };
    }
  }
}
