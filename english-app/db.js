const fs = require('fs');
const path = require('path');

const nowSql = (offsetMs = 0) => new Date(Date.now() + offsetMs).toISOString().replace('T', ' ').slice(0, 19);

function toPgSql(sql) {
  let idx = 0;
  let inSingle = false;
  let out = '';
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'") {
      if (inSingle && sql[i + 1] === "'") {
        out += "''";
        i++;
        continue;
      }
      inSingle = !inSingle;
      out += ch;
    } else if (ch === '?' && !inSingle) {
      out += `$${++idx}`;
    } else {
      out += ch;
    }
  }
  return out;
}

function isUniqueViolation(err) {
  if (!err) return false;
  if (err.code === '23505' || err.code === 'SQLITE_CONSTRAINT_UNIQUE') return true;
  if (err.code === 'ERR_SQLITE_ERROR' && err.errcode === 2067) return true;
  return /unique/i.test(String(err.message || ''));
}

const PG_CONNECTION = process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
const USE_PG = Boolean(PG_CONNECTION || (process.env.SQL_HOST && process.env.SQL_DB_NAME && process.env.SQL_USER));

function createSqliteBackend() {
  const { DatabaseSync } = require('node:sqlite');
  const rawTarget = process.env.DB_FILE;
  const dbPath = (!rawTarget || rawTarget === 'in-memory')
    ? (rawTarget === 'in-memory' ? ':memory:' : path.join(__dirname, 'data', 'learn-english.db'))
    : rawTarget;

  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const sqlite = new DatabaseSync(dbPath);
  if (dbPath !== ':memory:') {
    try { sqlite.exec('PRAGMA journal_mode = WAL;'); } catch (_) {}
  }
  sqlite.exec('PRAGMA foreign_keys = ON;');
  try { sqlite.exec('PRAGMA busy_timeout = 5000;'); } catch (_) {}

  let txChain = Promise.resolve();

  const makeApi = conn => ({
    engine: 'sqlite',
    dbPath,
    nowSql,
    isUniqueViolation,
    async exec(sql) {
      conn.exec(sql);
    },
    async get(sql, params = []) {
      return conn.prepare(sql).get(...params);
    },
    async all(sql, params = []) {
      return conn.prepare(sql).all(...params);
    },
    async run(sql, params = []) {
      const res = conn.prepare(sql).run(...params);
      return {
        changes: Number(res?.changes || 0),
        lastInsertRowid: Number(res?.lastInsertRowid || 0),
      };
    },
    async insert(sql, params = []) {
      const res = conn.prepare(sql).run(...params);
      return {
        changes: Number(res?.changes || 0),
        lastInsertRowid: Number(res?.lastInsertRowid || 0),
      };
    },
  });

  const base = makeApi(sqlite);

  return {
    ...base,
    async tableColumns(table) {
      const rows = sqlite.prepare(`PRAGMA table_info(${table})`).all();
      return new Set(rows.map(r => r.name));
    },
    async addColumn(table, column, declaration) {
      const cols = await this.tableColumns(table);
      if (!cols.has(column)) {
        sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${declaration}`);
      }
    },
    async transaction(fn) {
      const execTx = async () => {
        sqlite.exec('BEGIN IMMEDIATE');
        try {
          const res = await fn(base);
          sqlite.exec('COMMIT');
          return res;
        } catch (err) {
          try { sqlite.exec('ROLLBACK'); } catch (_) {}
          throw err;
        }
      };
      const runNext = txChain.then(execTx, execTx);
      txChain = runNext.catch(() => {});
      return runNext;
    },
    async initSchema() {
      const schemaSql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
      sqlite.exec(schemaSql);
      await this.addColumn('users', 'level', "TEXT NOT NULL DEFAULT 'A1'");
      await this.addColumn('users', 'daily_goal', 'INTEGER NOT NULL DEFAULT 10');
      await this.addColumn('users', 'role', "TEXT NOT NULL DEFAULT 'user'");
      await this.addColumn('users', 'voice_gender', "TEXT NOT NULL DEFAULT 'female'");
      await this.addColumn('users', 'voice_speed', 'REAL NOT NULL DEFAULT 1.0');
      await this.addColumn('users', 'voice_accent', "TEXT NOT NULL DEFAULT 'en-US'");
      await this.addColumn('users', 'google_id', 'TEXT');
      await this.addColumn('users', 'auth_provider', "TEXT NOT NULL DEFAULT 'local'");
      await this.addColumn('words', 'audio_url', 'TEXT');
      await this.addColumn('topics', 'objective', 'TEXT');
      await this.addColumn('topics', 'is_published', 'INTEGER NOT NULL DEFAULT 1');
      await this.addColumn('progress', 'score', 'INTEGER NOT NULL DEFAULT 100');

      sqlite.exec(`
        CREATE TABLE IF NOT EXISTS user_word_reviews (
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          word_id INTEGER NOT NULL REFERENCES words(id) ON DELETE CASCADE,
          correct_count INTEGER NOT NULL DEFAULT 0,
          wrong_count INTEGER NOT NULL DEFAULT 0,
          interval_step INTEGER NOT NULL DEFAULT 0,
          mastery REAL NOT NULL DEFAULT 0,
          last_reviewed_at TEXT,
          due_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (user_id, word_id)
        );
        CREATE INDEX IF NOT EXISTS idx_reviews_due ON user_word_reviews(user_id, due_at);
        CREATE TABLE IF NOT EXISTS lesson_attempts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
          completed_date TEXT NOT NULL,
          attempt_key TEXT NOT NULL,
          score INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(user_id, topic_id, completed_date)
        );
        CREATE TABLE IF NOT EXISTS video_clips (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          topic_id INTEGER REFERENCES topics(id) ON DELETE SET NULL,
          title TEXT NOT NULL,
          source TEXT NOT NULL,
          url TEXT NOT NULL,
          license TEXT NOT NULL,
          duration_seconds INTEGER,
          start_seconds INTEGER NOT NULL DEFAULT 0,
          end_seconds INTEGER,
          level TEXT NOT NULL DEFAULT 'A1',
          words_json TEXT NOT NULL DEFAULT '[]',
          default_speed REAL NOT NULL DEFAULT 1,
          is_published INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS video_lines (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          clip_id INTEGER NOT NULL REFERENCES video_clips(id) ON DELETE CASCADE,
          line_order INTEGER NOT NULL DEFAULT 0,
          start_seconds REAL,
          end_seconds REAL,
          text_en TEXT NOT NULL,
          text_ar TEXT NOT NULL,
          target_word TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_video_lines_clip ON video_lines(clip_id, line_order);
        CREATE TABLE IF NOT EXISTS password_resets (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          token_hash TEXT UNIQUE NOT NULL,
          expires_at TEXT NOT NULL,
          used_at TEXT,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS refresh_tokens (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          token_hash TEXT UNIQUE NOT NULL,
          family_id TEXT NOT NULL,
          is_persistent INTEGER NOT NULL DEFAULT 1,
          user_agent TEXT,
          expires_at TEXT NOT NULL,
          last_used_at TEXT NOT NULL,
          revoked_at TEXT,
          replaced_by_hash TEXT,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user ON refresh_tokens(user_id, revoked_at);
        CREATE INDEX IF NOT EXISTS idx_refresh_tokens_family ON refresh_tokens(family_id);
        CREATE TABLE IF NOT EXISTS user_progress_state (
          user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          current_level TEXT NOT NULL DEFAULT 'A1',
          current_tab TEXT NOT NULL DEFAULT 'learn',
          current_lesson_key TEXT,
          current_step_index INTEGER NOT NULL DEFAULT 0,
          last_completed_lesson_key TEXT,
          last_completed_score INTEGER,
          last_completed_at TEXT,
          shadow_lesson_idx INTEGER NOT NULL DEFAULT 0,
          shadow_word_idx INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
      `);
    },
    async close() {
      try { sqlite.close(); } catch (_) {}
    },
  };
}

function createPgBackend() {
  const { Pool } = require('pg');
  const poolConfig = process.env.SQL_HOST
    ? {
        host: process.env.SQL_HOST,
        user: process.env.SQL_USER,
        password: process.env.SQL_PASSWORD,
        database: process.env.SQL_DB_NAME,
        max: 10,
        connectionTimeoutMillis: 15000,
        idleTimeoutMillis: 30000,
      }
    : {
        connectionString: PG_CONNECTION,
        ssl: process.env.PGSSLMODE === 'disable'
          ? false
          : (process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false),
        max: 10,
        connectionTimeoutMillis: 15000,
        idleTimeoutMillis: 30000,
      };

  const pool = new Pool(poolConfig);
  pool.on('error', err => {
    console.error('[pg pool error]', err?.message || err);
  });

  const makeApi = runner => ({
    engine: 'postgresql',
    dbPath: 'postgresql',
    nowSql,
    isUniqueViolation,
    async exec(sql) {
      await runner.query(sql);
    },
    async get(sql, params = []) {
      const res = await runner.query(toPgSql(sql), params);
      return res.rows[0];
    },
    async all(sql, params = []) {
      const res = await runner.query(toPgSql(sql), params);
      return res.rows;
    },
    async run(sql, params = []) {
      const res = await runner.query(toPgSql(sql), params);
      return {
        changes: Number(res.rowCount || 0),
        lastInsertRowid: Number(res.rows?.[0]?.id || 0),
      };
    },
    async insert(sql, params = []) {
      const trimmed = sql.trim().replace(/;+$/, '');
      const withReturning = /\bRETURNING\b/i.test(trimmed) ? trimmed : `${trimmed} RETURNING id`;
      const res = await runner.query(toPgSql(withReturning), params);
      return {
        changes: Number(res.rowCount || 0),
        lastInsertRowid: Number(res.rows?.[0]?.id || 0),
      };
    },
  });

  const base = makeApi(pool);

  return {
    ...base,
    async tableColumns(table) {
      const res = await pool.query(
        'SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2',
        ['public', table]
      );
      return new Set(res.rows.map(r => r.column_name));
    },
    async addColumn(table, column, declaration) {
      await pool.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${column} ${declaration}`);
    },
    async transaction(fn) {
      const client = await pool.connect();
      const txApi = makeApi(client);
      try {
        await client.query('BEGIN');
        const res = await fn(txApi);
        await client.query('COMMIT');
        return res;
      } catch (err) {
        try { await client.query('ROLLBACK'); } catch (_) {}
        throw err;
      } finally {
        client.release();
      }
    },
    async initSchema() {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS users (
          id SERIAL PRIMARY KEY,
          email TEXT UNIQUE NOT NULL,
          password_hash TEXT,
          name TEXT,
          xp INTEGER NOT NULL DEFAULT 0,
          streak INTEGER NOT NULL DEFAULT 0,
          last_active TEXT,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          level TEXT NOT NULL DEFAULT 'A1',
          daily_goal INTEGER NOT NULL DEFAULT 10,
          role TEXT NOT NULL DEFAULT 'user',
          voice_gender TEXT NOT NULL DEFAULT 'female',
          voice_speed DOUBLE PRECISION NOT NULL DEFAULT 1.0,
          voice_accent TEXT NOT NULL DEFAULT 'en-US',
          google_id TEXT,
          auth_provider TEXT NOT NULL DEFAULT 'local'
        );
        CREATE TABLE IF NOT EXISTS topics (
          id SERIAL PRIMARY KEY,
          key TEXT UNIQUE NOT NULL,
          title TEXT NOT NULL,
          emoji TEXT,
          level TEXT NOT NULL DEFAULT 'A1',
          ord INTEGER NOT NULL DEFAULT 0,
          objective TEXT,
          is_published INTEGER NOT NULL DEFAULT 1
        );
        CREATE TABLE IF NOT EXISTS words (
          id SERIAL PRIMARY KEY,
          topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
          en TEXT NOT NULL,
          ar TEXT NOT NULL,
          def_ar TEXT,
          emoji TEXT,
          sent_en TEXT,
          sent_ar TEXT,
          ord INTEGER NOT NULL DEFAULT 0,
          audio_url TEXT
        );
        CREATE TABLE IF NOT EXISTS progress (
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
          stars INTEGER NOT NULL DEFAULT 0,
          score INTEGER NOT NULL DEFAULT 100,
          completed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (user_id, topic_id)
        );
        CREATE TABLE IF NOT EXISTS saved_words (
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          word_id INTEGER NOT NULL REFERENCES words(id) ON DELETE CASCADE,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (user_id, word_id)
        );
        CREATE TABLE IF NOT EXISTS xp_events (
          id SERIAL PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          amount INTEGER,
          source TEXT,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_words_topic ON words(topic_id);
        CREATE INDEX IF NOT EXISTS idx_xp_user_date ON xp_events(user_id, created_at);
        CREATE TABLE IF NOT EXISTS user_word_reviews (
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          word_id INTEGER NOT NULL REFERENCES words(id) ON DELETE CASCADE,
          correct_count INTEGER NOT NULL DEFAULT 0,
          wrong_count INTEGER NOT NULL DEFAULT 0,
          interval_step INTEGER NOT NULL DEFAULT 0,
          mastery DOUBLE PRECISION NOT NULL DEFAULT 0,
          last_reviewed_at TEXT,
          due_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (user_id, word_id)
        );
        CREATE INDEX IF NOT EXISTS idx_reviews_due ON user_word_reviews(user_id, due_at);
        CREATE TABLE IF NOT EXISTS lesson_attempts (
          id SERIAL PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
          completed_date TEXT NOT NULL,
          attempt_key TEXT NOT NULL,
          score INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(user_id, topic_id, completed_date)
        );
        CREATE TABLE IF NOT EXISTS video_clips (
          id SERIAL PRIMARY KEY,
          topic_id INTEGER REFERENCES topics(id) ON DELETE SET NULL,
          title TEXT NOT NULL,
          source TEXT NOT NULL,
          url TEXT NOT NULL,
          license TEXT NOT NULL,
          duration_seconds INTEGER,
          start_seconds INTEGER NOT NULL DEFAULT 0,
          end_seconds INTEGER,
          level TEXT NOT NULL DEFAULT 'A1',
          words_json TEXT NOT NULL DEFAULT '[]',
          default_speed DOUBLE PRECISION NOT NULL DEFAULT 1,
          is_published INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS video_lines (
          id SERIAL PRIMARY KEY,
          clip_id INTEGER NOT NULL REFERENCES video_clips(id) ON DELETE CASCADE,
          line_order INTEGER NOT NULL DEFAULT 0,
          start_seconds DOUBLE PRECISION,
          end_seconds DOUBLE PRECISION,
          text_en TEXT NOT NULL,
          text_ar TEXT NOT NULL,
          target_word TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_video_lines_clip ON video_lines(clip_id, line_order);
        CREATE TABLE IF NOT EXISTS password_resets (
          id SERIAL PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          token_hash TEXT UNIQUE NOT NULL,
          expires_at TEXT NOT NULL,
          used_at TEXT,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS refresh_tokens (
          id SERIAL PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          token_hash TEXT UNIQUE NOT NULL,
          family_id TEXT NOT NULL,
          is_persistent INTEGER NOT NULL DEFAULT 1,
          user_agent TEXT,
          expires_at TEXT NOT NULL,
          last_used_at TEXT NOT NULL,
          revoked_at TEXT,
          replaced_by_hash TEXT,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user ON refresh_tokens(user_id, revoked_at);
        CREATE INDEX IF NOT EXISTS idx_refresh_tokens_family ON refresh_tokens(family_id);
        CREATE TABLE IF NOT EXISTS user_progress_state (
          user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          current_level TEXT NOT NULL DEFAULT 'A1',
          current_tab TEXT NOT NULL DEFAULT 'learn',
          current_lesson_key TEXT,
          current_step_index INTEGER NOT NULL DEFAULT 0,
          last_completed_lesson_key TEXT,
          last_completed_score INTEGER,
          last_completed_at TEXT,
          shadow_lesson_idx INTEGER NOT NULL DEFAULT 0,
          shadow_word_idx INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
      `);
      // Additive column migrations for pre-existing PostgreSQL tables
      await this.addColumn('users', 'level', "TEXT NOT NULL DEFAULT 'A1'");
      await this.addColumn('users', 'daily_goal', 'INTEGER NOT NULL DEFAULT 10');
      await this.addColumn('users', 'role', "TEXT NOT NULL DEFAULT 'user'");
      await this.addColumn('users', 'voice_gender', "TEXT NOT NULL DEFAULT 'female'");
      await this.addColumn('users', 'voice_speed', 'DOUBLE PRECISION NOT NULL DEFAULT 1.0');
      await this.addColumn('users', 'voice_accent', "TEXT NOT NULL DEFAULT 'en-US'");
      await this.addColumn('users', 'google_id', 'TEXT');
      await this.addColumn('users', 'auth_provider', "TEXT NOT NULL DEFAULT 'local'");
      await this.addColumn('words', 'audio_url', 'TEXT');
      await this.addColumn('topics', 'objective', 'TEXT');
      await this.addColumn('topics', 'is_published', 'INTEGER NOT NULL DEFAULT 1');
      await this.addColumn('progress', 'score', 'INTEGER NOT NULL DEFAULT 100');
      await pool.query('ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL').catch(() => {});
    },
    async close() {
      try { await pool.end(); } catch (_) {}
    },
  };
}

module.exports = USE_PG ? createPgBackend() : createSqliteBackend();
