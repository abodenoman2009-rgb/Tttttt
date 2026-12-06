// In-memory database mock replacing better-sqlite3 for AI Studio Web runtime.
// Preserves all queries and relational semantics in memory per process.

const nowSql = (offsetMs = 0) => new Date(Date.now() + offsetMs).toISOString().replace('T', ' ').slice(0, 19);

const state = {
  seq: {
    users: 0,
    topics: 0,
    words: 0,
    xp_events: 0,
    lesson_attempts: 0,
    video_clips: 0,
    video_lines: 0,
    password_resets: 0,
  },
  users: [],
  topics: [],
  words: [],
  progress: [],
  saved_words: [],
  xp_events: [],
  user_word_reviews: [],
  lesson_attempts: [],
  video_clips: [],
  video_lines: [],
  password_resets: [],
  lastChanges: 0,
};

function normalizeSql(sql) {
  return sql.replace(/\s+/g, ' ').trim();
}

function sortByOrdId(a, b) {
  return (a.ord - b.ord) || (a.id - b.id);
}

const tableColumns = {
  users: ['id', 'email', 'password_hash', 'name', 'xp', 'streak', 'last_active', 'created_at', 'level', 'daily_goal', 'role', 'voice_gender', 'voice_speed', 'voice_accent', 'google_id', 'auth_provider'],
  words: ['id', 'topic_id', 'en', 'ar', 'def_ar', 'emoji', 'sent_en', 'sent_ar', 'ord', 'audio_url'],
  topics: ['id', 'key', 'title', 'emoji', 'level', 'ord', 'objective', 'is_published'],
};

const db = {
  pragma() {},
  exec() {},
  close() {},
  transaction(fn) {
    return (...args) => fn(...args);
  },
  prepare(rawSql) {
    const sql = normalizeSql(rawSql);

    const run = (...args) => {
      state.lastChanges = 0;

      if (sql.startsWith('INSERT INTO topics(')) {
        const [key, title, emoji, level, ord, objective] = args;
        if (state.topics.some(t => t.key === key)) {
          const err = new Error('UNIQUE constraint failed: topics.key');
          err.code = 'SQLITE_CONSTRAINT_UNIQUE';
          throw err;
        }
        const id = ++state.seq.topics;
        state.topics.push({ id, key, title, emoji: emoji || '📘', level: level || 'A1', ord: ord || 0, objective: objective || null, is_published: 1 });
        state.lastChanges = 1;
        return { changes: 1, lastInsertRowid: id };
      }

      if (sql.startsWith('INSERT INTO words(')) {
        const [topic_id, en, ar, def_ar, emoji, sent_en, sent_ar, ord, audio_url] = args;
        const id = ++state.seq.words;
        state.words.push({ id, topic_id, en, ar, def_ar: def_ar || '', emoji: emoji || '📘', sent_en: sent_en || '', sent_ar: sent_ar || '', ord: ord || 0, audio_url: audio_url || null });
        state.lastChanges = 1;
        return { changes: 1, lastInsertRowid: id };
      }

      if (sql.startsWith('INSERT INTO users(')) {
        const [email, password_hash, name, level, daily_goal, google_id, auth_provider] = args;
        if (state.users.some(u => u.email === email || (google_id && u.google_id === google_id))) {
          const err = new Error('UNIQUE constraint failed: users.email');
          err.code = 'SQLITE_CONSTRAINT_UNIQUE';
          throw err;
        }
        const id = ++state.seq.users;
        state.users.push({
          id,
          email,
          password_hash: password_hash || null,
          name,
          xp: 0,
          streak: 0,
          last_active: null,
          created_at: nowSql(),
          level: level || 'A1',
          daily_goal: daily_goal ?? 10,
          role: 'user',
          voice_gender: 'female',
          voice_speed: 1.0,
          voice_accent: 'en-US',
          google_id: google_id || null,
          auth_provider: auth_provider || 'local',
        });
        state.lastChanges = 1;
        return { changes: 1, lastInsertRowid: id };
      }

      if (sql.startsWith('UPDATE users SET google_id=')) {
        const [google_id, auth_provider, name, id] = args;
        const user = state.users.find(u => u.id === id);
        if (!user) return { changes: 0 };
        if (google_id) user.google_id = google_id;
        if (auth_provider) user.auth_provider = auth_provider;
        if ((!user.name || !user.name.trim()) && name) user.name = name;
        state.lastChanges = 1;
        return { changes: 1 };
      }

      if (sql === 'UPDATE users SET password_hash=? WHERE id=?') {
        const [password_hash, id] = args;
        const user = state.users.find(u => u.id === id);
        if (!user) return { changes: 0 };
        user.password_hash = password_hash;
        if (user.auth_provider === 'google') user.auth_provider = 'both';
        state.lastChanges = 1;
        return { changes: 1 };
      }

      if (sql.startsWith('INSERT INTO password_resets(')) {
        const [user_id, token_hash, expires_at] = args;
        const id = ++state.seq.password_resets;
        state.password_resets.push({ id, user_id, token_hash, expires_at, used_at: null, created_at: nowSql() });
        state.lastChanges = 1;
        return { changes: 1, lastInsertRowid: id };
      }

      if (sql === 'UPDATE password_resets SET used_at=CURRENT_TIMESTAMP WHERE id=?') {
        const [id] = args;
        const rec = state.password_resets.find(r => r.id === id);
        if (!rec) return { changes: 0 };
        rec.used_at = nowSql();
        state.lastChanges = 1;
        return { changes: 1 };
      }

      if (sql.startsWith('UPDATE users SET level=COALESCE(?,level)')) {
        const [level, dailyGoal, name, voiceGender, voiceSpeed, voiceAccent, id] = args.length >= 7 ? args : [args[0], args[1], args[2], null, null, null, args[3]];
        const user = state.users.find(u => u.id === id);
        if (!user) return { changes: 0 };
        if (level !== null && level !== undefined) user.level = level;
        if (dailyGoal !== null && dailyGoal !== undefined) user.daily_goal = dailyGoal;
        if (name !== null && name !== undefined) user.name = name;
        if (voiceGender !== null && voiceGender !== undefined) user.voice_gender = voiceGender;
        if (voiceSpeed !== null && voiceSpeed !== undefined) user.voice_speed = voiceSpeed;
        if (voiceAccent !== null && voiceAccent !== undefined) user.voice_accent = voiceAccent;
        state.lastChanges = 1;
        return { changes: 1 };
      }

      if (sql.startsWith('INSERT OR IGNORE INTO lesson_attempts(')) {
        const [user_id, topic_id, completed_date, attempt_key, score] = args;
        const exists = state.lesson_attempts.some(a => a.user_id === user_id && a.topic_id === topic_id && a.completed_date === completed_date);
        if (exists) {
          state.lastChanges = 0;
          return { changes: 0 };
        }
        const id = ++state.seq.lesson_attempts;
        state.lesson_attempts.push({ id, user_id, topic_id, completed_date, attempt_key, score, created_at: nowSql() });
        state.lastChanges = 1;
        return { changes: 1, lastInsertRowid: id };
      }

      if (sql.startsWith('INSERT INTO progress(')) {
        const [user_id, topic_id] = args;
        const existing = state.progress.find(p => p.user_id === user_id && p.topic_id === topic_id);
        if (existing) {
          existing.stars = Math.max(existing.stars, 3);
          existing.completed_at = nowSql();
        } else {
          state.progress.push({ user_id, topic_id, stars: 3, completed_at: nowSql() });
        }
        state.lastChanges = 1;
        return { changes: 1 };
      }

      if (sql.startsWith('INSERT INTO xp_events(')) {
        const [user_id, amount, source] = args;
        const id = ++state.seq.xp_events;
        state.xp_events.push({ id, user_id, amount, source, created_at: nowSql() });
        state.lastChanges = 1;
        return { changes: 1, lastInsertRowid: id };
      }

      if (sql.startsWith('UPDATE users SET xp=xp+?')) {
        const [awarded, streak, last_active, id] = args;
        const user = state.users.find(u => u.id === id);
        if (!user) return { changes: 0 };
        user.xp += Number(awarded) || 0;
        user.streak = streak;
        user.last_active = last_active;
        state.lastChanges = 1;
        return { changes: 1 };
      }

      if (sql.startsWith('INSERT OR IGNORE INTO saved_words(')) {
        const [user_id, word_id] = args;
        if (!state.saved_words.some(s => s.user_id === user_id && s.word_id === word_id)) {
          state.saved_words.push({ user_id, word_id, created_at: nowSql() });
          state.lastChanges = 1;
          return { changes: 1 };
        }
        return { changes: 0 };
      }

      if (sql.startsWith('DELETE FROM saved_words WHERE user_id=? AND word_id=?')) {
        const [user_id, word_id] = args;
        const before = state.saved_words.length;
        state.saved_words = state.saved_words.filter(s => !(s.user_id === user_id && s.word_id === word_id));
        const changes = before - state.saved_words.length;
        state.lastChanges = changes;
        return { changes };
      }

      if (sql.startsWith('INSERT INTO user_word_reviews(')) {
        const [user_id, word_id, correct_count, wrong_count, interval_step, mastery, due_at] = args;
        const existing = state.user_word_reviews.find(r => r.user_id === user_id && r.word_id === word_id);
        const ts = nowSql();
        if (existing) {
          existing.correct_count = correct_count;
          existing.wrong_count = wrong_count;
          existing.interval_step = interval_step;
          existing.mastery = mastery;
          existing.last_reviewed_at = ts;
          existing.due_at = due_at;
        } else {
          state.user_word_reviews.push({ user_id, word_id, correct_count, wrong_count, interval_step, mastery, last_reviewed_at: ts, due_at });
        }
        state.lastChanges = 1;
        return { changes: 1 };
      }

      if (sql.startsWith('UPDATE topics SET title=COALESCE(?,title)')) {
        const [title, emoji, level, objective, ord, is_published, id] = args;
        const topic = state.topics.find(t => t.id === id);
        if (!topic) return { changes: 0 };
        if (title !== null && title !== undefined) topic.title = title;
        if (emoji !== null && emoji !== undefined) topic.emoji = emoji;
        if (level !== null && level !== undefined) topic.level = level;
        if (objective !== null && objective !== undefined) topic.objective = objective;
        if (ord !== null && ord !== undefined) topic.ord = ord;
        if (is_published !== null && is_published !== undefined) topic.is_published = is_published;
        state.lastChanges = 1;
        return { changes: 1 };
      }

      if (sql.startsWith('UPDATE words SET ar=?,def_ar=?')) {
        const [ar, def_ar, emoji, sent_en, sent_ar, audio_url, id] = args;
        const word = state.words.find(w => w.id === id);
        if (!word) return { changes: 0 };
        word.ar = ar;
        word.def_ar = def_ar;
        word.emoji = emoji;
        word.sent_en = sent_en;
        word.sent_ar = sent_ar;
        word.audio_url = audio_url;
        state.lastChanges = 1;
        return { changes: 1 };
      }

      if (sql.startsWith('UPDATE topics SET is_published=0 WHERE key=?')) {
        const [key] = args;
        const topic = state.topics.find(t => t.key === key);
        if (!topic) return { changes: 0 };
        topic.is_published = 0;
        state.lastChanges = 1;
        return { changes: 1 };
      }

      if (sql.startsWith('INSERT INTO video_clips(')) {
        const [topic_id, title, source, url, license, duration_seconds, start_seconds, end_seconds, level, words_json, default_speed, is_published] = args;
        const id = ++state.seq.video_clips;
        const ts = nowSql();
        state.video_clips.push({ id, topic_id, title, source, url, license, duration_seconds, start_seconds, end_seconds, level, words_json, default_speed, is_published, created_at: ts, updated_at: ts });
        state.lastChanges = 1;
        return { changes: 1, lastInsertRowid: id };
      }

      if (sql.startsWith('INSERT INTO video_lines(')) {
        const [clip_id, line_order, start_seconds, end_seconds, text_en, text_ar, target_word] = args;
        const id = ++state.seq.video_lines;
        state.video_lines.push({ id, clip_id, line_order, start_seconds, end_seconds, text_en, text_ar, target_word });
        state.lastChanges = 1;
        return { changes: 1, lastInsertRowid: id };
      }

      if (sql.startsWith('UPDATE video_clips SET topic_id=?')) {
        const [topic_id, title, source, url, license, duration_seconds, start_seconds, end_seconds, level, words_json, default_speed, is_published, id] = args;
        const clip = state.video_clips.find(v => v.id === id);
        if (!clip) return { changes: 0 };
        Object.assign(clip, { topic_id, title, source, url, license, duration_seconds, start_seconds, end_seconds, level, words_json, default_speed, is_published, updated_at: nowSql() });
        state.lastChanges = 1;
        return { changes: 1 };
      }

      if (sql.startsWith('DELETE FROM video_lines WHERE clip_id=?')) {
        const [clip_id] = args;
        const before = state.video_lines.length;
        state.video_lines = state.video_lines.filter(l => l.clip_id !== clip_id);
        const changes = before - state.video_lines.length;
        state.lastChanges = changes;
        return { changes };
      }

      if (sql.startsWith('DELETE FROM video_clips WHERE id=?')) {
        const [id] = args;
        const before = state.video_clips.length;
        state.video_clips = state.video_clips.filter(v => v.id !== id);
        state.video_lines = state.video_lines.filter(l => l.clip_id !== id);
        const changes = before - state.video_clips.length;
        state.lastChanges = changes;
        return { changes };
      }

      return { changes: 0 };
    };

    const all = (...args) => {
      if (sql.startsWith('PRAGMA table_info(')) {
        const table = sql.slice('PRAGMA table_info('.length, -1);
        return (tableColumns[table] || []).map(name => ({ name }));
      }

      if (sql === 'SELECT * FROM topics WHERE is_published=1 ORDER BY ord,id') {
        return state.topics.filter(t => t.is_published === 1).sort(sortByOrdId).map(t => ({ ...t }));
      }

      if (sql === 'SELECT * FROM topics ORDER BY ord,id') {
        return [...state.topics].sort(sortByOrdId).map(t => ({ ...t }));
      }

      if (sql === 'SELECT key,title,level,emoji,objective FROM topics WHERE is_published=1 ORDER BY ord,id') {
        return state.topics.filter(t => t.is_published === 1).sort(sortByOrdId).map(({ key, title, level, emoji, objective }) => ({ key, title, level, emoji, objective }));
      }

      if (sql === 'SELECT topic_id,id,en,ar,def_ar,emoji,sent_en,sent_ar,audio_url FROM words ORDER BY ord,id') {
        return [...state.words].sort(sortByOrdId).map(({ topic_id, id, en, ar, def_ar, emoji, sent_en, sent_ar, audio_url }) => ({ topic_id, id, en, ar, def_ar, emoji, sent_en, sent_ar, audio_url }));
      }

      if (sql === 'SELECT id,en,ar,def_ar,emoji,sent_en,sent_ar,audio_url FROM words WHERE topic_id=? ORDER BY ord,id') {
        const [topicId] = args;
        return state.words.filter(w => w.topic_id === topicId).sort(sortByOrdId).map(({ id, en, ar, def_ar, emoji, sent_en, sent_ar, audio_url }) => ({ id, en, ar, def_ar, emoji, sent_en, sent_ar, audio_url }));
      }

      if (sql === 'SELECT t.key,p.stars FROM progress p JOIN topics t ON t.id=p.topic_id WHERE p.user_id=?') {
        const [uid] = args;
        return state.progress
          .filter(p => p.user_id === uid)
          .map(p => {
            const t = state.topics.find(x => x.id === p.topic_id);
            return t ? { key: t.key, stars: p.stars } : null;
          })
          .filter(Boolean);
      }

      if (sql === 'SELECT w.en,w.ar,w.def_ar,w.emoji,w.sent_en,w.sent_ar FROM saved_words sw JOIN words w ON w.id=sw.word_id WHERE sw.user_id=? ORDER BY sw.created_at DESC') {
        const [uid] = args;
        return state.saved_words
          .filter(s => s.user_id === uid)
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
          .map(s => {
            const w = state.words.find(x => x.id === s.word_id);
            return w ? { en: w.en, ar: w.ar, def_ar: w.def_ar, emoji: w.emoji, sent_en: w.sent_en, sent_ar: w.sent_ar } : null;
          })
          .filter(Boolean);
      }

      if (sql === 'SELECT w.en,w.ar FROM saved_words sw JOIN words w ON w.id=sw.word_id WHERE sw.user_id=? ORDER BY sw.created_at DESC') {
        const [uid] = args;
        return state.saved_words
          .filter(s => s.user_id === uid)
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
          .map(s => {
            const w = state.words.find(x => x.id === s.word_id);
            return w ? { en: w.en, ar: w.ar } : null;
          })
          .filter(Boolean);
      }

      if (sql.startsWith('SELECT w.id,w.en,w.ar,w.def_ar,w.emoji,w.sent_en,w.sent_ar,r.correct_count,r.wrong_count,r.mastery,r.due_at FROM user_word_reviews r')) {
        const [uid] = args;
        const now = nowSql();
        return state.user_word_reviews
          .filter(r => r.user_id === uid && r.due_at <= now)
          .sort((a, b) => a.due_at.localeCompare(b.due_at))
          .slice(0, 100)
          .map(r => {
            const w = state.words.find(x => x.id === r.word_id);
            return w ? { id: w.id, en: w.en, ar: w.ar, def_ar: w.def_ar, emoji: w.emoji, sent_en: w.sent_en, sent_ar: w.sent_ar, correct_count: r.correct_count, wrong_count: r.wrong_count, mastery: r.mastery, due_at: r.due_at } : null;
          })
          .filter(Boolean);
      }

      if (sql.startsWith('SELECT u.name,SUM(x.amount) xp FROM xp_events x')) {
        const weekAgo = nowSql(-7 * 86400000);
        const totals = new Map();
        for (const ev of state.xp_events) {
          if (ev.created_at >= weekAgo) {
            totals.set(ev.user_id, (totals.get(ev.user_id) || 0) + (Number(ev.amount) || 0));
          }
        }
        return [...totals.entries()]
          .map(([uid, xp]) => {
            const u = state.users.find(x => x.id === uid);
            return u ? { name: u.name, xp } : null;
          })
          .filter(Boolean)
          .sort((a, b) => b.xp - a.xp)
          .slice(0, 20);
      }

      if (sql === 'SELECT v.* FROM video_clips v WHERE v.is_published=1 AND v.topic_id=(SELECT id FROM topics WHERE key=?) ORDER BY v.id DESC') {
        const [topicKey] = args;
        const topic = state.topics.find(t => t.key === topicKey);
        if (!topic) return [];
        return state.video_clips.filter(v => v.is_published === 1 && v.topic_id === topic.id).sort((a, b) => b.id - a.id).map(v => ({ ...v }));
      }

      if (sql === 'SELECT v.* FROM video_clips v WHERE v.is_published=1 ORDER BY v.id DESC LIMIT 50') {
        return state.video_clips.filter(v => v.is_published === 1).sort((a, b) => b.id - a.id).slice(0, 50).map(v => ({ ...v }));
      }

      if (sql === 'SELECT * FROM video_clips ORDER BY id DESC') {
        return [...state.video_clips].sort((a, b) => b.id - a.id).map(v => ({ ...v }));
      }

      if (sql === 'SELECT id,line_order AS ord,start_seconds AS start,end_seconds AS end,text_en AS en,text_ar AS ar,target_word AS target FROM video_lines WHERE clip_id=? ORDER BY line_order') {
        const [clipId] = args;
        return state.video_lines
          .filter(l => l.clip_id === clipId)
          .sort((a, b) => a.line_order - b.line_order)
          .map(l => ({ id: l.id, ord: l.line_order, start: l.start_seconds, end: l.end_seconds, en: l.text_en, ar: l.text_ar, target: l.target_word }));
      }

      return [];
    };

    const get = (...args) => {
      if (sql === 'SELECT COALESCE(MAX(ord),-1)+1 AS n FROM topics') {
        const maxOrd = state.topics.reduce((m, t) => Math.max(m, t.ord), -1);
        return { n: maxOrd + 1 };
      }

      if (sql === 'SELECT 1 FROM topics WHERE key=?') {
        const [key] = args;
        return state.topics.some(t => t.key === key) ? { '1': 1 } : undefined;
      }

      if (sql === 'SELECT 1 FROM users WHERE id=?') {
        const [id] = args;
        return state.users.some(u => u.id === id) ? { '1': 1 } : undefined;
      }

      if (sql === 'SELECT id,password_hash,auth_provider FROM users WHERE email=?') {
        const [email] = args;
        const u = state.users.find(x => x.email === email);
        return u ? { id: u.id, password_hash: u.password_hash, auth_provider: u.auth_provider || 'local' } : undefined;
      }

      if (sql === 'SELECT id,password_hash FROM users WHERE email=?') {
        const [email] = args;
        const u = state.users.find(x => x.email === email);
        return u ? { id: u.id, password_hash: u.password_hash } : undefined;
      }

      if (sql === 'SELECT id,email,name,password_hash,google_id,auth_provider FROM users WHERE google_id=?') {
        const [gid] = args;
        const u = state.users.find(x => x.google_id === gid);
        return u ? { id: u.id, email: u.email, name: u.name, password_hash: u.password_hash, google_id: u.google_id, auth_provider: u.auth_provider || 'local' } : undefined;
      }

      if (sql === 'SELECT id,email,name,password_hash,google_id,auth_provider FROM users WHERE email=?') {
        const [email] = args;
        const u = state.users.find(x => x.email === email);
        return u ? { id: u.id, email: u.email, name: u.name, password_hash: u.password_hash, google_id: u.google_id, auth_provider: u.auth_provider || 'local' } : undefined;
      }

      if (sql === 'SELECT id,user_id,expires_at,used_at FROM password_resets WHERE token_hash=?') {
        const [tokenHash] = args;
        const r = state.password_resets.find(x => x.token_hash === tokenHash);
        return r ? { id: r.id, user_id: r.user_id, expires_at: r.expires_at, used_at: r.used_at } : undefined;
      }

      if (sql === 'SELECT level FROM users WHERE id=?') {
        const [id] = args;
        const u = state.users.find(x => x.id === id);
        return u ? { level: u.level } : undefined;
      }

      if (sql === 'SELECT name,xp,streak,last_active,level,daily_goal,role,voice_gender,voice_speed,voice_accent FROM users WHERE id=?') {
        const [id] = args;
        const u = state.users.find(x => x.id === id);
        return u ? {
          name: u.name,
          xp: u.xp,
          streak: u.streak,
          last_active: u.last_active,
          level: u.level,
          daily_goal: u.daily_goal,
          role: u.role,
          voice_gender: u.voice_gender || 'female',
          voice_speed: u.voice_speed ?? 1.0,
          voice_accent: u.voice_accent || 'en-US',
        } : undefined;
      }

      if (sql === 'SELECT name,xp,streak,last_active,level,daily_goal,role FROM users WHERE id=?') {
        const [id] = args;
        const u = state.users.find(x => x.id === id);
        return u ? { name: u.name, xp: u.xp, streak: u.streak, last_active: u.last_active, level: u.level, daily_goal: u.daily_goal, role: u.role } : undefined;
      }

      if (sql === 'SELECT xp,streak,last_active FROM users WHERE id=?') {
        const [id] = args;
        const u = state.users.find(x => x.id === id);
        return u ? { xp: u.xp, streak: u.streak, last_active: u.last_active } : undefined;
      }

      if (sql === 'SELECT xp,streak FROM users WHERE id=?') {
        const [id] = args;
        const u = state.users.find(x => x.id === id);
        return u ? { xp: u.xp, streak: u.streak } : undefined;
      }

      if (sql === "SELECT COUNT(*) AS n FROM user_word_reviews WHERE user_id=? AND due_at<=datetime('now')") {
        const [uid] = args;
        const now = nowSql();
        return { n: state.user_word_reviews.filter(r => r.user_id === uid && r.due_at <= now).length };
      }

      if (sql === 'SELECT COUNT(DISTINCT word_id) AS n FROM user_word_reviews WHERE user_id=? AND mastery>=0.6') {
        const [uid] = args;
        return { n: new Set(state.user_word_reviews.filter(r => r.user_id === uid && r.mastery >= 0.6).map(r => r.word_id)).size };
      }

      if (sql === 'SELECT COUNT(*) AS n FROM lesson_attempts WHERE user_id=?') {
        const [uid] = args;
        return { n: state.lesson_attempts.filter(a => a.user_id === uid).length };
      }

      if (sql === 'SELECT COUNT(*) AS n FROM lesson_attempts WHERE user_id=? AND completed_date=?') {
        const [uid, day] = args;
        return { n: state.lesson_attempts.filter(a => a.user_id === uid && a.completed_date === day).length };
      }

      if (sql === 'SELECT id FROM topics WHERE key=? AND is_published=1') {
        const [key] = args;
        const t = state.topics.find(x => x.key === key && x.is_published === 1);
        return t ? { id: t.id } : undefined;
      }

      if (sql === 'SELECT id FROM topics WHERE key=?') {
        const [key] = args;
        const t = state.topics.find(x => x.key === key);
        return t ? { id: t.id } : undefined;
      }

      if (sql === 'SELECT COUNT(*) AS n FROM words WHERE topic_id=?') {
        const [topicId] = args;
        return { n: state.words.filter(w => w.topic_id === topicId).length };
      }

      if (sql === 'SELECT changes() AS n') {
        return { n: state.lastChanges };
      }

      if (sql === 'SELECT id FROM words WHERE en=? COLLATE NOCASE ORDER BY id LIMIT 1') {
        const [en] = args;
        const needle = String(en).toLowerCase();
        const w = state.words.filter(x => x.en.toLowerCase() === needle).sort((a, b) => a.id - b.id)[0];
        return w ? { id: w.id } : undefined;
      }

      if (sql === 'SELECT id FROM words WHERE topic_id=? AND en=? COLLATE NOCASE') {
        const [topicId, en] = args;
        const needle = String(en).toLowerCase();
        const w = state.words.find(x => x.topic_id === topicId && x.en.toLowerCase() === needle);
        return w ? { id: w.id } : undefined;
      }

      if (sql === 'SELECT 1 FROM words WHERE id=?') {
        const [id] = args;
        return state.words.some(w => w.id === id) ? { '1': 1 } : undefined;
      }

      if (sql === 'SELECT interval_step,correct_count,wrong_count FROM user_word_reviews WHERE user_id=? AND word_id=?') {
        const [uid, wordId] = args;
        const r = state.user_word_reviews.find(x => x.user_id === uid && x.word_id === wordId);
        return r ? { interval_step: r.interval_step, correct_count: r.correct_count, wrong_count: r.wrong_count } : undefined;
      }

      if (sql === 'SELECT id FROM video_clips WHERE id=?') {
        const [id] = args;
        const v = state.video_clips.find(x => x.id === id);
        return v ? { id: v.id } : undefined;
      }

      if (sql === 'SELECT COUNT(*) n FROM users') return { n: state.users.length };
      if (sql === 'SELECT COUNT(*) n FROM lesson_attempts') return { n: state.lesson_attempts.length };
      if (sql === 'SELECT COUNT(*) n FROM topics WHERE is_published=1') return { n: state.topics.filter(t => t.is_published === 1).length };
      if (sql === 'SELECT COUNT(*) n FROM video_clips WHERE is_published=1') return { n: state.video_clips.filter(v => v.is_published === 1).length };

      return undefined;
    };

    return { run, get, all };
  },
};

module.exports = db;
