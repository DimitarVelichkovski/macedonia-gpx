/// <reference types="@cloudflare/workers-types" />

interface Env {
  ADMIN_DB: D1Database;
  ADMIN_PASSWORD: string;
  PRIVATE_TRAILS_R2?: R2Bucket;
}
