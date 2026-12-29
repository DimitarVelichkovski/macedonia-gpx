import {
  isSameOriginMutation,
  jsonResponse,
  parseCookies,
  readJsonObject,
  safeEqual,
  type AdminUser,
} from "../_shared.ts";

const SESSION_COOKIE = "macedonia_admin_session";
const SESSION_SECONDS = 8 * 60 * 60;

type SessionRow = { login: string; role: "owner" | "reviewer" };

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function cookie(request: Request, name: string, value: string, maxAge: number, path = "/"): string {
  const url = new URL(request.url);
  const secure = url.protocol === "https:" || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  return `${name}=${value}; Path=${path}; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}

export async function getSession(request: Request, env: Env): Promise<AdminUser | null> {
  const token = parseCookies(request.headers.get("Cookie")).get(SESSION_COOKIE);
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const row = await env.ADMIN_DB.prepare(
    `SELECT users.login, users.role
       FROM sessions JOIN users ON users.login = sessions.github_login
      WHERE sessions.token_hash = ? AND sessions.expires_at > ?
        AND users.active = 1 AND users.role = 'owner'`,
  ).bind(await hashToken(token), Math.floor(Date.now() / 1000)).first<SessionRow>();
  return row?.role === "owner" ? { login: row.login, role: row.role } : null;
}

async function passwordLogin(request: Request, env: Env): Promise<Response> {
  if (!isSameOriginMutation(request)) {
    return jsonResponse({ error: "Same-origin request required." }, 403);
  }
  const body = await readJsonObject(request, 4 * 1024);
  if (!body || typeof body.password !== "string" || body.password.length > 256) {
    return jsonResponse({ error: "Enter the admin password." }, 400);
  }
  if (!env.ADMIN_PASSWORD || env.ADMIN_PASSWORD.length > 256) {
    return jsonResponse({ error: "The preview admin password is not configured." }, 503);
  }
  if (env.ADMIN_PASSWORD.length < 8) {
    return jsonResponse({ error: "The preview admin password must be at least 8 characters." }, 503);
  }
  if (!safeEqual(body.password, env.ADMIN_PASSWORD)) {
    return jsonResponse({ error: "Admin password is incorrect." }, 401);
  }
  const user = await env.ADMIN_DB.prepare(
    "SELECT login, role FROM users WHERE login = 'DimitarVelichkovski' AND role = 'owner' AND active = 1",
  ).first<SessionRow>();
  if (!user) return jsonResponse({ error: "Admin account is unavailable." }, 503);
  const sessionToken = randomToken();
  const expiresAt = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  const tokenHash = await hashToken(sessionToken);
  await env.ADMIN_DB.batch([
    env.ADMIN_DB.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(Math.floor(Date.now() / 1000)),
    env.ADMIN_DB.prepare("DELETE FROM sessions WHERE github_login != ?").bind(user.login),
    env.ADMIN_DB.prepare("INSERT INTO sessions (token_hash, github_login, expires_at) VALUES (?, ?, ?)")
      .bind(tokenHash, user.login, expiresAt),
  ]);
  return jsonResponse({ user }, 200, {
    "Set-Cookie": cookie(request, SESSION_COOKIE, sessionToken, SESSION_SECONDS),
  });
}

export async function handleAuthRequest(request: Request, env: Env): Promise<Response | null> {
  const path = new URL(request.url).pathname.replace(/\/+$/, "") || "/";
  if (path === "/api/auth/login" && request.method === "POST") return passwordLogin(request, env);
  if (path === "/api/auth/session" && request.method === "GET") {
    const user = await getSession(request, env);
    return user ? jsonResponse({ user }) : jsonResponse({ error: "Authentication required." }, 401);
  }
  if (path === "/api/auth/logout" && request.method === "POST") {
    if (!isSameOriginMutation(request)) {
      return jsonResponse({ error: "Same-origin request required." }, 403);
    }
    const token = parseCookies(request.headers.get("Cookie")).get(SESSION_COOKIE);
    if (token && /^[A-Za-z0-9_-]{43}$/.test(token)) {
      await env.ADMIN_DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await hashToken(token)).run();
    }
    return jsonResponse({ ok: true }, 200, {
      "Set-Cookie": cookie(request, SESSION_COOKIE, "", 0),
    });
  }
  return null;
}
