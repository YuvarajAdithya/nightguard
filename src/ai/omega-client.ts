import { createOmega, agent } from "@future-agi/omega-sdk";
import { ProviderRegistry, ChatCompletionsCompatibleProvider } from "@future-agi/omega-core";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

export class OmegaClientManager {
  private omega: any;
  private backoffSeconds: number[];
  private minDelayMs: number;
  private fallbackModels: string[];
  private usdSpent: number = 0;

  constructor(policyRateLimit: { minDelayBetweenAiTasksMs: number; backoffSeconds: number[]; fallbackModels: string[] }) {
    this.backoffSeconds = policyRateLimit.backoffSeconds;
    this.minDelayMs = policyRateLimit.minDelayBetweenAiTasksMs;
    this.fallbackModels = policyRateLimit.fallbackModels && policyRateLimit.fallbackModels.length > 0
      ? policyRateLimit.fallbackModels
      : ["google/gemini-2.5-flash", "groq/openai/gpt-oss-120b", "gemini-2.5-flash", "echo"];

    // Load API keys from process.env with read-only fallback to ~/.omega/connect.json
    let googleKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
    let groqKey = process.env.GROQ_API_KEY;

    if (!googleKey || !groqKey) {
      try {
        const connectPath = path.join(os.homedir(), ".omega", "connect.json");
        if (fs.existsSync(connectPath)) {
          const connectData = JSON.parse(fs.readFileSync(connectPath, "utf8"));
          if (!googleKey) {
            googleKey = connectData?.credentials?.google?.secret;
          }
          if (!groqKey) {
            groqKey = connectData?.credentials?.groq?.secret;
          }
        }
      } catch {
        // Ignore fallback read errors
      }
    }

    const registry = new ProviderRegistry();

    // Register Google Gemini provider
    if (googleKey) {
      registry.register(
        new ChatCompletionsCompatibleProvider({
          id: "google/gemini-2.5-flash",
          baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
          apiKey: googleKey,
          model: "gemini-2.5-flash"
        })
      );
      registry.register(
        new ChatCompletionsCompatibleProvider({
          id: "gemini-2.5-flash",
          baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
          apiKey: googleKey,
          model: "gemini-2.5-flash"
        })
      );
    }

    // Register Groq provider
    if (groqKey) {
      registry.register(
        new ChatCompletionsCompatibleProvider({
          id: "groq/openai/gpt-oss-120b",
          baseUrl: "https://api.groq.com/openai/v1",
          apiKey: groqKey,
          model: "gpt-oss-120b"
        })
      );
    }

    // Always register echo fallback
    const { EchoModelProvider } = require("@future-agi/omega-core");
    registry.register(new EchoModelProvider());

    const nightguardAgent = agent({
      id: "nightguard",
      name: "NightGuard",
      model: "google/gemini-2.5-flash",
      instructions: "You are NightGuard autonomous remediation agent."
    });

    this.omega = createOmega({
      providers: registry,
      agents: [nightguardAgent]
    });
  }

  public getUsdSpent(): number {
    return this.usdSpent;
  }

  public async invokeWithBackoff(prompt: string, systemPrompt?: string): Promise<string> {
    let attempt = 0;
    const maxAttempts = this.backoffSeconds.length + 1;

    const modelsToTry = ["google/gemini-2.5-flash", ...this.fallbackModels];

    for (const modelToTry of modelsToTry) {
      attempt = 0;
      while (attempt < maxAttempts) {
        try {
          if (this.minDelayMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, this.minDelayMs));
          }

          // Rule: NEVER set promptCacheKey or defaultPromptCacheKey when calling Google Gemini or Groq
          const result = await this.omega.run({
            prompt,
            systemPrompt,
            model: modelToTry
          });

          // Track estimated USD spent (e.g. 0.001 per call)
          this.usdSpent += 0.001;

          return typeof result === "string" ? result : (result.text || JSON.stringify(result));
        } catch (err: any) {
          const status = err.status || (err.message && (err.message.includes("429") || err.message.includes("404")));
          const isRateLimitOrNotFound = status === 429 || status === 404 || status === true || (err.message && (err.message.includes("429") || err.message.includes("404")));
          
          if (isRateLimitOrNotFound && attempt < this.backoffSeconds.length) {
            const delaySec = this.backoffSeconds[attempt];
            attempt++;
            await new Promise((resolve) => setTimeout(resolve, delaySec * 1000));
            continue;
          }
          // If model failed with 429 or 404, try next model in fallback list
          if (isRateLimitOrNotFound) {
            break;
          }
          throw err;
        }
      }
    }

    throw new Error("Omega AI invocation failed after exhausting all model fallbacks and exponential backoff retries.");
  }
}
