import { jsonResponse, parseCookies, safeEqual, type AdminUser } from "../_shared.ts";

const SESSION_COOKIE = "macedonia_admin_session";
const OAUTH_STATE_COOKIE = "macedonia_oauth_state";
const SESSION_SECONDS = 8 * 60 * 60;
const STATE_SECONDS = 5 * 60;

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

function redirect(request: Request, location: string, headers?: HeadersInit): Response {
  const responseHeaders = new Headers(headers);
  responseHeaders.set("Location", location);
  responseHeaders.set("Cache-Control", "private, no-store");
  return new Response(null, { status: 302, headers: responseHeaders });
}

function githubRedirectUrl(env: Env): URL | null {
  try {
    const url = new URL(env.GITHUB_OAUTH_REDIRECT_URL);
    if (url.pathname !== "/api/auth/callback" || url.search || url.hash || url.username || url.password) return null;
    if (url.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(url.hostname)) return null;
    return url;
  } catch {
    return null;
  }
}

export async function getSession(request: Request, env: Env): Promise<AdminUser | null> {
  const token = parseCookies(request.headers.get("Cookie")).get(SESSION_COOKIE);
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const row = await env.ADMIN_DB.prepare(
    `SELECT users.login, users.role
       FROM sessions JOIN users ON users.login = sessions.github_login
      WHERE sessions.token_hash = ? AND sessions.expires_at > ? AND users.active = 1`,
  ).bind(await hashToken(token), Math.floor(Date.now() / 1000)).first<SessionRow>();
  return row ? { login: row.login, role: row.role } : null;
}

async function beginOAuth(request: Request, env: Env): Promise<Response> {
  const callback = githubRedirectUrl(env);
  if (!env.GITHUB_OAUTH_CLIENT_ID || !callback) {
    return jsonResponse({ error: "GitHub sign-in is not configured." }, 503);
  }
  const state = randomToken();
  const authorize = new URL("https://github.com/login/oauth/authorize");
  authorize.searchParams.set("client_id", env.GITHUB_OAUTH_CLIENT_ID);
  authorize.searchParams.set("redirect_uri", callback.href);
  authorize.searchParams.set("scope", "read:user");
  authorize.searchParams.set("state", state);
  const headers = new Headers();
  headers.append("Set-Cookie", cookie(request, OAUTH_STATE_COOKIE, state, STATE_SECONDS, "/api/auth/callback"));
  return redirect(request, authorize.href, headers);
}

async function finishOAuth(request: Request, env: Env): Promise<Response> {
  const requestUrl = new URL(request.url);
  const code = requestUrl.searchParams.get("code");
  const receivedState = requestUrl.searchParams.get("state");
  const savedState = parseCookies(request.headers.get("Cookie")).get(OAUTH_STATE_COOKIE);
  const stateCookie = cookie(request, OAUTH_STATE_COOKIE, "", 0, "/api/auth/callback");
  if (!code || code.length > 1024 || !receivedState || !savedState || !safeEqual(receivedState, savedState)) {
    return jsonResponse({ error: "GitHub sign-in could not be verified." }, 400, { "Set-Cookie": stateCookie });
  }

  const callback = githubRedirectUrl(env);
  if (!callback || !env.GITHUB_OAUTH_CLIENT_ID || !env.GITHUB_OAUTH_CLIENT_SECRET) {
    return jsonResponse({ error: "GitHub sign-in is not configured." }, 503, { "Set-Cookie": stateCookie });
  }

  const tokenResponse = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: env.GITHUB_OAUTH_CLIENT_ID,
      client_secret: env.GITHUB_OAUTH_CLIENT_SECRET,
      code,
      redirect_uri: callback.href,
    }),
  });
  if (!tokenResponse.ok) {
    return jsonResponse({ error: "GitHub sign-in could not be completed." }, 502, { "Set-Cookie": stateCookie });
  }
  const tokenPayload: unknown = await tokenResponse.json().catch(() => null);
  const accessToken = typeof tokenPayload === "object" && tokenPayload !== null && "access_token" in tokenPayload
    ? tokenPayload.access_token
    : null;
  if (typeof accessToken !== "string" || accessToken.length < 1 || accessToken.length > 4096) {
    return jsonResponse({ error: "GitHub sign-in could not be completed." }, 502, { "Set-Cookie": stateCookie });
  }

  const profileResponse = await fetch("https://api.github.com/user", {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${accessToken}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "Macedonia-GPX-admin",
    },
  });
  if (!profileResponse.ok) {
    return jsonResponse({ error: "GitHub identity could not be verified." }, 502, { "Set-Cookie": stateCookie });
  }
  const profile: unknown = await profileResponse.json().catch(() => null);
  const login = typeof profile === "object" && profile !== null && "login" in profile
    ? profile.login
    : null;
  if (typeof login !== "string" || !/^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i.test(login)) {
    return jsonResponse({ error: "GitHub identity could not be verified." }, 502, { "Set-Cookie": stateCookie });
  }

  const user = await env.ADMIN_DB.prepare(
    "SELECT login, role FROM users WHERE login = ? COLLATE NOCASE AND active = 1",
  ).bind(login).first<SessionRow>();
  if (!user) {
    return redirect(request, "/admin/?login=not-authorized", { "Set-Cookie": stateCookie });
  }

  const sessionToken = randomToken();
  const expiresAt = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  const tokenHash = await hashToken(sessionToken);
  await env.ADMIN_DB.batch([
    env.ADMIN_DB.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(Math.floor(Date.now() / 1000)),
    env.ADMIN_DB.prepare("INSERT INTO sessions (token_hash, github_login, expires_at) VALUES (?, ?, ?)")
      .bind(tokenHash, user.login, expiresAt),
  ]);
  const headers = new Headers();
  headers.append("Set-Cookie", stateCookie);
  headers.append("Set-Cookie", cookie(request, SESSION_COOKIE, sessionToken, SESSION_SECONDS));
  return redirect(request, "/admin/", headers);
}

export async function handleAuthRequest(request: Request, env: Env): Promise<Response | null> {
  const path = new URL(request.url).pathname.replace(/\/+$/, "") || "/";
  if (path === "/api/auth/login" && request.method === "GET") return beginOAuth(request, env);
  if (path === "/api/auth/callback" && request.method === "GET") return finishOAuth(request, env);
  if (path === "/api/auth/session" && request.method === "GET") {
    const user = await getSession(request, env);
    return user ? jsonResponse({ user }) : jsonResponse({ error: "Authentication required." }, 401);
  }
  if (path === "/api/auth/logout" && request.method === "POST") {
    if (request.headers.get("Origin") !== new URL(request.url).origin) {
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
