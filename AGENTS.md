# NightGuard Workspace Rules
- Runtime: Node.js 22.18+, TypeScript (strict), ESM.
- Pin exact versions: @future-agi/omega-core@1.3.0, @future-agi/omega-sdk@1.3.0, @future-agi/omega-memory@1.3.0. NEVER install @omega/*.
- Provider compatibility (Omega v1.3.0): NEVER set promptCacheKey or defaultPromptCacheKey when calling Google Gemini or Groq (both reject that OpenAI-only field with HTTP 400).
- Free-tier resilience: Keep Git, npm audit, SonarQube API, tests, policy, and PR evidence 100% deterministic TypeScript (zero AI calls). Pace AI tasks (maxConcurrency=1, 20s cooldown) with exponential backoff on HTTP 429 and automatic fallback across free models.
- Zero-trust: Never hardcode secrets, never pass host env to subagents (inheritEnv: false), never commit .env.
- Keep all SonarQube Vortex checks passing without weakening the quality gate.
