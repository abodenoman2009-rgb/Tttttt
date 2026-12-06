-- Existing tables remain the canonical base schema. Runtime migrations in server.js add columns and tables safely.
CREATE TABLE IF NOT EXISTS users(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 email TEXT UNIQUE NOT NULL,
 password_hash TEXT,
 name TEXT,
 xp INTEGER DEFAULT 0,
 streak INTEGER DEFAULT 0,
 last_active TEXT,
 created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS topics(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 key TEXT UNIQUE NOT NULL,
 title TEXT NOT NULL,
 emoji TEXT,
 level TEXT DEFAULT 'A1',
 ord INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS words(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
 en TEXT NOT NULL,
 ar TEXT NOT NULL,
 def_ar TEXT,
 emoji TEXT,
 sent_en TEXT,
 sent_ar TEXT,
 ord INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS progress(
 user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
 topic_id INTEGER REFERENCES topics(id) ON DELETE CASCADE,
 stars INTEGER DEFAULT 0,
 completed_at TEXT DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(user_id,topic_id)
);
CREATE TABLE IF NOT EXISTS saved_words(
 user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
 word_id INTEGER REFERENCES words(id) ON DELETE CASCADE,
 created_at TEXT DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(user_id,word_id)
);
CREATE TABLE IF NOT EXISTS xp_events(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
 amount INTEGER,
 source TEXT,
 created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_words_topic ON words(topic_id);
CREATE INDEX IF NOT EXISTS idx_xp_user_date ON xp_events(user_id,created_at);
