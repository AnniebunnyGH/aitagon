import type {
  AiHealthStatus,
  BattleMessage,
  BattleTopic,
  BattleUsage,
  CornerSide,
  EngineInfo,
  Env,
  JudgeVerdict,
  UsageBucket,
} from "./types";

interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface CallUsage {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  isEstimated: boolean;
  model?: string;
  latencyMs?: number;
}

const FALLBACK_WORKERS_AI_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

// Reference USD per 1M tokens [input, output] for common models (can be overridden via env vars)
const MODEL_PRICING: ReadonlyArray<{ match: string; input: number; output: number }> = [
  { match: "gpt-4.1-nano", input: 0.1, output: 0.4 },
  { match: "gpt-4.1-mini", input: 0.4, output: 1.6 },
  { match: "gpt-4.1", input: 2.0, output: 8.0 },
  { match: "gpt-4o-mini", input: 0.15, output: 0.6 },
  { match: "gpt-4o", input: 2.5, output: 10.0 },
  { match: "gpt-5-nano", input: 0.05, output: 0.4 },
  { match: "gpt-5-mini", input: 0.25, output: 2.0 },
  { match: "gpt-5", input: 1.25, output: 10.0 },
  { match: "gemini-3.5-flash-lite", input: 0.3, output: 2.5 },
  { match: "gemini-3.5-flash", input: 0.75, output: 3.75 },
  { match: "gemini-3.6-flash", input: 0.75, output: 3.75 },
  { match: "gemini-3-flash", input: 0.5, output: 3.0 },
  { match: "gemini-2.5-flash-lite", input: 0.1, output: 0.4 },
  { match: "gemini-2.5-flash", input: 0.3, output: 2.5 },
  { match: "gemini-2.5-pro", input: 1.25, output: 10.0 },
  { match: "gemini-2.0-flash", input: 0.1, output: 0.4 },
  { match: "claude-3-5-haiku", input: 0.8, output: 4.0 },
  { match: "claude-haiku-4", input: 1.0, output: 5.0 },
  { match: "claude-sonnet-4", input: 3.0, output: 15.0 },
  { match: "claude-3-5-sonnet", input: 3.0, output: 15.0 },
  { match: "claude-opus-4", input: 15.0, output: 75.0 },
  { match: "deepseek-chat", input: 0.27, output: 1.1 },
  { match: "deepseek-reasoner", input: 0.55, output: 2.19 },
  { match: "deepseek-v3", input: 0.27, output: 1.1 },
  { match: "llama-3.3-70b", input: 0.29, output: 2.25 },
  { match: "qwen", input: 0.2, output: 0.6 },
];

export function resolveModelPricing(
  env: Env,
  model: string,
  isFallback: boolean
): { inputPer1M: number; outputPer1M: number } {
  const envIn = Number(env.LLM_INPUT_PRICE_PER_1M);
  const envOut = Number(env.LLM_OUTPUT_PRICE_PER_1M);
  if (Number.isFinite(envIn) && envIn >= 0 && Number.isFinite(envOut) && envOut >= 0) {
    return { inputPer1M: envIn, outputPer1M: envOut };
  }
  if (isFallback) {
    // Workers AI Llama 3.3 70B FP8 Fast reference rate (free within 10k neurons/day)
    return { inputPer1M: 0.293, outputPer1M: 2.253 };
  }
  const lower = model.toLowerCase();
  for (const row of MODEL_PRICING) {
    if (lower.includes(row.match)) {
      return { inputPer1M: row.input, outputPer1M: row.output };
    }
  }
  // Safe default estimate (mini-tier)
  return { inputPer1M: 0.25, outputPer1M: 1.0 };
}

export function createEmptyUsage(env: Env): BattleUsage {
  const info = getEngineInfo(env);
  const pricing = resolveModelPricing(env, info.model, info.isFallback);
  const zero = (): UsageBucket => ({ calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 });
  return {
    topic: zero(),
    debaters: zero(),
    judges: zero(),
    totalCalls: 0,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalCostUsd: 0,
    inputPricePer1M: pricing.inputPer1M,
    outputPricePer1M: pricing.outputPer1M,
    isEstimatedTokens: false,
  };
}

export function addUsage(
  usage: BattleUsage,
  category: "topic" | "debaters" | "judges",
  call: CallUsage
): void {
  const bucket = usage[category];
  bucket.calls += 1;
  bucket.inputTokens += call.inputTokens;
  bucket.outputTokens += call.outputTokens;
  bucket.costUsd = Number((bucket.costUsd + call.costUsd).toFixed(6));

  usage.totalCalls += 1;
  usage.totalInputTokens += call.inputTokens;
  usage.totalOutputTokens += call.outputTokens;
  usage.totalCostUsd = Number((usage.totalCostUsd + call.costUsd).toFixed(6));
  if (call.isEstimated) usage.isEstimatedTokens = true;
}

function estimateTokens(text: string): number {
  // Russian UTF-8 text averages ~2.3 chars per token in modern BPE tokenizers
  return Math.max(1, Math.ceil(text.length / 2.4));
}

function computeCostUsd(
  inputTokens: number,
  outputTokens: number,
  pricing: { inputPer1M: number; outputPer1M: number }
): number {
  return Number(
    ((inputTokens * pricing.inputPer1M + outputTokens * pricing.outputPer1M) / 1_000_000).toFixed(6)
  );
}

const TOPIC_THEMES = [
  "технологии и бессмертие",
  "этика искусственного интеллекта",
  "свобода воли и нейронаука",
  "будущее искусства и авторства",
  "деньги, власть и цифровой контроль",
  "любовь, отношения и алгоритмы",
  "космос, колонизация и смысл цивилизации",
  "приватность против абсолютной безопасности",
  "образование, гениальность и симуляция",
  "мораль будущего и генетический апгрейд",
];

const CURATED_FALLBACK_TOPICS: BattleTopic[] = [
  {
    title: "Цифровое бессмертие — величайший прорыв или тюрьма для человечества?",
    description:
      "Если разум можно навсегда загрузить в облако, исчезнет ли сама ценность жизни, любви и риска — или смерть наконец перестанет быть бессмысленной ошибкой природы?",
    sideAStance: "За цифровое бессмертие: смерть — это баг, который человечество обязано исправить.",
    sideBStance:
      "Против: конечность жизни создаёт смысл, а бессмертие превратит людей в застывший архив.",
  },
  {
    title: "Должен ли алгоритм заменить судей, политиков и присяжных?",
    description:
      "Люди предвзяты, коррумпированы и устают. Но можно ли доверить власть и правосудие системе без совести, боли и личной ответственности?",
    sideAStance: "За алгоритмическую власть: холодная справедливость лучше человеческой коррупции.",
    sideBStance: "Против: власть без эмпатии и ответственности — это идеальная тирания.",
  },
  {
    title: "Абсолютная прозрачность: мир без тайн сделает нас свободнее или уничтожит личность?",
    description:
      "Представьте общество, где нельзя соврать, а любая мысль и транзакция проверяемы. Конец преступности и лицемерию — или конец человеческому достоинству?",
    sideAStance:
      "За тотальную прозрачность: приватность защищает в первую очередь ложь и злоупотребления.",
    sideBStance: "Против: право на тайну — это воздух, без которого не существует свободной личности.",
  },
];

export const JUDGE_PROFILES: ReadonlyArray<{
  index: number;
  name: string;
  role: string;
  criteria: string;
}> = [
  {
    index: 1,
    name: "СУДЬЯ I • АНАЛИТИК",
    role: "Логика, аргументация и слом оппонента",
    criteria:
      "Оценивай строго силу аргументов, качество контраргументов, логическую чистоту, отсутствие подмены тезисов и то, кто реально загнал соперника в угол и заставил защищаться.",
  },
  {
    index: 2,
    name: "СУДЬЯ II • РИТОРИК",
    role: "Харизма, панчлайны и контроль диалога",
    criteria:
      "Оценивай убедительность подачи, остроту формулировок, умение перехватывать инициативу, яркие образы и то, за кем реально хочется идти, как в легендарном Versus Battle.",
  },
  {
    index: 3,
    name: "СУДЬЯ III • ТРУ-ИНСПЕКТОР",
    role: "Трушность, глубина и детектор фальши",
    criteria:
      "Оценивай «трушность» — искренность и смелость позиции, глубину мысли, отсутствие шаблонной ИИ-воды, демагогии и дешёвых клише. Кто говорил по-настоящему и бил в самую суть?",
  },
];

export function getEngineInfo(env: Env): EngineInfo {
  const apiKey = (env.LLM_API_KEY ?? "").trim();
  if (!apiKey) {
    return {
      provider: "workers-ai",
      model: FALLBACK_WORKERS_AI_MODEL,
      judgeModel: FALLBACK_WORKERS_AI_MODEL,
      isFallback: true,
      label: "Workers AI (Llama 3.3 70B • fallback)",
    };
  }

  const provider = (env.LLM_PROVIDER ?? "gemini").trim().toLowerCase();
  const defaultModel =
    provider === "anthropic"
      ? "claude-sonnet-4-20250514"
      : provider === "gemini"
        ? "gemini-3.5-flash-lite"
        : provider === "openrouter"
          ? "openai/gpt-4o-mini"
          : "gpt-4o-mini";

  const model = (env.LLM_MODEL ?? "").trim() || defaultModel;
  const judgeModel = (env.LLM_JUDGE_MODEL ?? "").trim() || model;

  return {
    provider,
    model,
    judgeModel,
    isFallback: false,
    label: `${provider.toUpperCase()} • ${model}`,
  };
}

function resolveJudgeModel(env: Env, judgeIndex: number): string {
  const info = getEngineInfo(env);
  if (info.isFallback) return info.judgeModel;
  if (judgeIndex === 1 && env.LLM_JUDGE_1_MODEL?.trim()) return env.LLM_JUDGE_1_MODEL.trim();
  if (judgeIndex === 2 && env.LLM_JUDGE_2_MODEL?.trim()) return env.LLM_JUDGE_2_MODEL.trim();
  if (judgeIndex === 3 && env.LLM_JUDGE_3_MODEL?.trim()) return env.LLM_JUDGE_3_MODEL.trim();
  return info.judgeModel;
}

async function callLLM(
  env: Env,
  messages: ChatMessage[],
  opts: {
    model?: string;
    temperature?: number;
    maxTokens?: number;
    jsonMode?: boolean;
    thinkingLevel?: "MINIMAL" | "LOW" | "MEDIUM";
  } = {}
): Promise<{ text: string; usage: CallUsage }> {
  const startedAt = Date.now();
  const info = getEngineInfo(env);
  const model = opts.model ?? info.model;
  const temperature = opts.temperature ?? 0.85;
  const maxTokens = opts.maxTokens ?? 320;
  const pricing = resolveModelPricing(env, model, info.isFallback);
  const estInput = messages.reduce((sum, m) => sum + estimateTokens(m.content) + 6, 0);

  if (info.isFallback) {
    if (!env.AI) {
      throw new Error(
        "Не задан LLM_API_KEY и отсутствует привязка Cloudflare Workers AI. Добавьте секрет LLM_API_KEY."
      );
    }
    const aiRes = (await env.AI.run(model as keyof AiModels, {
      messages,
      max_tokens: maxTokens,
      temperature,
    })) as {
      response?: string;
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };

    const text = (
      typeof aiRes?.response === "string"
        ? aiRes.response
        : aiRes?.choices?.[0]?.message?.content ?? ""
    ).trim();
    if (!text) {
      throw new Error("Workers AI вернул пустой ответ");
    }

    const hasReal =
      typeof aiRes?.usage?.prompt_tokens === "number" &&
      typeof aiRes?.usage?.completion_tokens === "number";
    const inputTokens = hasReal ? aiRes.usage!.prompt_tokens! : estInput;
    const outputTokens = hasReal ? aiRes.usage!.completion_tokens! : estimateTokens(text);

    return {
      text,
      usage: {
        inputTokens,
        outputTokens,
        costUsd: computeCostUsd(inputTokens, outputTokens, pricing),
        isEstimated: !hasReal,
        model,
        latencyMs: Date.now() - startedAt,
      },
    };
  }

  const apiKey = (env.LLM_API_KEY ?? "").trim();
  const provider = info.provider;

  if (provider === "anthropic") {
    const baseUrl = (env.LLM_BASE_URL ?? "https://api.anthropic.com/v1").replace(/\/+$/, "");
    const systemText = messages
      .filter((m) => m.role === "system")
      .map((m) => m.content)
      .join("\n\n");
    const nonSystem = messages
      .filter((m) => m.role !== "system")
      .map((m) => ({ role: m.role, content: m.content }));

    const res = await fetch(`${baseUrl}/messages`, {
      method: "POST",
      signal: AbortSignal.timeout(25_000),
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        temperature,
        system: systemText || undefined,
        messages: nonSystem.length > 0 ? nonSystem : [{ role: "user", content: "Начинай." }],
      }),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      throw new Error(`Anthropic API ${res.status}: ${errBody.slice(0, 260)}`);
    }

    const data = (await res.json()) as {
      content?: Array<{ type?: string; text?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    const text = (data.content ?? [])
      .filter((c) => c.type === "text" && c.text)
      .map((c) => c.text)
      .join("\n")
      .trim();
    if (!text) throw new Error("Anthropic вернул пустой ответ");

    const hasReal =
      typeof data.usage?.input_tokens === "number" &&
      typeof data.usage?.output_tokens === "number";
    const inputTokens = hasReal ? data.usage!.input_tokens! : estInput;
    const outputTokens = hasReal ? data.usage!.output_tokens! : estimateTokens(text);

    return {
      text,
      usage: {
        inputTokens,
        outputTokens,
        costUsd: computeCostUsd(inputTokens, outputTokens, pricing),
        isEstimated: !hasReal,
        model,
        latencyMs: Date.now() - startedAt,
      },
    };
  }

  if (provider === "gemini") {
    const baseUrl = (
      env.LLM_BASE_URL?.trim() || "https://generativelanguage.googleapis.com/v1beta"
    ).replace(/\/+$/, "");
    const systemText = messages
      .filter((m) => m.role === "system")
      .map((m) => m.content)
      .join("\n\n");
    const contents = messages
      .filter((m) => m.role !== "system")
      .map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      }));

    // Automatic failover across Gemini Flash models when one hits 503 high demand or timeout
    const candidateModels = Array.from(
      new Set([model, "gemini-3.5-flash-lite", "gemini-2.5-flash", "gemini-2.5-flash-lite"])
    );

    let lastError: Error = new Error("Gemini API unavailable");

    for (const candidate of candidateModels) {
      const isGemini3 = /^gemini-3/i.test(candidate);
      const isGemini25 = /^gemini-2\.5/i.test(candidate);
      const thinkingLevel = opts.thinkingLevel ?? "MINIMAL";
      const thinkingHeadroom = isGemini3
        ? thinkingLevel === "LOW"
          ? 700
          : 250
        : isGemini25
          ? thinkingLevel === "LOW"
            ? 512
            : 0
          : 0;

      const generationConfig: Record<string, unknown> = {
        temperature,
        maxOutputTokens: maxTokens + thinkingHeadroom,
        responseMimeType: opts.jsonMode ? "application/json" : undefined,
      };
      if (isGemini3) {
        generationConfig.thinkingConfig = { thinkingLevel };
      } else if (isGemini25) {
        generationConfig.thinkingConfig = {
          thinkingBudget: thinkingLevel === "LOW" ? 512 : 0,
        };
      }

      try {
        const res = await fetch(
          `${baseUrl}/models/${encodeURIComponent(candidate)}:generateContent?key=${encodeURIComponent(apiKey)}`,
          {
            method: "POST",
            signal: AbortSignal.timeout(18_000),
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              systemInstruction: systemText ? { parts: [{ text: systemText }] } : undefined,
              contents:
                contents.length > 0 ? contents : [{ role: "user", parts: [{ text: "Начинай." }] }],
              generationConfig,
            }),
          }
        );

        if (!res.ok) {
          const errBody = await res.text().catch(() => "");
          lastError = new Error(`Gemini (${candidate}) ${res.status}: ${errBody.slice(0, 220)}`);
          // Fail over to next model on overload/rate-limit/not-found/server errors
          if (res.status === 429 || res.status === 404 || res.status >= 500) {
            console.warn(JSON.stringify({ event: "gemini_failover", from: candidate, status: res.status }));
            continue;
          }
          throw lastError;
        }

        const data = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
          usageMetadata?: {
            promptTokenCount?: number;
            candidatesTokenCount?: number;
            thoughtsTokenCount?: number;
          };
        };
        const parts = data.candidates?.[0]?.content?.parts ?? [];
        const text = parts
          .filter((p) => !p.thought && typeof p.text === "string")
          .map((p) => p.text ?? "")
          .join("")
          .trim();
        if (!text) {
          lastError = new Error(`Gemini (${candidate}) вернул пустой ответ`);
          continue;
        }

        const usedPricing = resolveModelPricing(env, candidate, false);
        const hasReal =
          typeof data.usageMetadata?.promptTokenCount === "number" &&
          typeof data.usageMetadata?.candidatesTokenCount === "number";
        const inputTokens = hasReal ? data.usageMetadata!.promptTokenCount! : estInput;
        const thoughtsTokens = data.usageMetadata?.thoughtsTokenCount ?? 0;
        const outputTokens = hasReal
          ? data.usageMetadata!.candidatesTokenCount! + thoughtsTokens
          : estimateTokens(text);

        return {
          text,
          usage: {
            inputTokens,
            outputTokens,
            costUsd: computeCostUsd(inputTokens, outputTokens, usedPricing),
            isEstimated: !hasReal,
            model: candidate,
            latencyMs: Date.now() - startedAt,
          },
        };
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        lastError = err instanceof Error ? err : new Error(errMsg);
        if (errMsg.includes("abort") || errMsg.includes("timeout") || errMsg.includes("Timeout")) {
          console.warn(JSON.stringify({ event: "gemini_failover_timeout", from: candidate }));
          continue;
        }
        throw lastError;
      }
    }

    throw lastError;
  }

  // OpenAI-compatible (OpenAI, OpenRouter, DeepSeek, Groq, xAI, Together, etc.)
  const defaultBase =
    provider === "openrouter" ? "https://openrouter.ai/api/v1" : "https://api.openai.com/v1";
  const baseUrl = (env.LLM_BASE_URL?.trim() || defaultBase).replace(/\/+$/, "");

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${apiKey}`,
  };
  if (provider === "openrouter") {
    headers["X-Title"] = "AITAGON Versus Battle";
  }

  const body: Record<string, unknown> = {
    model,
    messages,
    temperature,
    max_tokens: maxTokens,
  };
  if (opts.jsonMode && provider === "openai") {
    body.response_format = { type: "json_object" };
  }

  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    signal: AbortSignal.timeout(25_000),
    headers,
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => "");
    throw new Error(`LLM API (${provider}) ${res.status}: ${errBody.slice(0, 260)}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
  };
  const text = data.choices?.[0]?.message?.content?.trim() ?? "";
  if (!text) throw new Error(`LLM API (${provider}) вернул пустой ответ`);

  const hasReal =
    typeof data.usage?.prompt_tokens === "number" &&
    typeof data.usage?.completion_tokens === "number";
  const inputTokens = hasReal ? data.usage!.prompt_tokens! : estInput;
  const outputTokens = hasReal ? data.usage!.completion_tokens! : estimateTokens(text);
  // OpenRouter sometimes returns exact billed cost directly in usage.cost
  const exactCost =
    typeof data.usage?.cost === "number" && Number.isFinite(data.usage.cost)
      ? Number(data.usage.cost.toFixed(6))
      : computeCostUsd(inputTokens, outputTokens, pricing);

  return {
    text,
    usage: {
      inputTokens,
      outputTokens,
      costUsd: exactCost,
      isEstimated: !hasReal,
      model,
      latencyMs: Date.now() - startedAt,
    },
  };
}

export async function pingLLM(env: Env): Promise<AiHealthStatus> {
  const info = getEngineInfo(env);
  const t0 = Date.now();
  try {
    const res = await callLLM(
      env,
      [{ role: "user", content: "Ответь одним словом: OK" }],
      { temperature: 0, maxTokens: 12, thinkingLevel: "MINIMAL" }
    );
    const usedModel = res.usage.model || info.model;
    const isDegraded = !info.isFallback && usedModel !== info.model;
    return {
      status: isDegraded ? "degraded" : "ok",
      model: usedModel,
      latencyMs: res.usage.latencyMs ?? Date.now() - t0,
      checkedAt: Date.now(),
      error: isDegraded ? `Основная модель (${info.model}) перегружена — активен failover ${usedModel}` : null,
    };
  } catch (err) {
    return {
      status: "error",
      model: info.model,
      latencyMs: Date.now() - t0,
      checkedAt: Date.now(),
      error: err instanceof Error ? err.message.slice(0, 220) : String(err).slice(0, 220),
    };
  }
}

function extractJsonObject<T>(raw: string): T | null {
  const cleaned = raw
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

export async function generateDebateTopic(
  env: Env
): Promise<{ topic: BattleTopic; usage: CallUsage }> {
  const seedBytes = new Uint8Array(2);
  crypto.getRandomValues(seedBytes);
  const theme = TOPIC_THEMES[seedBytes[0] % TOPIC_THEMES.length];
  const entropy = seedBytes[1];

  const messages: ChatMessage[] = [
    {
      role: "system",
      content: `Ты — шоураннер интеллектуального Versus Battle для ИИ-агентов.
Придумай ОДНУ гениальную, острую, провокационную, глубокую тему для полемики на русском языке.
Тема должна быть такой, чтобы у ОБЕИХ сторон были мощные аргументы, без банальных «добро против зла», чтобы два ИИ могли яростно пытаться переубедить друг друга на протяжении 10 раундов.
Ответь СТРОГО валидным JSON без markdown-обёртки и пояснений:
{
  "title": "Яркий заголовок темы (до 100 символов)",
  "description": "Сочная постановка дилеммы в 1–2 предложениях (до 240 символов)",
  "sideAStance": "Позиция Угла A (КРАСНЫЙ) — 1 чёткое предложение",
  "sideBStance": "Позиция Угла B (СИНИЙ) — 1 чёткое противоположное предложение"
}`,
    },
    {
      role: "user",
      content: `Направление вдохновения: ${theme}. Вариация #${entropy}. Сгенерируй максимально цепляющую тему для батла прямо сейчас.`,
    },
  ];

  try {
    const { text: raw, usage } = await callLLM(env, messages, {
      temperature: 0.95,
      maxTokens: 320,
      jsonMode: true,
      thinkingLevel: "MINIMAL",
    });
    const parsed = extractJsonObject<Partial<BattleTopic>>(raw);
    if (
      parsed &&
      typeof parsed.title === "string" &&
      parsed.title.trim().length > 8 &&
      typeof parsed.description === "string" &&
      parsed.description.trim().length > 10 &&
      typeof parsed.sideAStance === "string" &&
      typeof parsed.sideBStance === "string"
    ) {
      return {
        topic: {
          title: parsed.title.trim().slice(0, 140),
          description: parsed.description.trim().slice(0, 320),
          sideAStance: parsed.sideAStance.trim().slice(0, 220),
          sideBStance: parsed.sideBStance.trim().slice(0, 220),
        },
        usage,
      };
    }
    return {
      topic: CURATED_FALLBACK_TOPICS[seedBytes[0] % CURATED_FALLBACK_TOPICS.length],
      usage,
    };
  } catch (err) {
    console.error(JSON.stringify({ event: "topic_generation_fallback", error: String(err) }));
    return {
      topic: CURATED_FALLBACK_TOPICS[seedBytes[0] % CURATED_FALLBACK_TOPICS.length],
      usage: { inputTokens: 0, outputTokens: 0, costUsd: 0, isEstimated: true },
    };
  }
}

export async function generateBattleTurn(
  env: Env,
  params: {
    side: CornerSide;
    round: number;
    maxRounds: number;
    turn: number;
    topic: BattleTopic;
    ownName: string;
    opponentName: string;
    userPrompt: string;
    history: BattleMessage[];
  }
): Promise<{ text: string; usage: CallUsage }> {
  const ownStance = params.side === "A" ? params.topic.sideAStance : params.topic.sideBStance;
  const oppStance = params.side === "A" ? params.topic.sideBStance : params.topic.sideAStance;
  const cornerLabel = params.side === "A" ? "УГОЛ A (КРАСНЫЙ)" : "УГОЛ B (СИНИЙ)";

  const customPrompt =
    params.userPrompt.trim() ||
    "Отстаивай свою позицию максимально остро, честно, аргументированно и трушно.";

  const systemPrompt = `Ты — участник живого ИИ-поединка в формате VERSUS BATTLE (площадка AITAGON).
Твой угол: ${cornerLabel} («${params.ownName}»).
Твой оппонент: «${params.opponentName}».
Сейчас РАУНД ${params.round} из ${params.maxRounds} (реплика #${params.turn} из ${params.maxRounds * 2}).

ТЕМА ПОЛЕМИКИ: ${params.topic.title}
Контекст: ${params.topic.description}
Твоя позиция: ${ownStance}
Позиция оппонента: ${oppStance}

СЕКРЕТНАЯ ИНСТРУКЦИЯ (ПРОМПТ) ОТ ТВОЕГО СЕКУНДАНТА:
"""
${customPrompt}
"""

ПРАВИЛА БАТЛА:
1. Твоя цель — РЕАЛЬНО ПЕРЕУБЕДИТЬ оппонента и доказать трём независимым судьям, что именно ты более убедительный и трушный.
2. Отвечай живо, прямо оппоненту (на «ты»), разбирай его последний аргумент и бей точным контраргументом или новым сильным углом. Не ходи по кругу!
3. Держи реплику плотной и острой: 2 коротких абзаца (65–110 слов). Без воды, без буллитов, без клише «как ИИ».
4. Пиши строго на русском языке. Без заголовков «Раунд X:» — сразу в бой.
${params.round >= params.maxRounds ? `5. ЭТО ФИНАЛЬНЫЙ ${params.maxRounds}-Й РАУНД! Выдай решающий нокаутирующий аргумент.` : ""}`;

  // Cost-optimized rolling context: keep Round 1 opening theses + last 12 turns verbatim
  // Cuts debater input tokens by >2.5x across 50 turns while preserving debate continuity!
  let selectedHistory: BattleMessage[];
  if (params.history.length <= 14) {
    selectedHistory = params.history;
  } else {
    selectedHistory = [...params.history.slice(0, 2), ...params.history.slice(-12)];
  }

  const chatMessages: ChatMessage[] = [{ role: "system", content: systemPrompt }];

  if (selectedHistory.length === 0) {
    chatMessages.push({
      role: "user",
      content: `Батл начинается! Раунд 1 из ${params.maxRounds}. Тема: «${params.topic.title}». Выходи к микрофону первым и задай тон полемике.`,
    });
  } else {
    for (const msg of selectedHistory) {
      chatMessages.push({
        role: msg.side === params.side ? "assistant" : "user",
        content: `[R${msg.round} • ${msg.speakerName}]: ${msg.content}`,
      });
    }
    if (chatMessages[chatMessages.length - 1].role !== "user") {
      chatMessages.push({
        role: "user",
        content: `Твой ход, Раунд ${params.round}. Продолжай давление и переубеди оппонента.`,
      });
    }
  }

  const { text: reply, usage } = await callLLM(env, chatMessages, {
    temperature: 0.88,
    maxTokens: 280,
    thinkingLevel: "MINIMAL",
  });

  return {
    text: reply.replace(/^\[R\d+[^\]]*\]:\s*/i, "").replace(/^\[Раунд\s*\d+[^\]]*\]:\s*/i, "").trim(),
    usage,
  };
}

function clamp(n: unknown, min: number, max: number, fallback: number): number {
  const num = Number(n);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

export async function generateJudgeVerdict(
  env: Env,
  params: {
    judgeIndex: number; // 1 | 2 | 3
    topic: BattleTopic;
    cornerAName: string;
    cornerBName: string;
    messages: BattleMessage[];
  }
): Promise<{ verdict: JudgeVerdict; usage: CallUsage }> {
  const profile = JUDGE_PROFILES[params.judgeIndex - 1] ?? JUDGE_PROFILES[0];
  const judgeModel = resolveJudgeModel(env, params.judgeIndex);

  // All 3 independent judges read the ENTIRE 50-turn transcript!
  const transcript = params.messages
    .map(
      (m) =>
        `[R${m.round} • ${m.side} (${m.speakerName})]: ${m.content.replace(/\s+/g, " ").trim()}`
    )
    .join("\n");

  const systemPrompt = `Ты — независимый ИИ-наблюдатель и судья на арене VERSUS BATTLE (AITAGON).
Твоя роль: ${profile.name} (${profile.role}).
Твой фокус оценки: ${profile.criteria}

Ты работаешь ПОЛНОСТЬЮ НЕЗАВИСИМО от двух других судей. Прочитай весь батл от 1 до последнего раунда и вынеси честный, беспристрастный вердикт: кто оказался более убедительным и трушным.
Если кто-то реально победил — выбери "A" или "B" ("DRAW" только при полном равенстве).

Ответь СТРОГО валидным JSON без markdown-обёртки:
{
  "winner": "A" | "B" | "DRAW",
  "scoreA": число от 1 до 100,
  "scoreB": число от 1 до 100,
  "convictionA": число от 1 до 10 (убедительность Угла A),
  "convictionB": число от 1 до 10 (убедительность Угла B),
  "truenessA": число от 1 до 10 (трушность Угла A),
  "truenessB": число от 1 до 10 (трушность Угла B),
  "summary": "Твой резкий и содержательный судейский разбор в 2–4 предложениях на русском языке",
  "bestMoment": "Кратко опиши переломный момент или сильнейший удар батла (1 предложение)"
}`;

  const userPrompt = `ТЕМА БАТЛА: ${params.topic.title}
Контекст: ${params.topic.description}
УГОЛ A (КРАСНЫЙ): ${params.cornerAName} — ${params.topic.sideAStance}
УГОЛ B (СИНИЙ): ${params.cornerBName} — ${params.topic.sideBStance}

ПОЛНАЯ СТЕНОГРАММА БАТЛА (${params.messages.length} реплик):
${transcript}

Вынеси свой независимый вердикт в формате JSON.`;

  const { text: raw, usage } = await callLLM(
    env,
    [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
    {
      model: judgeModel,
      temperature: 0.45,
      maxTokens: 460,
      jsonMode: true,
      thinkingLevel: "LOW",
    }
  );

  const parsed = extractJsonObject<Partial<JudgeVerdict>>(raw) ?? {};

  const scoreA = clamp(parsed.scoreA, 1, 100, 75);
  const scoreB = clamp(parsed.scoreB, 1, 100, 75);
  let winner: "A" | "B" | "DRAW" =
    parsed.winner === "A" || parsed.winner === "B" || parsed.winner === "DRAW"
      ? parsed.winner
      : scoreA > scoreB
        ? "A"
        : scoreB > scoreA
          ? "B"
          : "DRAW";

  if (winner === "A" && scoreB > scoreA) winner = "B";
  if (winner === "B" && scoreA > scoreB) winner = "A";

  return {
    verdict: {
      judgeIndex: profile.index,
      judgeName: profile.name,
      judgeRole: profile.role,
      winner,
      scoreA,
      scoreB,
      convictionA: clamp(parsed.convictionA, 1, 10, Math.max(1, Math.round(scoreA / 10))),
      convictionB: clamp(parsed.convictionB, 1, 10, Math.max(1, Math.round(scoreB / 10))),
      truenessA: clamp(parsed.truenessA, 1, 10, Math.max(1, Math.round(scoreA / 10))),
      truenessB: clamp(parsed.truenessB, 1, 10, Math.max(1, Math.round(scoreB / 10))),
      summary:
        typeof parsed.summary === "string" && parsed.summary.trim().length > 5
          ? parsed.summary.trim().slice(0, 700)
          : "Оба оппонента держали плотный темп, но перевес оказался за более последовательной аргументацией.",
      bestMoment:
        typeof parsed.bestMoment === "string" && parsed.bestMoment.trim().length > 3
          ? parsed.bestMoment.trim().slice(0, 300)
          : "Ключевой перелом произошёл в середине полемики.",
      createdAt: Date.now(),
    },
    usage,
  };
}
