import fs from "node:fs";
import path from "node:path";
import { RunState, ShiftLogEvent, MorningReport } from "./types.js";

export class ReportManager {
  private runsDir: string;

  constructor(runsDir: string = "runs") {
    this.runsDir = path.resolve(runsDir);
    fs.mkdirSync(this.runsDir, { recursive: true });
  }

  public generateReport(state: RunState): MorningReport {
    const endTime = new Date().toISOString();
    const logPath = path.join(this.runsDir, "night-shift.log");
    let events: ShiftLogEvent[] = [];

    if (fs.existsSync(logPath)) {
      try {
        const raw = fs.readFileSync(logPath, "utf8");
        events = raw.trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
      } catch {}
    }

    const report: MorningReport = {
      runId: state.runId,
      startTime: state.startTime,
      endTime,
      status: state.status,
      tasksAttempted: state.completedTasks.length + state.failedTasks.length,
      tasksCompleted: state.completedTasks.length,
      tasksFailed: state.failedTasks.length,
      usdSpent: state.usdSpent,
      resumeCount: state.resumeCount || 0,
      escalatedTasks: state.escalatedTasks || [],
      events,
    };

    const jsonPath = path.join(this.runsDir, "morning-report.json");
    const mdPath = path.join(this.runsDir, "MORNING_REPORT.md");

    fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2), "utf8");

    const mdContent = `# NightGuard Morning Report

- **Run ID**: ${report.runId}
- **Start Time**: ${report.startTime}
- **End Time**: ${report.endTime}
- **Status**: ${report.status}
- **Tasks Attempted**: ${report.tasksAttempted}
- **Tasks Completed**: ${report.tasksCompleted}
- **Tasks Failed**: ${report.tasksFailed}
- **Escalated Tasks**: ${(report.escalatedTasks || []).join(", ") || "None"}
- **Resume Count**: ${report.resumeCount || 0}
- **Total USD Spent**: $${report.usdSpent.toFixed(4)}

## Summary & Events
${report.events.map((e) => `- **[${e.level}]** ${e.timestamp}: ${e.message}`).join("\n")}
`;

    fs.writeFileSync(mdPath, mdContent, "utf8");
    return report;
  }
}
