import { DurableObject } from "cloudflare:workers";
import {
  addUsage,
  createEmptyUsage,
  generateBattleTurn,
  generateDebateTopic,
  generateJudgeVerdict,
  getEngineInfo,
  pingLLM,
} from "./llm";
import type {
  AiHealthStatus,
  ArenaMeta,
  ArenaSnapshot,
  BattleMessage,
  CornerSide,
  CornerSlot,
  Env,
  JudgeVerdict,
  PublicCornerSlot,
  UserProfile,
} from "./types";

const MAX_ROUNDS = 10;
const MAX_TURNS = MAX_ROUNDS * 2; // 20 turns total (10 per AI)
const MAX_PROMPT_LENGTH = 1000;
const PROMPT_DURATION_MS = 60_000; // 60 seconds simultaneous speed-prompting
const PROMPT_GRACE_MS = 1_500; // grace window for client auto-submit at 0.0s
const TURN_PACE_MIN_MS = 4_500; // minimum reading pause between turns
const TURN_PACE_MAX_MS = 9_500; // cap for longer turns
const JUDGE_PACE_MS = 4_500; // dramatic reading pause between independent judges

function computeReadingPaceMs(text: string): number {
  return Math.min(TURN_PACE_MAX_MS, Math.max(TURN_PACE_MIN_MS, Math.round(text.length * 11)));
}
const LOBBY_IDLE_TIMEOUT_MS = 15 * 60 * 1000; // 15 min idle lobby cleanup

function createIdleMeta(env: Env): ArenaMeta {
  return {
    battleId: crypto.randomUUID(),
    phase: "IDLE",
    cornerA: null,
    cornerB: null,
    topic: null,
    promptStartedAt: null,
    promptDeadlineAt: null,
    startedAt: null,
    finishedAt: null,
    currentTurn: 0,
    maxRounds: MAX_ROUNDS,
    maxTurns: MAX_TURNS,
    thinkingSide: null,
    judgingIndex: null,
    winner: null,
    votesA: 0,
    votesB: 0,
    votesDraw: 0,
    errorMessage: null,
    retryCount: 0,
    usage: createEmptyUsage(env),
    aiHealth: {
      status: "unknown",
      model: getEngineInfo(env).model,
      latencyMs: null,
      checkedAt: null,
      error: null,
    },
    updatedAt: Date.now(),
  };
}

function toPublicSlot(slot: CornerSlot | null, revealPrompt: boolean): PublicCornerSlot | null {
  if (!slot) return null;
  return {
    userId: slot.userId,
    nickname: slot.nickname,
    aiName: slot.aiName,
    wins: slot.wins,
    losses: slot.losses,
    draws: slot.draws,
    prompt: revealPrompt ? slot.prompt : null,
    promptLength: slot.promptLength,
    promptSubmitted: slot.promptSubmitted,
    joinedAt: slot.joinedAt,
  };
}

export class BattleArena extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS arena_kv (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS arena_messages (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          turn INTEGER NOT NULL UNIQUE,
          round INTEGER NOT NULL,
          side TEXT NOT NULL,
          speaker_name TEXT NOT NULL,
          content TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS arena_judges (
          judge_index INTEGER PRIMARY KEY,
          verdict_json TEXT NOT NULL
        );
      `);
    });
  }

  private getMeta(): ArenaMeta {
    const row = this.ctx.storage.sql
      .exec<{ value: string }>(`SELECT value FROM arena_kv WHERE key = 'meta' LIMIT 1`)
      .toArray()[0];
    if (!row) {
      const initial = createIdleMeta(this.env);
      this.saveMeta(initial);
      return initial;
    }
    try {
      const parsed = JSON.parse(row.value) as ArenaMeta;
      if (!parsed.usage) parsed.usage = createEmptyUsage(this.env);
      return parsed;
    } catch {
      const reset = createIdleMeta(this.env);
      this.saveMeta(reset);
      return reset;
    }
  }

  private saveMeta(meta: ArenaMeta): void {
    meta.updatedAt = Date.now();
    this.ctx.storage.sql.exec(
      `INSERT OR REPLACE INTO arena_kv (key, value) VALUES ('meta', ?)`,
      JSON.stringify(meta)
    );
  }

  private getMessages(): BattleMessage[] {
    return this.ctx.storage.sql
      .exec<{
        id: number;
        turn: number;
        round: number;
        side: CornerSide;
        speaker_name: string;
        content: string;
        created_at: number;
      }>(`SELECT id, turn, round, side, speaker_name, content, created_at FROM arena_messages ORDER BY turn ASC`)
      .toArray()
      .map((r) => ({
        id: r.id,
        turn: r.turn,
        round: r.round,
        side: r.side,
        speakerName: r.speaker_name,
        content: r.content,
        createdAt: r.created_at,
      }));
  }

  private getJudges(): JudgeVerdict[] {
    return this.ctx.storage.sql
      .exec<{ judge_index: number; verdict_json: string }>(
        `SELECT judge_index, verdict_json FROM arena_judges ORDER BY judge_index ASC`
      )
      .toArray()
      .map((r) => JSON.parse(r.verdict_json) as JudgeVerdict);
  }

  private clearBattleTables(): void {
    this.ctx.storage.sql.exec(`DELETE FROM arena_messages`);
    this.ctx.storage.sql.exec(`DELETE FROM arena_judges`);
  }

  private buildSnapshot(viewerUserId?: string): ArenaSnapshot {
    const meta = this.getMeta();
    const revealPrompts = meta.phase === "FINISHED" || meta.phase === "ERROR";
    const messages = this.getMessages();
    const judges = this.getJudges();
    const spectators = this.ctx.getWebSockets().length;

    let myPrompt: string | undefined;
    if (viewerUserId) {
      if (meta.cornerA?.userId === viewerUserId) myPrompt = meta.cornerA.prompt;
      else if (meta.cornerB?.userId === viewerUserId) myPrompt = meta.cornerB.prompt;
    }

    const engine = getEngineInfo(this.env);
    const usage =
      meta.phase === "IDLE" && meta.usage.totalCalls === 0
        ? createEmptyUsage(this.env)
        : meta.usage;
    const aiHealth: AiHealthStatus = meta.aiHealth ?? {
      status: "unknown",
      model: engine.model,
      latencyMs: null,
      checkedAt: null,
      error: null,
    };
    const effectiveMaxRounds = meta.phase === "IDLE" || meta.phase === "LOBBY" ? MAX_ROUNDS : meta.maxRounds;
    const effectiveMaxTurns = meta.phase === "IDLE" || meta.phase === "LOBBY" ? MAX_TURNS : meta.maxTurns;

    return {
      battleId: meta.battleId,
      phase: meta.phase,
      cornerA: toPublicSlot(meta.cornerA, revealPrompts),
      cornerB: toPublicSlot(meta.cornerB, revealPrompts),
      topic: meta.topic,
      promptStartedAt: meta.promptStartedAt,
      promptDeadlineAt: meta.promptDeadlineAt,
      promptDurationMs: PROMPT_DURATION_MS,
      startedAt: meta.startedAt,
      finishedAt: meta.finishedAt,
      currentTurn: meta.currentTurn,
      currentRound: meta.currentTurn > 0 ? Math.ceil(meta.currentTurn / 2) : 0,
      maxRounds: effectiveMaxRounds,
      maxTurns: effectiveMaxTurns,
      thinkingSide: meta.thinkingSide,
      judgingIndex: meta.judgingIndex,
      winner: meta.winner,
      votesA: meta.votesA,
      votesB: meta.votesB,
      votesDraw: meta.votesDraw,
      errorMessage: meta.errorMessage,
      messages,
      judges,
      spectators,
      engine,
      aiHealth,
      usage,
      serverNow: Date.now(),
      myPrompt,
    };
  }

  private broadcast(payload: unknown): void {
    const encoded = JSON.stringify(payload);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(encoded);
      } catch {
        // Ignore broken sockets; runtime cleans them up
      }
    }
  }

  private broadcastState(): void {
    this.broadcast({
      type: "snapshot",
      data: this.buildSnapshot(),
    });
  }

  private broadcastSpectators(): void {
    this.broadcast({
      type: "spectators",
      count: this.ctx.getWebSockets().length,
    });
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    // WebSocket live stream upgrade
    if (path === "/ws") {
      if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
        return new Response("Expected WebSocket upgrade", { status: 426 });
      }
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      const userId = url.searchParams.get("uid") || "";
      this.ctx.acceptWebSocket(server, userId ? [`u:${userId}`] : []);

      // Send initial full snapshot to the newly connected client
      try {
        server.send(
          JSON.stringify({
            type: "snapshot",
            data: this.buildSnapshot(userId || undefined),
          })
        );
      } catch {
        // ignore
      }
      this.broadcastSpectators();

      return new Response(null, { status: 101, webSocket: client });
    }

    if (path === "/state" && request.method === "GET") {
      const uid = url.searchParams.get("uid") || undefined;
      return Response.json(this.buildSnapshot(uid));
    }

    if (path === "/join" && request.method === "POST") {
      const body = (await request.json()) as {
        user: UserProfile;
        side: CornerSide;
        aiName?: string;
      };
      return this.handleJoin(body.user, body.side, body.aiName);
    }

    if (path === "/leave" && request.method === "POST") {
      const body = (await request.json()) as { userId: string };
      return this.handleLeave(body.userId);
    }

    if (path === "/prompt" && request.method === "POST") {
      const body = (await request.json()) as {
        userId: string;
        prompt: string;
        aiName?: string;
        finalize?: boolean;
      };
      return this.handlePrompt(body.userId, body.prompt ?? "", body.aiName, Boolean(body.finalize));
    }

    if (path === "/reset" && request.method === "POST") {
      const body = (await request.json()) as { userId: string; force?: boolean };
      return this.handleReset(body.userId, Boolean(body.force));
    }

    if (path === "/health/ai" && request.method === "POST") {
      return this.handleAiHealthCheck();
    }

    return new Response("Not found", { status: 404 });
  }

  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
    if (typeof message !== "string") return;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(message) as Record<string, unknown>;
    } catch {
      return;
    }

    if (parsed.type === "ping") {
      try {
        ws.send(JSON.stringify({ type: "pong", serverNow: Date.now() }));
      } catch {
        // ignore
      }
      return;
    }

    // Live draft auto-sync during the 15-second speed-prompting window
    if (parsed.type === "draft") {
      const tags = this.ctx.getTags(ws);
      const userTag = tags.find((t) => t.startsWith("u:"));
      if (!userTag) return;
      const userId = userTag.slice(2);
      const text = typeof parsed.text === "string" ? parsed.text.slice(0, MAX_PROMPT_LENGTH) : "";
      const aiNameRaw = typeof parsed.aiName === "string" ? parsed.aiName.trim().slice(0, 28) : "";

      const meta = this.getMeta();
      if (meta.phase !== "PROMPTING") return;
      if (meta.promptDeadlineAt && Date.now() > meta.promptDeadlineAt + PROMPT_GRACE_MS) return;

      let side: CornerSide | null = null;
      if (meta.cornerA?.userId === userId && !meta.cornerA.promptSubmitted) {
        meta.cornerA.prompt = text;
        meta.cornerA.promptLength = text.length;
        if (aiNameRaw.length >= 2) meta.cornerA.aiName = aiNameRaw;
        side = "A";
      } else if (meta.cornerB?.userId === userId && !meta.cornerB.promptSubmitted) {
        meta.cornerB.prompt = text;
        meta.cornerB.promptLength = text.length;
        if (aiNameRaw.length >= 2) meta.cornerB.aiName = aiNameRaw;
        side = "B";
      }

      if (side) {
        this.saveMeta(meta);
        this.broadcast({
          type: "draft_progress",
          side,
          promptLength: text.length,
          aiName: side === "A" ? meta.cornerA?.aiName : meta.cornerB?.aiName,
        });
      }
    }
  }

  webSocketClose(): void {
    this.broadcastSpectators();
  }

  webSocketError(): void {
    this.broadcastSpectators();
  }

  private async handleJoin(
    user: UserProfile,
    side: CornerSide,
    rawAiName?: string
  ): Promise<Response> {
    if (side !== "A" && side !== "B") {
      return Response.json({ error: "Неверный угол" }, { status: 400 });
    }

    const meta = this.getMeta();
    if (meta.phase !== "IDLE" && meta.phase !== "LOBBY") {
      return Response.json(
        { error: "На арене уже идёт батл. Дождитесь его окончания — один батл за раз!" },
        { status: 409 }
      );
    }

    if (meta.cornerA?.userId === user.id || meta.cornerB?.userId === user.id) {
      return Response.json(
        { error: "Вы уже заняли один из углов. Для второго угла нужен второй участник." },
        { status: 409 }
      );
    }

    if (side === "A" && meta.cornerA) {
      return Response.json({ error: "Угол A уже занят" }, { status: 409 });
    }
    if (side === "B" && meta.cornerB) {
      return Response.json({ error: "Угол B уже занят" }, { status: 409 });
    }

    const cleanedAiName = (rawAiName ?? "")
      .replace(/[\r\n\t]+/g, " ")
      .trim()
      .slice(0, 28);

    const slot: CornerSlot = {
      userId: user.id,
      nickname: user.nickname,
      aiName: cleanedAiName.length >= 2 ? cleanedAiName : `AI • ${user.nickname}`,
      wins: user.wins,
      losses: user.losses,
      draws: user.draws,
      prompt: "",
      promptLength: 0,
      promptSubmitted: false,
      joinedAt: Date.now(),
    };

    if (side === "A") meta.cornerA = slot;
    else meta.cornerB = slot;

    if (meta.cornerA && meta.cornerB) {
      // Both players connected! Immediately generate the genius debate topic
      this.clearBattleTables();
      meta.battleId = crypto.randomUUID();
      meta.phase = "TOPIC_GENERATING";
      meta.topic = null;
      meta.promptStartedAt = null;
      meta.promptDeadlineAt = null;
      meta.currentTurn = 0;
      meta.maxRounds = MAX_ROUNDS;
      meta.maxTurns = MAX_TURNS;
      meta.thinkingSide = null;
      meta.judgingIndex = null;
      meta.winner = null;
      meta.votesA = 0;
      meta.votesB = 0;
      meta.votesDraw = 0;
      meta.errorMessage = null;
      meta.retryCount = 0;
      meta.usage = createEmptyUsage(this.env);
      this.saveMeta(meta);
      await this.ctx.storage.setAlarm(Date.now() + 250);
    } else {
      meta.phase = "LOBBY";
      this.saveMeta(meta);
      await this.ctx.storage.setAlarm(Date.now() + LOBBY_IDLE_TIMEOUT_MS);
    }

    this.broadcastState();
    return Response.json({ ok: true, state: this.buildSnapshot(user.id) });
  }

  private async handleLeave(userId: string): Promise<Response> {
    const meta = this.getMeta();
    if (meta.phase !== "LOBBY") {
      return Response.json({ error: "Покинуть угол можно только до старта раунда" }, { status: 409 });
    }

    if (meta.cornerA?.userId === userId) meta.cornerA = null;
    else if (meta.cornerB?.userId === userId) meta.cornerB = null;
    else return Response.json({ error: "Вы не занимаете угол" }, { status: 400 });

    if (!meta.cornerA && !meta.cornerB) {
      meta.phase = "IDLE";
      await this.ctx.storage.deleteAlarm();
    }

    this.saveMeta(meta);
    this.broadcastState();
    return Response.json({ ok: true, state: this.buildSnapshot(userId) });
  }

  private async handlePrompt(
    userId: string,
    rawPrompt: string,
    rawAiName: string | undefined,
    finalize: boolean
  ): Promise<Response> {
    const meta = this.getMeta();
    if (meta.phase !== "PROMPTING") {
      return Response.json(
        { error: "Приём промптов сейчас закрыт" },
        { status: 409 }
      );
    }

    if (meta.promptDeadlineAt && Date.now() > meta.promptDeadlineAt + PROMPT_GRACE_MS) {
      return Response.json({ error: "60 секунд истекли — промпты зафиксированы!" }, { status: 409 });
    }

    const prompt = rawPrompt.slice(0, MAX_PROMPT_LENGTH);
    const cleanedAiName = (rawAiName ?? "").replace(/[\r\n\t]+/g, " ").trim().slice(0, 28);

    let slot: CornerSlot | null = null;
    if (meta.cornerA?.userId === userId) slot = meta.cornerA;
    else if (meta.cornerB?.userId === userId) slot = meta.cornerB;
    else return Response.json({ error: "Вы не участник этого батла" }, { status: 403 });

    if (!slot.promptSubmitted) {
      slot.prompt = prompt;
      slot.promptLength = prompt.length;
      if (cleanedAiName.length >= 2) slot.aiName = cleanedAiName;
      if (finalize) slot.promptSubmitted = true;
    }

    if (meta.cornerA?.promptSubmitted && meta.cornerB?.promptSubmitted) {
      await this.startFighting(meta);
    } else {
      this.saveMeta(meta);
      this.broadcastState();
    }

    return Response.json({ ok: true, state: this.buildSnapshot(userId) });
  }

  private async startFighting(meta: ArenaMeta): Promise<void> {
    if (meta.cornerA) {
      meta.cornerA.prompt = meta.cornerA.prompt.trim().slice(0, MAX_PROMPT_LENGTH);
      meta.cornerA.promptLength = meta.cornerA.prompt.length;
      meta.cornerA.promptSubmitted = true;
    }
    if (meta.cornerB) {
      meta.cornerB.prompt = meta.cornerB.prompt.trim().slice(0, MAX_PROMPT_LENGTH);
      meta.cornerB.promptLength = meta.cornerB.prompt.length;
      meta.cornerB.promptSubmitted = true;
    }

    meta.phase = "FIGHTING";
    meta.startedAt = Date.now();
    meta.currentTurn = 0;
    meta.thinkingSide = "A";
    meta.retryCount = 0;
    this.saveMeta(meta);
    this.broadcastState();
    await this.ctx.storage.setAlarm(Date.now() + 900);
  }

  private async handleReset(userId: string, force: boolean): Promise<Response> {
    const meta = this.getMeta();
    const isParticipant =
      meta.cornerA?.userId === userId || meta.cornerB?.userId === userId;

    const canReset =
      meta.phase === "FINISHED" ||
      meta.phase === "ERROR" ||
      (force && isParticipant);

    if (!canReset) {
      return Response.json(
        { error: "Сбросить арену можно после завершения батла или участником текущего боя" },
        { status: 403 }
      );
    }

    await this.ctx.storage.deleteAlarm();
    this.clearBattleTables();
    const fresh = createIdleMeta(this.env);
    if (meta.aiHealth) fresh.aiHealth = meta.aiHealth;
    this.saveMeta(fresh);
    this.broadcastState();
    return Response.json({ ok: true, state: this.buildSnapshot(userId) });
  }

  private async handleAiHealthCheck(): Promise<Response> {
    const meta = this.getMeta();
    const now = Date.now();
    // Reuse fresh result within 12 seconds to avoid redundant LLM calls
    if (meta.aiHealth?.checkedAt && now - meta.aiHealth.checkedAt < 12_000) {
      return Response.json({ aiHealth: meta.aiHealth, cached: true });
    }
    const health = await pingLLM(this.env);
    const latest = this.getMeta();
    latest.aiHealth = health;
    this.saveMeta(latest);
    this.broadcast({ type: "ai_health", aiHealth: health });
    return Response.json({ aiHealth: health, cached: false });
  }

  private recordHealthyCall(meta: ArenaMeta, usedModel?: string, latencyMs?: number): void {
    const info = getEngineInfo(this.env);
    const actualModel = usedModel || info.model;
    const degraded = !info.isFallback && actualModel !== info.model;
    meta.aiHealth = {
      status: degraded ? "degraded" : "ok",
      model: actualModel,
      latencyMs: latencyMs ?? null,
      checkedAt: Date.now(),
      error: degraded ? `Failover на ${actualModel} (${info.model} перегружена)` : null,
    };
  }

  async alarm(): Promise<void> {
    const meta = this.getMeta();

    try {
      if (meta.phase === "LOBBY") {
        // Clear abandoned single-player lobby after timeout
        if (Date.now() - meta.updatedAt >= LOBBY_IDLE_TIMEOUT_MS - 1000) {
          this.clearBattleTables();
          this.saveMeta(createIdleMeta(this.env));
          this.broadcastState();
        }
        return;
      }

      if (meta.phase === "TOPIC_GENERATING") {
        const { topic, usage: topicUsage } = await generateDebateTopic(this.env);
        const now = Date.now();
        meta.topic = topic;
        meta.phase = "PROMPTING";
        meta.promptStartedAt = now;
        meta.promptDeadlineAt = now + PROMPT_DURATION_MS;
        meta.retryCount = 0;
        addUsage(meta.usage, "topic", topicUsage);
        if (topicUsage.inputTokens > 0 || topicUsage.outputTokens > 0) {
          this.recordHealthyCall(meta, topicUsage.model, topicUsage.latencyMs);
        }
        this.saveMeta(meta);
        this.broadcastState();
        // Wait 15s + short grace window for client auto-submit at 0.0s
        await this.ctx.storage.setAlarm(meta.promptDeadlineAt + PROMPT_GRACE_MS);
        return;
      }

      if (meta.phase === "PROMPTING") {
        // 60 seconds expired — lock in whatever both fighters typed and launch Round 1!
        await this.startFighting(meta);
        return;
      }

      if (meta.phase === "FIGHTING") {
        if (!meta.cornerA || !meta.cornerB || !meta.topic) {
          this.failArena(meta, "Некорректное состояние батла.");
          return;
        }

        const nextTurn = meta.currentTurn + 1;
        if (nextTurn > meta.maxTurns) {
          meta.phase = "JUDGING";
          meta.thinkingSide = null;
          meta.judgingIndex = 1;
          meta.retryCount = 0;
          this.saveMeta(meta);
          this.broadcastState();
          await this.ctx.storage.setAlarm(Date.now() + 1_200);
          return;
        }

        const side: CornerSide = nextTurn % 2 === 1 ? "A" : "B";
        const round = Math.ceil(nextTurn / 2);
        const activeCorner = side === "A" ? meta.cornerA : meta.cornerB;
        const oppCorner = side === "A" ? meta.cornerB : meta.cornerA;

        meta.thinkingSide = side;
        this.saveMeta(meta);
        this.broadcast({
          type: "thinking",
          side,
          round,
          turn: nextTurn,
        });

        const history = this.getMessages();
        const { text, usage: turnUsage } = await generateBattleTurn(this.env, {
          side,
          round,
          maxRounds: meta.maxRounds,
          turn: nextTurn,
          topic: meta.topic,
          ownName: activeCorner.aiName,
          opponentName: oppCorner.aiName,
          userPrompt: activeCorner.prompt,
          history,
        });

        // Re-check meta in case battle was manually aborted during LLM call
        const latest = this.getMeta();
        if (latest.battleId !== meta.battleId || latest.phase !== "FIGHTING") return;

        addUsage(latest.usage, "debaters", turnUsage);
        this.recordHealthyCall(latest, turnUsage.model, turnUsage.latencyMs);

        const now = Date.now();
        const inserted = this.ctx.storage.sql
          .exec<{ id: number }>(
            `INSERT OR REPLACE INTO arena_messages (turn, round, side, speaker_name, content, created_at)
             VALUES (?, ?, ?, ?, ?, ?) RETURNING id`,
            nextTurn,
            round,
            side,
            activeCorner.aiName,
            text,
            now
          )
          .one();

        const msg: BattleMessage = {
          id: inserted.id,
          turn: nextTurn,
          round,
          side,
          speakerName: activeCorner.aiName,
          content: text,
          createdAt: now,
        };

        latest.currentTurn = nextTurn;
        latest.thinkingSide = null;
        latest.retryCount = 0;

        if (nextTurn >= latest.maxTurns) {
          latest.phase = "JUDGING";
          latest.judgingIndex = 1;
          this.saveMeta(latest);
          this.broadcast({ type: "message", message: msg, usage: latest.usage, aiHealth: latest.aiHealth });
          this.broadcastState();
          await this.ctx.storage.setAlarm(Date.now() + JUDGE_PACE_MS);
        } else {
          this.saveMeta(latest);
          this.broadcast({
            type: "message",
            message: msg,
            currentTurn: nextTurn,
            currentRound: round,
            usage: latest.usage,
            aiHealth: latest.aiHealth,
          });
          await this.ctx.storage.setAlarm(Date.now() + computeReadingPaceMs(text));
        }
        return;
      }

      if (meta.phase === "JUDGING") {
        if (!meta.cornerA || !meta.cornerB || !meta.topic) {
          this.failArena(meta, "Некорректное состояние судейства.");
          return;
        }

        const existingJudges = this.getJudges();
        const nextJudgeIndex = existingJudges.length + 1;

        if (nextJudgeIndex > 3) {
          await this.finalizeBattle(meta, existingJudges);
          return;
        }

        meta.judgingIndex = nextJudgeIndex;
        this.saveMeta(meta);
        this.broadcast({ type: "judge_thinking", judgeIndex: nextJudgeIndex });

        const messages = this.getMessages();
        const { verdict, usage: judgeUsage } = await generateJudgeVerdict(this.env, {
          judgeIndex: nextJudgeIndex,
          topic: meta.topic,
          cornerAName: `${meta.cornerA.aiName} (${meta.cornerA.nickname})`,
          cornerBName: `${meta.cornerB.aiName} (${meta.cornerB.nickname})`,
          messages,
        });

        const latest = this.getMeta();
        if (latest.battleId !== meta.battleId || latest.phase !== "JUDGING") return;

        addUsage(latest.usage, "judges", judgeUsage);
        this.recordHealthyCall(latest, judgeUsage.model, judgeUsage.latencyMs);

        this.ctx.storage.sql.exec(
          `INSERT OR REPLACE INTO arena_judges (judge_index, verdict_json) VALUES (?, ?)`,
          verdict.judgeIndex,
          JSON.stringify(verdict)
        );
        latest.retryCount = 0;
        this.saveMeta(latest);

        this.broadcast({ type: "judge_verdict", verdict, usage: latest.usage, aiHealth: latest.aiHealth });

        const allJudges = this.getJudges();
        if (allJudges.length >= 3) {
          await this.finalizeBattle(latest, allJudges);
        } else {
          latest.judgingIndex = allJudges.length + 1;
          this.saveMeta(latest);
          await this.ctx.storage.setAlarm(Date.now() + JUDGE_PACE_MS);
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(JSON.stringify({ event: "arena_alarm_error", phase: meta.phase, error: msg }));

      const latest = this.getMeta();
      if (latest.battleId !== meta.battleId) return;

      if (latest.retryCount < 3 && (latest.phase === "FIGHTING" || latest.phase === "JUDGING" || latest.phase === "TOPIC_GENERATING")) {
        latest.retryCount += 1;
        this.saveMeta(latest);
        const backoff = 2_000 * latest.retryCount;
        await this.ctx.storage.setAlarm(Date.now() + backoff);
        return;
      }

      this.failArena(latest, `Ошибка LLM API: ${msg}`);
    }
  }

  private failArena(meta: ArenaMeta, errorMessage: string): void {
    meta.phase = "ERROR";
    meta.thinkingSide = null;
    meta.judgingIndex = null;
    meta.errorMessage = errorMessage;
    meta.aiHealth = {
      status: "error",
      model: getEngineInfo(this.env).model,
      latencyMs: null,
      checkedAt: Date.now(),
      error: errorMessage,
    };
    this.saveMeta(meta);
    this.broadcastState();
  }

  private async finalizeBattle(meta: ArenaMeta, judges: JudgeVerdict[]): Promise<void> {
    let votesA = 0;
    let votesB = 0;
    let votesDraw = 0;
    let totalScoreA = 0;
    let totalScoreB = 0;

    for (const j of judges) {
      if (j.winner === "A") votesA++;
      else if (j.winner === "B") votesB++;
      else votesDraw++;
      totalScoreA += j.scoreA;
      totalScoreB += j.scoreB;
    }

    let winner: "A" | "B" | "DRAW" = "DRAW";
    if (votesA > votesB) winner = "A";
    else if (votesB > votesA) winner = "B";
    else if (totalScoreA > totalScoreB) winner = "A";
    else if (totalScoreB > totalScoreA) winner = "B";

    meta.phase = "FINISHED";
    meta.thinkingSide = null;
    meta.judgingIndex = null;
    meta.winner = winner;
    meta.votesA = votesA;
    meta.votesB = votesB;
    meta.votesDraw = votesDraw;
    meta.finishedAt = Date.now();
    this.saveMeta(meta);

    // Archive completed battle and update player W/L/D stats in D1
    if (meta.cornerA && meta.cornerB && meta.topic) {
      const messages = this.getMessages();
      const engine = getEngineInfo(this.env);
      const now = meta.finishedAt;

      try {
        const batch: D1PreparedStatement[] = [
          this.env.DB.prepare(
            `INSERT OR REPLACE INTO battles (
              id, topic_title, topic_description,
              corner_a_user_id, corner_a_nickname, corner_a_ai_name, corner_a_prompt,
              corner_b_user_id, corner_b_nickname, corner_b_ai_name, corner_b_prompt,
              winner, votes_a, votes_b, votes_draw, total_rounds,
              messages_json, judges_json, usage_json, engine_label, started_at, finished_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            meta.battleId,
            meta.topic.title,
            meta.topic.description,
            meta.cornerA.userId,
            meta.cornerA.nickname,
            meta.cornerA.aiName,
            meta.cornerA.prompt,
            meta.cornerB.userId,
            meta.cornerB.nickname,
            meta.cornerB.aiName,
            meta.cornerB.prompt,
            winner,
            votesA,
            votesB,
            votesDraw,
            meta.maxRounds,
            JSON.stringify(messages),
            JSON.stringify(judges),
            JSON.stringify(meta.usage),
            engine.label,
            meta.startedAt ?? now,
            now
          ),
        ];

        if (winner === "A") {
          batch.push(
            this.env.DB.prepare(`UPDATE users SET wins = wins + 1, updated_at = ? WHERE id = ?`).bind(
              now,
              meta.cornerA.userId
            ),
            this.env.DB.prepare(`UPDATE users SET losses = losses + 1, updated_at = ? WHERE id = ?`).bind(
              now,
              meta.cornerB.userId
            )
          );
          meta.cornerA.wins += 1;
          meta.cornerB.losses += 1;
        } else if (winner === "B") {
          batch.push(
            this.env.DB.prepare(`UPDATE users SET losses = losses + 1, updated_at = ? WHERE id = ?`).bind(
              now,
              meta.cornerA.userId
            ),
            this.env.DB.prepare(`UPDATE users SET wins = wins + 1, updated_at = ? WHERE id = ?`).bind(
              now,
              meta.cornerB.userId
            )
          );
          meta.cornerA.losses += 1;
          meta.cornerB.wins += 1;
        } else {
          batch.push(
            this.env.DB.prepare(`UPDATE users SET draws = draws + 1, updated_at = ? WHERE id = ?`).bind(
              now,
              meta.cornerA.userId
            ),
            this.env.DB.prepare(`UPDATE users SET draws = draws + 1, updated_at = ? WHERE id = ?`).bind(
              now,
              meta.cornerB.userId
            )
          );
          meta.cornerA.draws += 1;
          meta.cornerB.draws += 1;
        }

        await this.env.DB.batch(batch);
        this.saveMeta(meta);
      } catch (archiveErr) {
        console.error(JSON.stringify({ event: "archive_battle_error", error: String(archiveErr) }));
      }
    }

    this.broadcastState();
  }
}
