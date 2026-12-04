const express = require('express');
const db = require('./db');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const DB_FILE = process.env.DB_FILE || 'in-memory';

const production = process.env.NODE_ENV === 'production';
if (production && (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32 || !process.env.ADMIN_KEY || process.env.ADMIN_KEY.length < 16)) {
  throw new Error('Production requires JWT_SECRET (32+ chars) and ADMIN_KEY (16+ chars).');
}
const SECRET = process.env.JWT_SECRET || crypto.randomBytes(48).toString('hex');
const ADMIN = process.env.ADMIN_KEY || crypto.randomBytes(24).toString('hex');
const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
const DAY_MS = 86400000;
const today = () => new Date().toISOString().slice(0, 10);

// The base schema is intentionally additive. Existing rows and database files are never reset.
db.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
function columns(table) { return new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(row => row.name)); }
function addColumn(table, column, declaration) {
  if (!columns(table).has(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${declaration}`);
}
addColumn('users', 'level', "TEXT NOT NULL DEFAULT 'A1'");
addColumn('users', 'daily_goal', 'INTEGER NOT NULL DEFAULT 10');
addColumn('users', 'role', "TEXT NOT NULL DEFAULT 'user'");
addColumn('words', 'audio_url', 'TEXT');
addColumn('topics', 'objective', 'TEXT');
addColumn('topics', 'is_published', 'INTEGER NOT NULL DEFAULT 1');

db.exec(`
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
`);

function addTopic(topic, order) {
  const insertTopic = db.prepare('INSERT INTO topics(key,title,emoji,level,ord,objective) VALUES(?,?,?,?,?,?)');
  const result = insertTopic.run(topic.key, topic.title, topic.emoji || '📘', topic.level || 'A1', order || 0, topic.objective || null);
  const insertWord = db.prepare('INSERT INTO words(topic_id,en,ar,def_ar,emoji,sent_en,sent_ar,ord,audio_url) VALUES(?,?,?,?,?,?,?,?,?)');
  (topic.words || []).forEach((word, i) => insertWord.run(result.lastInsertRowid, word[0], word[1], word[2] || '', word[3] || '📘', word[4] || '', word[5] || '', i, word[6] || null));
}
// Seed only missing topic keys. This also installs new sample levels on older databases without replacing content.
const seed = require('./seed.json');
const insertMissing = db.transaction(() => {
  let order = db.prepare('SELECT COALESCE(MAX(ord),-1)+1 AS n FROM topics').get().n;
  for (const topic of seed) {
    if (!db.prepare('SELECT 1 FROM topics WHERE key=?').get(topic.key)) addTopic(topic, order++);
  }
});
insertMissing();

app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Permissions-Policy': 'camera=(), geolocation=()' });
  next();
});
app.use(express.json({ limit: '1mb' }));
const hits = new Map();
function rateLimit(limit, windowMs) {
  return (req, res, next) => {
    const key = `${req.ip}:${req.path}`;
    const now = Date.now();
    let item = hits.get(key);
    if (!item || item.until < now) item = { count: 0, until: now + windowMs };
    item.count += 1; hits.set(key, item);
    if (item.count > limit) return res.status(429).json({ error: 'محاولات كثيرة، يرجى الانتظار ثم المحاولة مجددًا.' });
    next();
  };
}
const wrap = fn => (req, res, next) => { try { const result = fn(req, res, next); if (result && typeof result.then === 'function') result.catch(next); } catch (error) { next(error); } };
function auth(req, res, next) {
  const header = req.get('authorization') || '';
  if (!header.startsWith('Bearer ')) return res.status(401).json({ error: 'unauthorized' });
  try {
    const payload = jwt.verify(header.slice(7), SECRET);
    if (!db.prepare('SELECT 1 FROM users WHERE id=?').get(payload.uid)) return res.status(401).json({ error: 'unauthorized' });
    req.uid = payload.uid;
    next();
  } catch (_) { res.status(401).json({ error: 'unauthorized' }); }
}
function admin(req, res, next) {
  const provided = Buffer.from(req.get('x-admin-key') || '');
  const expected = Buffer.from(ADMIN);
  if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) return res.status(403).json({ error: 'forbidden' });
  next();
}
function validLevel(value) { return LEVELS.includes(value); }
function validKey(value) { return typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{1,49}$/i.test(value); }
function validateWords(words) {
  return Array.isArray(words) && words.length <= 200 && words.every(w => Array.isArray(w) && typeof w[0] === 'string' && w[0].trim() && typeof w[1] === 'string' && w[1].trim());
}
const tokenFor = id => jwt.sign({ uid: id }, SECRET, { expiresIn: '30d' });

app.get('/api/health', (req, res) => res.json({ ok: true, database: 'in-memory', timestamp: new Date().toISOString() }));
app.post('/api/register', rateLimit(10, 15 * 60 * 1000), wrap((req, res) => {
  const { email, password, name, level, dailyGoal } = req.body || {};
  const normalized = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!/^\S+@\S+\.\S+$/.test(normalized) || typeof password !== 'string' || password.length < 8 || password.length > 200) return res.status(400).json({ error: 'أدخل بريدًا صحيحًا وكلمة مرور من 8 أحرف على الأقل.' });
  if (level && !validLevel(level)) return res.status(400).json({ error: 'المستوى غير صالح.' });
  const goal = [5, 10, 15].includes(Number(dailyGoal)) ? Number(dailyGoal) : 10;
  try {
    const result = db.prepare('INSERT INTO users(email,password_hash,name,level,daily_goal) VALUES(?,?,?,?,?)').run(normalized, bcrypt.hashSync(password, 12), String(name || normalized.split('@')[0]).slice(0, 80), level || 'A1', goal);
    res.status(201).json({ token: tokenFor(result.lastInsertRowid) });
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') return res.status(409).json({ error: 'البريد مسجّل مسبقًا.' });
    throw error;
  }
}));
app.post('/api/login', rateLimit(10, 15 * 15 * 1000), wrap((req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const user = db.prepare('SELECT id,password_hash FROM users WHERE email=?').get(email);
  if (!user || !bcrypt.compareSync(password, user.password_hash)) return res.status(401).json({ error: 'بيانات الدخول غير صحيحة.' });
  res.json({ token: tokenFor(user.id) });
}));
app.post('/api/logout', auth, (req, res) => res.json({ ok: true })); // JWT is stateless; the client discards it.

app.get('/api/course', auth, wrap((req, res) => {
  const user = db.prepare('SELECT level FROM users WHERE id=?').get(req.uid);
  const levelIndex = LEVELS.indexOf(user.level || 'A1');
  const topics = {};
  const rows = db.prepare('SELECT * FROM topics WHERE is_published=1 ORDER BY ord,id').all();
  for (const topic of rows) {
    if (LEVELS.indexOf(topic.level) > levelIndex) continue;
    topics[topic.key] = { id: topic.id, t: topic.title, e: topic.emoji, level: topic.level, objective: topic.objective || '', w: db.prepare('SELECT id,en,ar,def_ar,emoji,sent_en,sent_ar,audio_url FROM words WHERE topic_id=? ORDER BY ord,id').all(topic.id).map(w => [w.en,w.ar,w.def_ar,w.emoji,w.sent_en,w.sent_ar,w.audio_url,w.id]) };
  }
  const keys = Object.keys(topics);
  const dailyKey = keys.length ? keys[Math.floor(Date.now() / DAY_MS) % keys.length] : '';
  const due = db.prepare("SELECT COUNT(*) AS n FROM user_word_reviews WHERE user_id=? AND due_at<=datetime('now')").get(req.uid).n;
  res.json({ topics, today: dailyKey, level: user.level || 'A1', dueReviews: due });
}));
app.get('/api/me', auth, wrap((req, res) => {
  const user = db.prepare('SELECT name,xp,streak,last_active,level,daily_goal,role FROM users WHERE id=?').get(req.uid);
  const y = new Date(Date.now() - DAY_MS).toISOString().slice(0, 10);
  const streak = user.last_active === today() || user.last_active === y ? user.streak : 0;
  const done = {};
  db.prepare('SELECT t.key,p.stars FROM progress p JOIN topics t ON t.id=p.topic_id WHERE p.user_id=?').all(req.uid).forEach(row => done[row.key] = row.stars);
  const saved = db.prepare('SELECT w.en,w.ar FROM saved_words sw JOIN words w ON w.id=sw.word_id WHERE sw.user_id=? ORDER BY sw.created_at DESC').all(req.uid).map(row => [row.en,row.ar]);
  const review = db.prepare('SELECT COUNT(*) AS n FROM user_word_reviews WHERE user_id=? AND due_at<=datetime(\'now\')').get(req.uid).n;
  res.json({ name:user.name,xp:user.xp,streak,done,saved,level:user.level,dailyGoal:user.daily_goal,role:user.role,dueReviews:review });
}));
app.patch('/api/me', auth, wrap((req, res) => {
  const { level, dailyGoal, name } = req.body || {};
  if (level !== undefined && !validLevel(level)) return res.status(400).json({ error: 'المستوى غير صالح.' });
  if (dailyGoal !== undefined && ![5,10,15].includes(Number(dailyGoal))) return res.status(400).json({ error: 'الهدف اليومي يجب أن يكون 5 أو 10 أو 15 دقيقة.' });
  if (name !== undefined && (typeof name !== 'string' || !name.trim() || name.length > 80)) return res.status(400).json({ error: 'الاسم غير صالح.' });
  db.prepare('UPDATE users SET level=COALESCE(?,level),daily_goal=COALESCE(?,daily_goal),name=COALESCE(?,name) WHERE id=?').run(level || null, dailyGoal === undefined ? null : Number(dailyGoal), name === undefined ? null : name.trim(), req.uid);
  res.json({ ok: true });
}));
app.get('/api/stats', auth, wrap((req, res) => {
  const words = db.prepare('SELECT COUNT(DISTINCT word_id) AS n FROM user_word_reviews WHERE user_id=? AND mastery>=0.6').get(req.uid).n;
  const lessons = db.prepare('SELECT COUNT(*) AS n FROM lesson_attempts WHERE user_id=?').get(req.uid).n;
  const todayLessons = db.prepare('SELECT COUNT(*) AS n FROM lesson_attempts WHERE user_id=? AND completed_date=?').get(req.uid,today()).n;
  res.json({ wordsLearned: words, lessonsCompleted: lessons, lessonsToday: todayLessons });
}));
app.get('/api/lessons/today', auth, wrap((req,res) => {
  const topics = db.prepare('SELECT key,title,level,emoji,objective FROM topics WHERE is_published=1 ORDER BY ord,id').all();
  const user = db.prepare('SELECT level FROM users WHERE id=?').get(req.uid);
  const eligible = topics.filter(t => LEVELS.indexOf(t.level) <= LEVELS.indexOf(user.level || 'A1'));
  const topic = eligible.length ? eligible[Math.floor(Date.now()/DAY_MS)%eligible.length] : null;
  res.json({ lesson: topic || null });
}));
app.post('/api/lessons/:key/complete', auth, wrap((req,res) => {
  const topic = db.prepare('SELECT id FROM topics WHERE key=? AND is_published=1').get(req.params.key);
  if (!topic) return res.status(404).json({ error: 'الدرس غير موجود.' });
  const attemptKey = String(req.body?.attemptId || crypto.randomUUID()).slice(0,80);
  const score = Math.max(0,Math.min(100,Number(req.body?.score) || 100));
  const user = db.prepare('SELECT xp,streak,last_active FROM users WHERE id=?').get(req.uid);
  const day = today();
  const y = new Date(Date.now()-DAY_MS).toISOString().slice(0,10);
  const streak = user.last_active === day ? user.streak : user.last_active === y ? user.streak+1 : 1;
  const wordCount = db.prepare('SELECT COUNT(*) AS n FROM words WHERE topic_id=?').get(topic.id).n;
  const gain = Math.max(5, wordCount * 2);
  let awarded = 0;
  db.transaction(() => {
    const attempt = db.prepare('INSERT OR IGNORE INTO lesson_attempts(user_id,topic_id,completed_date,attempt_key,score) VALUES(?,?,?,?,?)').run(req.uid,topic.id,day,attemptKey,score);
    if (attempt.changes) {
      awarded = db.prepare('SELECT changes() AS n').get().n ? gain : 0;
      db.prepare('INSERT INTO progress(user_id,topic_id,stars,completed_at) VALUES(?,?,3,CURRENT_TIMESTAMP) ON CONFLICT(user_id,topic_id) DO UPDATE SET stars=MAX(progress.stars,excluded.stars),completed_at=CURRENT_TIMESTAMP').run(req.uid,topic.id);
      if (awarded) db.prepare('INSERT INTO xp_events(user_id,amount,source) VALUES(?,?,?)').run(req.uid,awarded,'lesson:'+req.params.key);
      db.prepare('UPDATE users SET xp=xp+?,streak=?,last_active=? WHERE id=?').run(awarded,streak,day,req.uid);
    }
  })();
  const updated = db.prepare('SELECT xp,streak FROM users WHERE id=?').get(req.uid);
  res.json({ xp:updated.xp,streak:updated.streak,gained:awarded });
}));
app.post('/api/saved', auth, wrap((req,res) => {
  const { en,on } = req.body || {};
  if (typeof en !== 'string') return res.status(400).json({ error: 'الكلمة مطلوبة.' });
  const word = db.prepare('SELECT id FROM words WHERE en=? COLLATE NOCASE ORDER BY id LIMIT 1').get(en.trim());
  if (!word) return res.status(404).json({ error: 'الكلمة غير موجودة.' });
  if (on) db.prepare('INSERT OR IGNORE INTO saved_words(user_id,word_id) VALUES(?,?)').run(req.uid,word.id);
  else db.prepare('DELETE FROM saved_words WHERE user_id=? AND word_id=?').run(req.uid,word.id);
  res.json({ ok:true });
}));
app.get('/api/reviews', auth, wrap((req,res) => {
  const rows = db.prepare(`SELECT w.id,w.en,w.ar,w.def_ar,w.emoji,w.sent_en,w.sent_ar,r.correct_count,r.wrong_count,r.mastery,r.due_at
    FROM user_word_reviews r JOIN words w ON w.id=r.word_id WHERE r.user_id=? AND r.due_at<=datetime('now') ORDER BY r.due_at LIMIT 100`).all(req.uid);
  res.json({ reviews:rows });
}));
app.post('/api/reviews/:wordId', auth, wrap((req,res) => {
  const id = Number(req.params.wordId);
  const correct = req.body?.correct;
  if (!Number.isSafeInteger(id) || typeof correct !== 'boolean') return res.status(400).json({ error:'إجابة المراجعة غير صالحة.' });
  if (!db.prepare('SELECT 1 FROM words WHERE id=?').get(id)) return res.status(404).json({ error:'الكلمة غير موجودة.' });
  const current = db.prepare('SELECT interval_step,correct_count,wrong_count FROM user_word_reviews WHERE user_id=? AND word_id=?').get(req.uid,id) || {interval_step:0,correct_count:0,wrong_count:0};
  const intervals = [1,3,7,14,30];
  const step = correct ? Math.min(current.interval_step+1, intervals.length-1) : 0;
  const dueDate = new Date(Date.now() + (correct ? intervals[step]*DAY_MS : 10*60*1000)).toISOString().replace('T',' ').slice(0,19);
  const correctCount = current.correct_count + (correct ? 1:0);
  const wrongCount = current.wrong_count + (correct ? 0:1);
  const mastery = Math.max(0,Math.min(1,(correctCount-wrongCount*0.5)/Math.max(1,correctCount+wrongCount)));
  db.prepare(`INSERT INTO user_word_reviews(user_id,word_id,correct_count,wrong_count,interval_step,mastery,last_reviewed_at,due_at)
    VALUES(?,?,?,?,?,?,CURRENT_TIMESTAMP,?) ON CONFLICT(user_id,word_id) DO UPDATE SET correct_count=excluded.correct_count,wrong_count=excluded.wrong_count,interval_step=excluded.interval_step,mastery=excluded.mastery,last_reviewed_at=CURRENT_TIMESTAMP,due_at=excluded.due_at`).run(req.uid,id,correctCount,wrongCount,step,mastery,dueDate);
  res.json({ ok:true,dueAt:dueDate,mastery,intervalDays:correct?intervals[step]:0 });
}));
app.get('/api/leaderboard', auth, wrap((req,res) => res.json(db.prepare("SELECT u.name,SUM(x.amount) xp FROM xp_events x JOIN users u ON u.id=x.user_id WHERE x.created_at>=datetime('now','-7 days') GROUP BY u.id ORDER BY xp DESC LIMIT 20").all())));
app.get('/api/videos', auth, wrap((req,res) => {
  const topicKey = req.query.topic;
  const base = `SELECT v.* FROM video_clips v WHERE v.is_published=1`;
  const clips = topicKey ? db.prepare(base+' AND v.topic_id=(SELECT id FROM topics WHERE key=?) ORDER BY v.id DESC').all(topicKey) : db.prepare(base+' ORDER BY v.id DESC LIMIT 50').all();
  res.json({ videos:clips.map(v => ({...v,words:JSON.parse(v.words_json || '[]'),lines:db.prepare('SELECT id,line_order AS ord,start_seconds AS start,end_seconds AS end,text_en AS en,text_ar AS ar,target_word AS target FROM video_lines WHERE clip_id=? ORDER BY line_order').all(v.id)})) });
}));

// Existing key-protected admin API retained; archived topics are hidden instead of destructively removed.
app.get('/api/admin/topics', admin, wrap((req,res) => res.json({ topics:db.prepare('SELECT * FROM topics ORDER BY ord,id').all() })));
app.post('/api/admin/topics', admin, wrap((req,res) => {
  const topic=req.body;
  if (!topic || !validKey(topic.key) || typeof topic.title!=='string' || !topic.title.trim() || !validateWords(topic.words) || (topic.level && !validLevel(topic.level))) return res.status(400).json({ error:'تحقق من المفتاح والعنوان والمستوى والكلمات.' });
  const order=db.prepare('SELECT COALESCE(MAX(ord),-1)+1 AS n FROM topics').get().n;
  db.transaction(() => addTopic({...topic,title:topic.title.trim()},order))();
  res.status(201).json({ ok:true });
}));
app.put('/api/admin/topics/:key', admin, wrap((req,res) => {
  const key=req.params.key, topic=db.prepare('SELECT id FROM topics WHERE key=?').get(key);
  if (!topic) return res.status(404).json({error:'الدرس غير موجود.'});
  const {title,emoji,level,objective,words,ord,is_published:isPublished}=req.body||{};
  if (level!==undefined && !validLevel(level)) return res.status(400).json({error:'المستوى غير صالح.'});
  if (words!==undefined && !validateWords(words)) return res.status(400).json({error:'قائمة الكلمات غير صالحة.'});
  db.transaction(() => {
    db.prepare('UPDATE topics SET title=COALESCE(?,title),emoji=COALESCE(?,emoji),level=COALESCE(?,level),objective=COALESCE(?,objective),ord=COALESCE(?,ord),is_published=COALESCE(?,is_published) WHERE id=?')
      .run(title||null,emoji||null,level||null,objective===undefined?null:objective,ord===undefined?null:Number(ord),isPublished===undefined?null:(isPublished?1:0),topic.id);
    if (words) {
      const add=db.prepare('INSERT INTO words(topic_id,en,ar,def_ar,emoji,sent_en,sent_ar,ord,audio_url) VALUES(?,?,?,?,?,?,?,?,?)');
      const update=db.prepare('UPDATE words SET ar=?,def_ar=?,emoji=?,sent_en=?,sent_ar=?,audio_url=? WHERE id=?');
      words.forEach((w,i) => {
        const existing=db.prepare('SELECT id FROM words WHERE topic_id=? AND en=? COLLATE NOCASE').get(topic.id,w[0]);
        if(existing) update.run(w[1],w[2]||'',w[3]||'📘',w[4]||'',w[5]||'',w[6]||null,existing.id);
        else add.run(topic.id,w[0],w[1],w[2]||'',w[3]||'📘',w[4]||'',w[5]||'',i,w[6]||null);
      });
    }
  })();
  res.json({ok:true});
}));
app.delete('/api/admin/topics/:key', admin, wrap((req,res) => {
  const result=db.prepare('UPDATE topics SET is_published=0 WHERE key=?').run(req.params.key);
  if (!result.changes) return res.status(404).json({error:'الدرس غير موجود.'});
  res.json({ok:true,archived:true});
}));
function cleanClip(input) {
  const c=input||{};
  if (!String(c.title||'').trim() || !String(c.source||'').trim() || !String(c.url||'').trim() || !String(c.license||'').trim() || !validLevel(c.level||'A1')) throw new Error('بيانات الفيديو والترخيص والمستوى مطلوبة.');
  let parsed; try { parsed=new URL(c.url); } catch (_) { throw new Error('رابط الفيديو غير صالح.'); }
  if (!['https:'].includes(parsed.protocol)) throw new Error('يجب استخدام رابط HTTPS.');
  const words=Array.isArray(c.words)?c.words:[];
  if (words.length>100 || !Array.isArray(c.lines||[])) throw new Error('بيانات الكلمات أو الجمل غير صالحة.');
  return { title:String(c.title).trim().slice(0,200),source:String(c.source).trim().slice(0,120),url:parsed.toString(),license:String(c.license).trim().slice(0,300),duration:Number(c.duration)||null,start:Math.max(0,Number(c.start)||0),end:c.end==null?null:Math.max(0,Number(c.end)),level:c.level||'A1',words,defaultSpeed:[0.5,0.75,1,1.25].includes(Number(c.defaultSpeed))?Number(c.defaultSpeed):1,published:!!c.published,topicId:c.topicKey?db.prepare('SELECT id FROM topics WHERE key=?').get(c.topicKey)?.id||null:null,lines:c.lines||[] };
}
app.get('/api/admin/videos', admin, wrap((req,res) => res.json({videos:db.prepare('SELECT * FROM video_clips ORDER BY id DESC').all()})));
app.post('/api/admin/videos', admin, wrap((req,res) => {
  let c; try { c=cleanClip(req.body); } catch(e) { return res.status(400).json({error:e.message}); }
  const insert=db.prepare('INSERT INTO video_clips(topic_id,title,source,url,license,duration_seconds,start_seconds,end_seconds,level,words_json,default_speed,is_published) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)');
  const id=db.transaction(() => {
    const r=insert.run(c.topicId,c.title,c.source,c.url,c.license,c.duration,c.start,c.end,c.level,JSON.stringify(c.words),c.defaultSpeed,c.published?1:0);
    const line=db.prepare('INSERT INTO video_lines(clip_id,line_order,start_seconds,end_seconds,text_en,text_ar,target_word) VALUES(?,?,?,?,?,?,?)');
    c.lines.forEach((l,i) => { if(typeof l.en==='string' && typeof l.ar==='string') line.run(r.lastInsertRowid,i,Number(l.start)||null,Number(l.end)||null,l.en,l.ar,l.target||null); });
    return r.lastInsertRowid;
  })();
  res.status(201).json({ok:true,id});
}));
app.put('/api/admin/videos/:id', admin, wrap((req,res) => {
  const id=Number(req.params.id); if(!Number.isSafeInteger(id)) return res.status(400).json({error:'معرّف غير صالح.'});
  let c; try { c=cleanClip(req.body); } catch(e) { return res.status(400).json({error:e.message}); }
  if(!db.prepare('SELECT id FROM video_clips WHERE id=?').get(id)) return res.status(404).json({error:'الفيديو غير موجود.'});
  db.transaction(() => {
    db.prepare('UPDATE video_clips SET topic_id=?,title=?,source=?,url=?,license=?,duration_seconds=?,start_seconds=?,end_seconds=?,level=?,words_json=?,default_speed=?,is_published=?,updated_at=CURRENT_TIMESTAMP WHERE id=?').run(c.topicId,c.title,c.source,c.url,c.license,c.duration,c.start,c.end,c.level,JSON.stringify(c.words),c.defaultSpeed,c.published?1:0,id);
    db.prepare('DELETE FROM video_lines WHERE clip_id=?').run(id);
    const line=db.prepare('INSERT INTO video_lines(clip_id,line_order,start_seconds,end_seconds,text_en,text_ar,target_word) VALUES(?,?,?,?,?,?,?)');
    c.lines.forEach((l,i)=>{if(typeof l.en==='string'&&typeof l.ar==='string')line.run(id,i,Number(l.start)||null,Number(l.end)||null,l.en,l.ar,l.target||null);});
  })(); res.json({ok:true});
}));
app.delete('/api/admin/videos/:id', admin, wrap((req,res) => { const result=db.prepare('DELETE FROM video_clips WHERE id=?').run(Number(req.params.id)); if(!result.changes)return res.status(404).json({error:'الفيديو غير موجود.'}); res.json({ok:true}); }));
app.get('/api/admin/stats', admin, wrap((req,res) => res.json({users:db.prepare('SELECT COUNT(*) n FROM users').get().n,lessons:db.prepare('SELECT COUNT(*) n FROM lesson_attempts').get().n,topics:db.prepare('SELECT COUNT(*) n FROM topics WHERE is_published=1').get().n,videos:db.prepare('SELECT COUNT(*) n FROM video_clips WHERE is_published=1').get().n})));

app.use(express.static(path.join(__dirname,'public'), { maxAge: production ? '1h' : 0 }));
app.use((error,req,res,next) => {
  console.error(error);
  if (res.headersSent) return next(error);
  const status=error.status || (error.type==='entity.too.large'?413:500);
  res.status(status).json({error:status===500?'حدث خطأ في الخادم.':error.message});
});
const server=app.listen(PORT, '0.0.0.0', () => console.log(`Learn English listening on 0.0.0.0:${PORT}; Storage: ${DB_FILE}`));
function shutdown() { server.close(() => { db.close(); process.exit(0); }); }
process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);
module.exports = { app, db, server };
