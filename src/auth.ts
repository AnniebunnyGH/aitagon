import type { Env, UserProfile } from "./types";

const SESSION_COOKIE = "aitagon_sid";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function normalizeEmail(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  if (email.length < 5 || email.length > 160) return null;
  if (!EMAIL_RE.test(email)) return null;
  return email;
}

export function sanitizeNickname(raw: string | undefined, email: string): string {
  const cleaned = (raw ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 24);
  if (cleaned.length >= 2) return cleaned;
  const prefix = email.split("@")[0].replace(/[^a-zA-Z0-9а-яА-ЯёЁ_.-]/g, "").slice(0, 20);
  return prefix.length >= 2 ? prefix : "MC_Player";
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

export function generateOpaqueToken(): string {
  const buf = new Uint8Array(32);
  crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

export async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return bytesToHex(new Uint8Array(hash));
}

export function parseCookie(request: Request, name: string): string | null {
  const header = request.headers.get("Cookie");
  if (!header) return null;
  const parts = header.split(";");
  for (const part of parts) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    if (key === name) {
      return decodeURIComponent(part.slice(eq + 1).trim());
    }
  }
  return null;
}

function buildSessionCookie(token: string, request: Request, maxAgeSeconds: number): string {
  const isHttps = new URL(request.url).protocol === "https:";
  const attrs = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isHttps) attrs.push("Secure");
  return attrs.join("; ");
}

interface UserRow {
  id: string;
  email: string;
  nickname: string;
  wins: number;
  losses: number;
  draws: number;
}

export async function getSessionUser(request: Request, env: Env): Promise<UserProfile | null> {
  const token = parseCookie(request, SESSION_COOKIE);
  if (!token || token.length < 16) return null;

  const tokenHash = await sha256Hex(token);
  const now = Date.now();
  const row = await env.DB.prepare(
    `SELECT u.id, u.email, u.nickname, u.wins, u.losses, u.draws
     FROM sessions s
     INNER JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?
     LIMIT 1`
  )
    .bind(tokenHash, now)
    .first<UserRow>();

  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    nickname: row.nickname,
    wins: Number(row.wins ?? 0),
    losses: Number(row.losses ?? 0),
    draws: Number(row.draws ?? 0),
  };
}

export async function loginOrRegisterByEmail(
  request: Request,
  env: Env,
  rawEmail: string,
  rawNickname?: string
): Promise<{ user: UserProfile; setCookie: string; isNewUser: boolean }> {
  const email = normalizeEmail(rawEmail);
  if (!email) {
    throw new Error("Укажите корректный email адрес");
  }

  const now = Date.now();
  const existing = await env.DB.prepare(
    `SELECT id, email, nickname, wins, losses, draws FROM users WHERE email = ? LIMIT 1`
  )
    .bind(email)
    .first<UserRow>();

  let user: UserProfile;
  let isNewUser = false;

  if (existing) {
    const requestedNick = rawNickname?.trim();
    const nextNick =
      requestedNick && requestedNick.length >= 2
        ? sanitizeNickname(requestedNick, email)
        : existing.nickname;

    if (nextNick !== existing.nickname) {
      await env.DB.prepare(`UPDATE users SET nickname = ?, updated_at = ? WHERE id = ?`)
        .bind(nextNick, now, existing.id)
        .run();
    }

    user = {
      id: existing.id,
      email: existing.email,
      nickname: nextNick,
      wins: Number(existing.wins ?? 0),
      losses: Number(existing.losses ?? 0),
      draws: Number(existing.draws ?? 0),
    };
  } else {
    isNewUser = true;
    const id = crypto.randomUUID();
    const nickname = sanitizeNickname(rawNickname, email);
    await env.DB.prepare(
      `INSERT INTO users (id, email, nickname, wins, losses, draws, created_at, updated_at)
       VALUES (?, ?, ?, 0, 0, 0, ?, ?)`
    )
      .bind(id, email, nickname, now, now)
      .run();

    user = {
      id,
      email,
      nickname,
      wins: 0,
      losses: 0,
      draws: 0,
    };
  }

  const rawToken = generateOpaqueToken();
  const tokenHash = await sha256Hex(rawToken);
  const expiresAt = now + SESSION_TTL_MS;

  await env.DB.prepare(
    `INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)`
  )
    .bind(tokenHash, user.id, now, expiresAt)
    .run();

  const setCookie = buildSessionCookie(rawToken, request, Math.floor(SESSION_TTL_MS / 1000));
  return { user, setCookie, isNewUser };
}

export async function logoutSession(request: Request, env: Env): Promise<string> {
  const token = parseCookie(request, SESSION_COOKIE);
  if (token) {
    const tokenHash = await sha256Hex(token);
    await env.DB.prepare(`DELETE FROM sessions WHERE token_hash = ?`).bind(tokenHash).run();
  }
  return buildSessionCookie("", request, 0);
}

export async function updateNickname(
  env: Env,
  user: UserProfile,
  rawNickname: string
): Promise<UserProfile> {
  const cleaned = rawNickname.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 24);
  if (cleaned.length < 2) {
    throw new Error("Никнейм должен содержать от 2 до 24 символов");
  }
  await env.DB.prepare(`UPDATE users SET nickname = ?, updated_at = ? WHERE id = ?`)
    .bind(cleaned, Date.now(), user.id)
    .run();
  return { ...user, nickname: cleaned };
}
