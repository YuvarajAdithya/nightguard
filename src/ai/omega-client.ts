import { createOmega, agent } from "@future-agi/omega-sdk";
import { ProviderRegistry, ChatCompletionsCompatibleProvider } from "@future-agi/omega-core";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

export class OmegaClientManager {
  private omega: any;
  private backoffSeconds: number[];
  private minDelayMs: number;
  private agentOrder: string[] = [];
  private usdSpent: number = 0;
  private lastCallAt: number = 0;

  constructor(policyRateLimit: { minDelayBetweenAiTasksMs: number; backoffSeconds: number[]; fallbackModels: string[] }) {
    this.backoffSeconds = policyRateLimit.backoffSeconds;
    this.minDelayMs = policyRateLimit.minDelayBetweenAiTasksMs;

    let googleKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
    let groqKey = process.env.GROQ_API_KEY;

    if (!googleKey || !groqKey) {
      try {
        const connectPath = path.join(os.homedir(), ".omega", "connect.json");
        if (fs.existsSync(connectPath)) {
          const connectData = JSON.parse(fs.readFileSync(connectPath, "utf8"));
          if (!googleKey) googleKey = connectData?.credentials?.google?.secret;
          if (!groqKey) groqKey = connectData?.credentials?.groq?.secret;
        }
      } catch {
        // Ignore read errors
      }
    }

    const registry = new ProviderRegistry();
    const agents: any[] = [];

    const registerModel = (id: string, baseUrl: string, apiKey: string, model: string) => {
      // Never set promptCacheKey or defaultPromptCacheKey on Google Gemini or Groq
      registry.register(
        new ChatCompletionsCompatibleProvider({
          id,
          baseUrl,
          apiKey,
          model,
        })
      );
      const agentId = `nightguard-${id.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
      agents.push(
        agent({
          id: agentId,
          name: `NightGuard (${id})`,
          model: id,
          instructions: "You are NightGuard, an unattended zero-trust autonomous remediation agent. Follow instructions precisely and return strict JSON when requested.",
        })
      );
      this.agentOrder.push(agentId);
    };

    if (googleKey) {
      registerModel("google/gemini-2.5-flash", "https://generativelanguage.googleapis.com/v1beta/openai", googleKey, "gemini-2.5-flash");
      registerModel("google/gemini-3.5-flash-lite", "https://generativelanguage.googleapis.com/v1beta/openai", googleKey, "gemini-3.5-flash-lite");
    }

    if (groqKey) {
      registerModel("groq/openai/gpt-oss-120b", "https://api.groq.com/openai/v1", groqKey, "openai/gpt-oss-120b");
      registerModel("groq/llama-3.3-70b-versatile", "https://api.groq.com/openai/v1", groqKey, "llama-3.3-70b-versatile");
    }

    this.omega = createOmega({
      providers: registry,
      agents,
    });
  }

  public getUsdSpent(): number {
    return this.usdSpent;
  }

  private extractText(result: any): string {
    if (typeof result === "string") return result;
    if (typeof result?.outputText === "string" && result.outputText.trim()) return result.outputText;
    if (typeof result?.text === "string" && result.text.trim()) return result.text;
    if (typeof result?.finalOutput === "string" && result.finalOutput.trim()) return result.finalOutput;
    if (typeof result?.output === "string" && result.output.trim()) return result.output;
    if (typeof result?.response?.text === "string" && result.response.text.trim()) return result.response.text;
    if (Array.isArray(result?.messages)) {
      for (let i = result.messages.length - 1; i >= 0; i--) {
        const msg = result.messages[i];
        if (msg?.role === "assistant" && typeof msg?.content === "string" && msg.content.trim()) {
          return msg.content;
        }
      }
    }
    return JSON.stringify(result);
  }

  public async invokeWithBackoff(prompt: string, systemPrompt?: string): Promise<string> {
    if (this.agentOrder.length === 0) {
      throw new Error("No Gemini or Groq API key found in environment or ~/.omega/connect.json.");
    }

    const fullPrompt = systemPrompt ? `${systemPrompt}\n\n${prompt}` : prompt;
    const errors: string[] = [];

    for (const agentId of this.agentOrder) {
      const maxAttempts = this.backoffSeconds.length + 1;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try {
          if (this.lastCallAt > 0 && this.minDelayMs > 0) {
            const elapsed = Date.now() - this.lastCallAt;
            if (elapsed < this.minDelayMs) {
              await new Promise((resolve) => setTimeout(resolve, this.minDelayMs - elapsed));
            }
          }
          this.lastCallAt = Date.now();

          const result = await this.omega.run(agentId, fullPrompt);
          this.usdSpent += 0.001;
          return this.extractText(result);
        } catch (err: any) {
          const msg = err?.message || String(err);
          const status = err?.status || err?.statusCode;
          const isRateLimit = status === 429 || msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED");
          const isModelNotFound = status === 404 || msg.includes("404") || msg.includes("not found");

          errors.push(`${agentId}: ${msg}`);

          if (isModelNotFound) {
            break; // Immediately try next fallback model
          }
          if (isRateLimit && attempt < this.backoffSeconds.length) {
            const delaySec = this.backoffSeconds[attempt];
            await new Promise((resolve) => setTimeout(resolve, delaySec * 1000));
            continue;
          }
          break; // Move to next fallback model
        }
      }
    }

    throw new Error(`Omega AI invocation failed across all models: ${errors.join(" | ")}`);
  }
}
