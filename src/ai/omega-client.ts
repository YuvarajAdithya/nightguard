import { createOmega } from "@future-agi/omega-sdk";

export class OmegaClientManager {
  private omega: any;
  private backoffSeconds: number[];
  private minDelayMs: number;

  constructor(policyRateLimit: { minDelayBetweenAiTasksMs: number; backoffSeconds: number[]; fallbackModels: string[] }) {
    this.backoffSeconds = policyRateLimit.backoffSeconds;
    this.minDelayMs = policyRateLimit.minDelayBetweenAiTasksMs;

    // Initialize @future-agi/omega-sdk using createOmega
    // Rule: NEVER set promptCacheKey or defaultPromptCacheKey when calling Google Gemini or Groq (HTTP 400).
    // Rule: Zero-trust env isolation (never pass host secrets to subprocesses).
    this.omega = createOmega({});
  }

  public async invokeWithBackoff(prompt: string, systemPrompt?: string): Promise<string> {
    let attempt = 0;
    const maxAttempts = this.backoffSeconds.length + 1;

    while (attempt < maxAttempts) {
      try {
        // Enforce min delay pacing between AI tasks
        if (this.minDelayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, this.minDelayMs));
        }

        const result = await this.omega.run({
          prompt,
          systemPrompt,
          // Guarantee zero promptCacheKey injection
        });

        return typeof result === "string" ? result : (result.text || JSON.stringify(result));
      } catch (err: any) {
        const isRateLimit = err.status === 429 || (err.message && err.message.includes("429"));
        if (isRateLimit && attempt < this.backoffSeconds.length) {
          const delaySec = this.backoffSeconds[attempt];
          attempt++;
          await new Promise((resolve) => setTimeout(resolve, delaySec * 1000));
          continue;
        }
        throw err;
      }
    }
    throw new Error("Omega AI invocation failed after maximum exponential backoff retries.");
  }
}
