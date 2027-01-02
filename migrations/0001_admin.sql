PRAGMA foreign_keys = ON;

CREATE TABLE users (
  login TEXT PRIMARY KEY COLLATE NOCASE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'reviewer')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  invited_by TEXT REFERENCES users(login),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

INSERT INTO users (login, role, active)
VALUES ('DimitarVelichkovski', 'owner', 1);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  github_login TEXT NOT NULL COLLATE NOCASE REFERENCES users(login) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX sessions_expiry ON sessions(expires_at);

CREATE TABLE trails (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE CHECK (slug GLOB '[a-z0-9]*' AND slug NOT GLOB '*[^a-z0-9-]*'),
  name TEXT NOT NULL,
  region TEXT NOT NULL DEFAULT '',
  mountain TEXT NOT NULL DEFAULT '',
  search_key TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'needs_review'
    CHECK (status IN ('needs_review', 'approved', 'rejected', 'archived')),
  metadata_json TEXT NOT NULL CHECK (json_valid(metadata_json)),
  gpx_key TEXT,
  geojson_key TEXT,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  change_reason TEXT,
  updated_by TEXT NOT NULL COLLATE NOCASE REFERENCES users(login),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX trails_status_name ON trails(status, name COLLATE NOCASE, slug);
CREATE INDEX trails_updated ON trails(updated_at DESC, slug);

CREATE TABLE field_reviews (
  trail_id TEXT NOT NULL REFERENCES trails(id) ON DELETE CASCADE,
  field_name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('verified', 'needs_review')),
  sources_json TEXT NOT NULL CHECK (json_valid(sources_json)),
  note TEXT NOT NULL DEFAULT '',
  reviewer_login TEXT NOT NULL COLLATE NOCASE REFERENCES users(login),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  value_json TEXT NOT NULL CHECK (json_valid(value_json)),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (trail_id, field_name)
);

CREATE TABLE comments (
  id INTEGER PRIMARY KEY,
  trail_id TEXT NOT NULL REFERENCES trails(id) ON DELETE CASCADE,
  author_login TEXT NOT NULL COLLATE NOCASE REFERENCES users(login),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX comments_by_trail ON comments(trail_id, id DESC);

CREATE TABLE review_progress (
  reviewer_login TEXT PRIMARY KEY COLLATE NOCASE REFERENCES users(login) ON DELETE CASCADE,
  current_trail_id TEXT REFERENCES trails(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE trail_history (
  id INTEGER PRIMARY KEY,
  trail_id TEXT NOT NULL REFERENCES trails(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  actor_login TEXT NOT NULL COLLATE NOCASE REFERENCES users(login),
  action TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX trail_history_recent ON trail_history(trail_id, id DESC);

CREATE TRIGGER trail_update_history
AFTER UPDATE ON trails
WHEN OLD.metadata_json <> NEW.metadata_json OR OLD.status <> NEW.status
  OR OLD.gpx_key IS NOT NEW.gpx_key OR OLD.geojson_key IS NOT NEW.geojson_key
BEGIN
  INSERT INTO trail_history (
    trail_id, revision, actor_login, action, before_json, after_json, note
  ) VALUES (
    NEW.id,
    NEW.revision,
    NEW.updated_by,
    CASE
      WHEN OLD.status <> NEW.status THEN 'status_changed'
      WHEN OLD.gpx_key IS NOT NEW.gpx_key OR OLD.geojson_key IS NOT NEW.geojson_key THEN 'route_file_changed'
      ELSE 'metadata_updated'
    END,
    json_object('status', OLD.status, 'metadata', json(OLD.metadata_json),
      'has_gpx', OLD.gpx_key IS NOT NULL, 'has_geojson', OLD.geojson_key IS NOT NULL),
    json_object('status', NEW.status, 'metadata', json(NEW.metadata_json),
      'has_gpx', NEW.gpx_key IS NOT NULL, 'has_geojson', NEW.geojson_key IS NOT NULL),
    COALESCE(NEW.change_reason, '')
  );
END;

CREATE TRIGGER field_review_history
AFTER INSERT ON field_reviews
BEGIN
  INSERT INTO trail_history (trail_id, revision, actor_login, action, after_json, note)
  SELECT NEW.trail_id, t.revision, NEW.reviewer_login, 'field_review_added',
    json_object('field', NEW.field_name, 'status', NEW.status, 'sources', NEW.sources_json, 'note', NEW.note),
    NEW.note
  FROM trails AS t WHERE t.id = NEW.trail_id;
END;

CREATE TRIGGER field_review_update_history
AFTER UPDATE ON field_reviews
BEGIN
  INSERT INTO trail_history (trail_id, revision, actor_login, action, before_json, after_json, note)
  SELECT NEW.trail_id, t.revision, NEW.reviewer_login, 'field_review_updated',
    json_object('field', OLD.field_name, 'status', OLD.status, 'sources', OLD.sources_json, 'note', OLD.note),
    json_object('field', NEW.field_name, 'status', NEW.status, 'sources', NEW.sources_json, 'note', NEW.note),
    NEW.note
  FROM trails AS t WHERE t.id = NEW.trail_id;
END;

CREATE TRIGGER field_review_revision_insert
AFTER INSERT ON field_reviews
BEGIN
  UPDATE trails
     SET status = CASE WHEN status = 'approved' THEN 'needs_review' ELSE status END,
         revision = revision + 1,
         updated_by = NEW.reviewer_login,
         change_reason = 'Field review updated',
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
   WHERE id = NEW.trail_id;
END;

CREATE TRIGGER field_review_revision_update
AFTER UPDATE ON field_reviews
BEGIN
  UPDATE trails
     SET status = CASE WHEN status = 'approved' THEN 'needs_review' ELSE status END,
         revision = revision + 1,
         updated_by = NEW.reviewer_login,
         change_reason = 'Field review updated',
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
   WHERE id = NEW.trail_id;
END;

CREATE TRIGGER comment_history
AFTER INSERT ON comments
BEGIN
  INSERT INTO trail_history (trail_id, revision, actor_login, action, after_json, note)
  SELECT NEW.trail_id, t.revision, NEW.author_login, 'comment_added',
    json_object('comment_id', NEW.id, 'body', NEW.body), ''
  FROM trails AS t WHERE t.id = NEW.trail_id;
END;
