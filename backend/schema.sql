CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'student',
  status TEXT NOT NULL DEFAULT 'approved',
  status_updated_at INTEGER,
  status_updated_by TEXT,
  google_sub TEXT,
  chosen_track_id TEXT,
  student_number TEXT,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_student_number ON users(student_number) WHERE student_number IS NOT NULL;
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  device_key TEXT,
  last_seen_at INTEGER
);
CREATE TABLE IF NOT EXISTS enrollments (
  user_id TEXT NOT NULL REFERENCES users(id),
  track_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, track_id)
);
CREATE TABLE IF NOT EXISTS videos (
  id TEXT PRIMARY KEY,
  track_id TEXT NOT NULL,
  title TEXT NOT NULL,
  r2_key TEXT NOT NULL UNIQUE,
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'uploading',
  youtube_id TEXT,
  description TEXT,
  is_free INTEGER NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0,
  cover_key TEXT,
  uploaded_by TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS stream_tokens (
  token_hash TEXT PRIMARY KEY,
  video_id TEXT NOT NULL REFERENCES videos(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  expires_at INTEGER NOT NULL,
  session_hash TEXT,
  client_hash TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_sub ON users(google_sub) WHERE google_sub IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_users_status_created ON users(status, created_at);

CREATE TABLE IF NOT EXISTS chosen_tracks (
  user_id TEXT NOT NULL REFERENCES users(id), track_id TEXT NOT NULL,
  created_at INTEGER NOT NULL, PRIMARY KEY (user_id, track_id)
);
CREATE TABLE IF NOT EXISTS access_grants (
  user_id TEXT NOT NULL REFERENCES users(id), track_id TEXT NOT NULL,
  granted_by TEXT, granted_at INTEGER NOT NULL,
  revoked_by TEXT, revoked_at INTEGER,
  PRIMARY KEY (user_id, track_id)
);
CREATE TABLE IF NOT EXISTS access_audit (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, track_id TEXT NOT NULL,
  action TEXT NOT NULL, actor_id TEXT, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_access_audit_user ON access_audit(user_id, created_at);

CREATE TABLE IF NOT EXISTS staff_invites (
  token_hash TEXT PRIMARY KEY, role TEXT NOT NULL, created_by TEXT,
  email TEXT, expires_at INTEGER NOT NULL, used_at INTEGER, created_at INTEGER NOT NULL
);

-- عدّادات حد محاولات المصادقة (مفاتيح مُجزّأة، بلا بريد/شبكة خام)
CREATE TABLE IF NOT EXISTS auth_attempts (
  key_hash TEXT PRIMARY KEY, failures INTEGER NOT NULL,
  window_started_at INTEGER NOT NULL, locked_until INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

-- إضافات الأمان (ensureSchema يضيفها للقواعد القائمة أيضًا)
-- student_number في جدول users أعلاه (ensureSchema يضيفه للقديمة)
CREATE TABLE IF NOT EXISTS schema_meta (
  key TEXT PRIMARY KEY, value TEXT, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY, actor_id TEXT, action TEXT NOT NULL,
  target_type TEXT, target_id TEXT, detail TEXT, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_log_created ON audit_log(created_at);
CREATE TABLE IF NOT EXISTS teacher_tracks (
  user_id TEXT NOT NULL REFERENCES users(id), track_id TEXT NOT NULL,
  granted_by TEXT, created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, track_id)
);
