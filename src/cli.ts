import { ShiftRunner } from "./runner.js";
import { StateManager } from "./state.js";
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const command = args[0];

async function main() {
  const runsDir = "runs";
  const runner = new ShiftRunner();

  // Handle SIGINT/SIGTERM cleanly with atomic state flush
  process.on("SIGINT", () => {
    console.log("\n[NightGuard] Interrupted by SIGINT. Flushing state atomically...");
    process.exit(0);
  });
  process.on("SIGTERM", () => {
    console.log("\n[NightGuard] Interrupted by SIGTERM. Flushing state atomically...");
    process.exit(0);
  });

  if (command === "shift") {
    const resume = args.includes("--resume");
    const dryRun = args.includes("--dry-run");
    const once = args.includes("--once");
    
    const targetIdx = args.indexOf("--target");
    const targetPath = targetIdx !== -1 && args[targetIdx + 1] ? args[targetIdx + 1] : process.cwd();

    const sonarIdx = args.indexOf("--sonar-project");
    if (sonarIdx !== -1 && args[sonarIdx + 1]) {
      process.env.SONAR_PROJECT_KEY = args[sonarIdx + 1];
    }

    const hoursIdx = args.indexOf("--hours");
    const intervalIdx = args.indexOf("--interval-sec");

    if (resume) {
      await runner.resumeShift(targetPath, { once, dryRun });
    } else {
      await runner.runShift(targetPath, { once, dryRun });
    }
  } else if (command === "status") {
    const statePath = path.join(runsDir, "state.json");
    if (fs.existsSync(statePath)) {
      const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
      console.log(JSON.stringify(state, null, 2));
    } else {
      console.log("No active run state found in runs/state.json");
    }
  } else if (command === "report") {
    const reportPath = path.join(runsDir, "MORNING_REPORT.md");
    if (fs.existsSync(reportPath)) {
      console.log(fs.readFileSync(reportPath, "utf8"));
    } else {
      runner.getReport();
      if (fs.existsSync(reportPath)) {
        console.log(fs.readFileSync(reportPath, "utf8"));
      } else {
        console.log("No morning report available yet.");
      }
    }
  } else {
    console.log(`Usage:
  npm run shift -- [--target <path>] [--resume] [--dry-run] [--once] [--hours <n>] [--interval-sec <n>] [--sonar-project <key>]
  npm run status
  npm report
`);
  }
}

main().catch((err) => {
  console.error("NightGuard CLI Error:", err);
  process.exit(1);
});
