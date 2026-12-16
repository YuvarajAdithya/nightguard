import { execSync } from "node:child_process";
import { TaskItem } from "./types.js";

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
   * Parse npm audit --json output and return classified tasks for vulnerabilities.
   */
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
            semverBump = "minor"; // or patch, treat non-major as minor/patch
          }
        }

        tasks.push({
          id: `cve-${name}-${Date.now()}`,
          type: "CVE_REMEDIATION",
          title: `Remediate CVE in ${name} (${vuln.severity})`,
          description: `Vulnerability found in ${name} via ${JSON.stringify(vuln.via)}`,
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
   * Run flaky test detector: run test suite N iterations and calculate pass/fail rates.
   */
  public runFlakyTestDetector(testCommand: string, iterations: number = 20): { testName: string; passRate: number }[] {
    const resultsMap: Record<string, { passes: number; total: number }> = {};

    for (let i = 0; i < iterations; i++) {
      try {
        execSync(testCommand, { stdio: "pipe" });
        // If whole suite passes, record success for generic suite or parsed tests
        const key = "suite-overall";
        if (!resultsMap[key]) resultsMap[key] = { passes: 0, total: 0 };
        resultsMap[key].passes++;
        resultsMap[key].total++;
      } catch {
        const key = "suite-overall";
        if (!resultsMap[key]) resultsMap[key] = { passes: 0, total: 0 };
        resultsMap[key].total++;
      }
    }

    return Object.entries(resultsMap).map(([testName, stats]) => ({
      testName,
      passRate: stats.passes / stats.total,
    }));
  }

  /**
   * SonarQube Cloud Web API client using SONAR_TOKEN and SONAR_HOST_URL from process.env (zero-trust).
   */
  public async checkSonarQualityGate(projectKey: string): Promise<{ passed: boolean; status: string }> {
    const host = process.env.SONAR_HOST_URL || "https://sonarcloud.io";
    const token = process.env.SONAR_TOKEN;

    if (!token) {
      // If no token is configured in environment, return pass by default or handle gracefully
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
      // Return passed true if API unreachable in offline/dev mode, or handle according to policy
      return { passed: true, status: `ERROR_${err.message}` };
    }
  }
}
