import fs from "node:fs";
import path from "node:path";
import { FileMemoryStore } from "@future-agi/omega-memory";

export class MemoryManager {
  private store: any;
  private memoryFilePath: string;

  constructor(runsDir: string = "runs") {
    fs.mkdirSync(runsDir, { recursive: true });
    this.memoryFilePath = path.resolve(runsDir, "memory.json");
    
    try {
      this.store = new FileMemoryStore(this.memoryFilePath, {});
    } catch {
      this.store = null;
    }
  }

  public async recordOutcome(taskId: string, outcome: "SUCCESS" | "FAILED" | "NEEDS_HUMAN", details: string): Promise<void> {
    try {
      if (this.store && typeof this.store.save === "function") {
        await this.store.save({
          key: `task-${taskId}-${Date.now()}`,
          category: "remediation_outcome",
          outcome,
          details,
          timestamp: new Date().toISOString(),
        });
      } else {
        this.fallbackSave({ taskId, outcome, details, timestamp: new Date().toISOString() });
      }
    } catch {
      this.fallbackSave({ taskId, outcome, details, timestamp: new Date().toISOString() });
    }
  }

  private fallbackSave(record: any): void {
    let records: any[] = [];
    if (fs.existsSync(this.memoryFilePath)) {
      try {
        records = JSON.parse(fs.readFileSync(this.memoryFilePath, "utf8"));
      } catch {}
    }
    records.push(record);
    fs.writeFileSync(this.memoryFilePath, JSON.stringify(records, null, 2), "utf8");
  }

  public async getRelevantMemory(query: string): Promise<string[]> {
    try {
      if (this.store && typeof this.store.search === "function") {
        const results = await this.store.search(query);
        return results?.map((r: any) => r.details || JSON.stringify(r)) || [];
      }
    } catch {}

    if (fs.existsSync(this.memoryFilePath)) {
      try {
        const records = JSON.parse(fs.readFileSync(this.memoryFilePath, "utf8"));
        return records.filter((r: any) => JSON.stringify(r).includes(query)).map((r: any) => r.details);
      } catch {}
    }
    return [];
  }
}
