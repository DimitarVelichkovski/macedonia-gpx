/// <reference types="@cloudflare/workers-types" />

interface Env {
  ADMIN_DB: D1Database;
  GITHUB_OAUTH_CLIENT_ID: string;
  GITHUB_OAUTH_CLIENT_SECRET: string;
  GITHUB_OAUTH_REDIRECT_URL: string;
  PRIVATE_TRAILS_R2?: R2Bucket;
}
