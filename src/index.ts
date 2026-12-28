import { BattleArena } from "./arena";
import { getSessionUser, loginOrRegisterByEmail, logoutSession, updateNickname } from "./auth";
import type {
  ArchivedBattleDetail,
  ArchivedBattleSummary,
  BattleMessage,
  BattleUsage,
  CornerSide,
  Env,
  JudgeVerdict,
} from "./types";
import { renderIndexHtml } from "./ui/html";
import stylesCss from "./ui/styles.css";
import appJs from "./ui/app.rawjs";

export { BattleArena };

const ARENA_STAGE_NAME = "main-stage";
const NOINDEX_HEADER = "noindex, nofollow, noarchive, nosnippet, noimageindex";

function withHeaders(res: Response, extra: Record<string, string> = {}): Response {
  const headers = new Headers(res.headers);
  headers.set("X-Robots-Tag", NOINDEX_HEADER);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
  for (const [k, v] of Object.entries(extra)) {
    headers.set(k, v);
  }
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

function jsonResponse(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return withHeaders(Response.json(data, { status }), {
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
}

interface BattleRow {
  id: string;
  topic_title: string;
  topic_description: string;
  corner_a_nickname: string;
  corner_a_ai_name: string;
  corner_a_prompt: string;
  corner_b_nickname: string;
  corner_b_ai_name: string;
  corner_b_prompt: string;
  winner: "A" | "B" | "DRAW";
  votes_a: number;
  votes_b: number;
  votes_draw: number;
  total_rounds: number;
  messages_json: string;
  judges_json: string;
  usage_json: string;
  engine_label: string;
  started_at: number;
  finished_at: number;
}

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;

    // Non-indexable robots.txt
    if (path === "/robots.txt") {
      return withHeaders(
        new Response("User-agent: *\nDisallow: /\n", {
          headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" },
        })
      );
    }

    // Frontend assets
    if (path === "/assets/styles.css" && method === "GET") {
      return withHeaders(
        new Response(stylesCss, {
          headers: { "Content-Type": "text/css; charset=utf-8", "Cache-Control": "no-cache" },
        })
      );
    }
    if (path === "/assets/app.js" && method === "GET") {
      return withHeaders(
        new Response(appJs, {
          headers: {
            "Content-Type": "application/javascript; charset=utf-8",
            "Cache-Control": "no-cache",
          },
        })
      );
    }

    // Main SPA HTML
    if (path === "/" && method === "GET") {
      return withHeaders(
        new Response(renderIndexHtml(), {
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
          },
        })
      );
    }

    // --- AUTH API ---
    if (path === "/api/auth/me" && method === "GET") {
      const user = await getSessionUser(request, env);
      return jsonResponse({ user });
    }

    if (path === "/api/auth/login" && method === "POST") {
      try {
        const body = (await request.json()) as { email?: string; nickname?: string };
        const { user, setCookie, isNewUser } = await loginOrRegisterByEmail(
          request,
          env,
          String(body.email ?? ""),
          typeof body.nickname === "string" ? body.nickname : undefined
        );
        return jsonResponse({ user, isNewUser }, 200, { "Set-Cookie": setCookie });
      } catch (err) {
        return jsonResponse(
          { error: err instanceof Error ? err.message : "Ошибка авторизации" },
          400
        );
      }
    }

    if (path === "/api/auth/logout" && method === "POST") {
      const clearCookie = await logoutSession(request, env);
      return jsonResponse({ ok: true }, 200, { "Set-Cookie": clearCookie });
    }

    if (path === "/api/auth/profile" && method === "PATCH") {
      const user = await getSessionUser(request, env);
      if (!user) return jsonResponse({ error: "Требуется вход" }, 401);
      try {
        const body = (await request.json()) as { nickname?: string };
        const updated = await updateNickname(env, user, String(body.nickname ?? ""));
        return jsonResponse({ user: updated });
      } catch (err) {
        return jsonResponse(
          { error: err instanceof Error ? err.message : "Ошибка обновления профиля" },
          400
        );
      }
    }

    // --- ARENA LIVE WEBSOCKET & CONTROL ---
    const arenaStub = env.ARENA.get(env.ARENA.idFromName(ARENA_STAGE_NAME));

    if (path === "/api/arena/ws") {
      const user = await getSessionUser(request, env);
      const doUrl = new URL("https://arena/ws");
      if (user) doUrl.searchParams.set("uid", user.id);
      return arenaStub.fetch(new Request(doUrl.toString(), request));
    }

    if (path === "/api/arena/state" && method === "GET") {
      const user = await getSessionUser(request, env);
      const doUrl = new URL("https://arena/state");
      if (user) doUrl.searchParams.set("uid", user.id);
      const res = await arenaStub.fetch(doUrl.toString());
      return withHeaders(res, { "Cache-Control": "no-store" });
    }

    if (path === "/api/health/ai" && method === "POST") {
      const res = await arenaStub.fetch("https://arena/health/ai", { method: "POST" });
      return withHeaders(res, { "Cache-Control": "no-store" });
    }

    if (path === "/api/arena/join" && method === "POST") {
      const user = await getSessionUser(request, env);
      if (!user) {
        return jsonResponse({ error: "Войдите по email, чтобы занять угол на арене" }, 401);
      }
      const body = (await request.json()) as { side?: CornerSide; aiName?: string };
      const res = await arenaStub.fetch("https://arena/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user, side: body.side, aiName: body.aiName }),
      });
      return withHeaders(res, { "Cache-Control": "no-store" });
    }

    if (path === "/api/arena/leave" && method === "POST") {
      const user = await getSessionUser(request, env);
      if (!user) return jsonResponse({ error: "Требуется вход" }, 401);
      const res = await arenaStub.fetch("https://arena/leave", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: user.id }),
      });
      return withHeaders(res, { "Cache-Control": "no-store" });
    }

    if (path === "/api/arena/prompt" && method === "POST") {
      const user = await getSessionUser(request, env);
      if (!user) return jsonResponse({ error: "Требуется вход" }, 401);
      const body = (await request.json()) as {
        prompt?: string;
        aiName?: string;
        finalize?: boolean;
      };
      const res = await arenaStub.fetch("https://arena/prompt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: user.id,
          prompt: typeof body.prompt === "string" ? body.prompt : "",
          aiName: typeof body.aiName === "string" ? body.aiName : undefined,
          finalize: Boolean(body.finalize),
        }),
      });
      return withHeaders(res, { "Cache-Control": "no-store" });
    }

    if (path === "/api/arena/reset" && method === "POST") {
      const user = await getSessionUser(request, env);
      if (!user) return jsonResponse({ error: "Требуется вход" }, 401);
      const body = (await request.json().catch(() => ({}))) as { force?: boolean };
      const res = await arenaStub.fetch("https://arena/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: user.id, force: Boolean(body.force) }),
      });
      return withHeaders(res, { "Cache-Control": "no-store" });
    }

    // --- ARCHIVE API ---
    if (path === "/api/battles" && method === "GET") {
      const rows = await env.DB.prepare(
        `SELECT id, topic_title, topic_description, corner_a_nickname, corner_a_ai_name,
                corner_b_nickname, corner_b_ai_name, winner, votes_a, votes_b, votes_draw,
                total_rounds, usage_json, engine_label, started_at, finished_at
         FROM battles
         ORDER BY finished_at DESC
         LIMIT 25`
      ).all<BattleRow>();

      const items: ArchivedBattleSummary[] = (rows.results ?? []).map((r) => {
        const parsedUsage = safeParseJson<BattleUsage | null>(r.usage_json, null);
        return {
          id: r.id,
          topicTitle: r.topic_title,
          topicDescription: r.topic_description,
          cornerANickname: r.corner_a_nickname,
          cornerAAiName: r.corner_a_ai_name,
          cornerBNickname: r.corner_b_nickname,
          cornerBAiName: r.corner_b_ai_name,
          winner: r.winner,
          votesA: Number(r.votes_a),
          votesB: Number(r.votes_b),
          votesDraw: Number(r.votes_draw),
          totalRounds: Number(r.total_rounds),
          engineLabel: r.engine_label,
          usage: parsedUsage && typeof parsedUsage.totalCostUsd === "number" ? parsedUsage : null,
          startedAt: Number(r.started_at),
          finishedAt: Number(r.finished_at),
        };
      });

      return jsonResponse({ battles: items });
    }

    if (path.startsWith("/api/battles/") && method === "GET") {
      const id = decodeURIComponent(path.slice("/api/battles/".length)).trim();
      if (!id) return jsonResponse({ error: "Invalid ID" }, 400);

      const r = await env.DB.prepare(`SELECT * FROM battles WHERE id = ? LIMIT 1`)
        .bind(id)
        .first<BattleRow>();

      if (!r) return jsonResponse({ error: "Батл не найден" }, 404);

      const parsedUsage = safeParseJson<BattleUsage | null>(r.usage_json, null);
      const detail: ArchivedBattleDetail = {
        id: r.id,
        topicTitle: r.topic_title,
        topicDescription: r.topic_description,
        cornerANickname: r.corner_a_nickname,
        cornerAAiName: r.corner_a_ai_name,
        cornerAPrompt: r.corner_a_prompt,
        cornerBNickname: r.corner_b_nickname,
        cornerBAiName: r.corner_b_ai_name,
        cornerBPrompt: r.corner_b_prompt,
        winner: r.winner,
        votesA: Number(r.votes_a),
        votesB: Number(r.votes_b),
        votesDraw: Number(r.votes_draw),
        totalRounds: Number(r.total_rounds),
        engineLabel: r.engine_label,
        usage: parsedUsage && typeof parsedUsage.totalCostUsd === "number" ? parsedUsage : null,
        messages: safeParseJson<BattleMessage[]>(r.messages_json, []),
        judges: safeParseJson<JudgeVerdict[]>(r.judges_json, []),
        startedAt: Number(r.started_at),
        finishedAt: Number(r.finished_at),
      };

      return jsonResponse({ battle: detail });
    }

    return withHeaders(new Response("Not Found", { status: 404 }));
  },
} satisfies ExportedHandler<Env>;
