const express = require('express');
const db = require('./db');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { synthesizeSpeech } = require('./tts');

const app = express();
const PORT = Number(process.env.PORT) || 3000;

const production = process.env.NODE_ENV === 'production';
if (production && (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32 || !process.env.ADMIN_KEY || process.env.ADMIN_KEY.length < 16)) {
  if (!process.env.NETLIFY_SERVER) {
    throw new Error('Production requires JWT_SECRET (32+ chars) and ADMIN_KEY (16+ chars).');
  }
  // Temporary fallback on Netlify: random per-instance secrets until JWT_SECRET/ADMIN_KEY are set.
  console.warn('[config] JWT_SECRET and/or ADMIN_KEY missing or too short — using temporary random values. Set them in Netlify environment variables.');
}
const SECRET = process.env.JWT_SECRET || crypto.randomBytes(48).toString('hex');
const ADMIN = process.env.ADMIN_KEY || crypto.randomBytes(24).toString('hex');
const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
const TABS = ['learn', 'shadow', 'practice', 'feed', 'chat'];
const DAY_MS = 86400000;
const ACCESS_TTL_SEC = 15 * 60; // 15 minutes short-lived access token
const REFRESH_PERSISTENT_DAYS = 365; // 1 year sliding refresh token when Remember Me is enabled
const REFRESH_SESSION_DAYS = 30;
const today = () => new Date().toISOString().slice(0, 10);

const seed = require('./seed.json');
const DIALOGUES = require('./dialogues');

async function addTopic(tx, topic, order) {
  const result = await tx.insert(
    'INSERT INTO topics(key,title,emoji,level,ord,objective) VALUES(?,?,?,?,?,?)',
    [topic.key, topic.title, topic.emoji || '📘', topic.level || 'A1', order || 0, topic.objective || null]
  );
  const words = topic.words || [];
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    await tx.insert(
      'INSERT INTO words(topic_id,en,ar,def_ar,emoji,sent_en,sent_ar,ord,audio_url) VALUES(?,?,?,?,?,?,?,?,?)',
      [result.lastInsertRowid, word[0], word[1], word[2] || '', word[3] || '📘', word[4] || '', word[5] || '', i, word[6] || null]
    );
  }
}

async function insertMissingSeed() {
  await db.transaction(async tx => {
    const existingRows = await tx.all('SELECT key FROM topics');
    const existingKeys = new Set(existingRows.map(r => r.key));
    const maxRow = await tx.get('SELECT COALESCE(MAX(ord),-1)+1 AS n FROM topics');
    let order = Number(maxRow?.n || 0);
    for (const topic of seed) {
      if (!existingKeys.has(topic.key)) {
        await addTopic(tx, topic, order++);
        existingKeys.add(topic.key);
      }
    }
  });
}

const ready = (async () => {
  await db.initSchema();
  await insertMissingSeed();
})();

function loadFirebaseWebConfig() {
  const candidates = [
    path.join(__dirname, '..', 'firebase-applet-config.json'),
    path.join(__dirname, 'firebase-applet-config.json'),
  ];
  for (const filePath of candidates) {
    if (fs.existsSync(filePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        if (parsed && parsed.projectId && parsed.apiKey && parsed.authDomain) return parsed;
      } catch (_) {}
    }
  }
  if (process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_API_KEY && process.env.FIREBASE_AUTH_DOMAIN) {
    return {
      projectId: process.env.FIREBASE_PROJECT_ID,
      apiKey: process.env.FIREBASE_API_KEY,
      authDomain: process.env.FIREBASE_AUTH_DOMAIN,
      appId: process.env.FIREBASE_APP_ID || '',
      firestoreDatabaseId: process.env.FIREBASE_FIRESTORE_DATABASE_ID || '',
    };
  }
  return null;
}
const FIREBASE_CONFIG = loadFirebaseWebConfig();
const GOOGLE_CERTS_URL = (process.env.NODE_ENV === 'test' && process.env.TEST_GOOGLE_CERTS_URL)
  ? process.env.TEST_GOOGLE_CERTS_URL
  : 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
let googleCertCache = { certs: null, expiresAt: 0 };

async function fetchGooglePublicCerts(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && googleCertCache.certs && now < googleCertCache.expiresAt) {
    return googleCertCache.certs;
  }
  const res = await fetch(GOOGLE_CERTS_URL, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error('Failed to fetch Google verification certificates');
  const certs = await res.json();
  const cc = res.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cc);
  const ttlMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 3600 * 1000;
  googleCertCache = { certs, expiresAt: now + Math.max(60000, ttlMs) };
  return certs;
}

async function verifyFirebaseIdToken(idToken) {
  if (!FIREBASE_CONFIG?.projectId) {
    const err = new Error('تسجيل الدخول عبر Google غير مفعّل حاليًا.');
    err.status = 503;
    throw err;
  }
  if (typeof idToken !== 'string' || idToken.split('.').length !== 3 || idToken.length > 8192) {
    const err = new Error('رمز المصادقة غير صالح.');
    err.status = 401;
    throw err;
  }
  const decoded = jwt.decode(idToken, { complete: true });
  const kid = decoded?.header?.kid;
  if (decoded?.header?.alg !== 'RS256' || typeof kid !== 'string' || !kid) {
    const err = new Error('توقيع رمز Google غير صالح.');
    err.status = 401;
    throw err;
  }
  let certs = await fetchGooglePublicCerts(false);
  if (!certs[kid]) certs = await fetchGooglePublicCerts(true);
  const cert = certs[kid];
  if (!cert) {
    const err = new Error('تعذر التحقق من شهادة Google.');
    err.status = 401;
    throw err;
  }
  let payload;
  try {
    payload = jwt.verify(idToken, cert, {
      algorithms: ['RS256'],
      audience: FIREBASE_CONFIG.projectId,
      issuer: `https://securetoken.google.com/${FIREBASE_CONFIG.projectId}`,
    });
  } catch (_) {
    const err = new Error('انتهت صلاحية جلسة Google أو الرمز غير صالح.');
    err.status = 401;
    throw err;
  }
  const email = typeof payload?.email === 'string' ? payload.email.trim().toLowerCase() : '';
  const sub = typeof payload?.sub === 'string' ? payload.sub.trim() : '';
  if (!sub || sub.length > 128 || !/^\S+@\S+\.\S+$/.test(email) || payload.email_verified === false) {
    const err = new Error('حساب Google لا يحتوي على بريد إلكتروني موثق.');
    err.status = 401;
    throw err;
  }
  return {
    googleId: sub,
    email,
    name: typeof payload.name === 'string' ? payload.name.trim().slice(0, 80) : '',
  };
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

async function dispatchPasswordResetEmail(email, name, rawToken, origin) {
  const baseUrl = (process.env.APP_URL || origin || '').replace(/\/$/, '');
  const resetUrl = `${baseUrl}/?reset_token=${encodeURIComponent(rawToken)}`;
  if (process.env.NODE_ENV === 'test' && process.env.TEST_MAIL_DIR) {
    fs.writeFileSync(
      path.join(process.env.TEST_MAIL_DIR, `reset-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.json`),
      JSON.stringify({ email, resetUrl, rawToken })
    );
    return true;
  }
  if (process.env.RESEND_API_KEY && process.env.SMTP_FROM) {
    const safeName = escapeHtml(name || '');
    const safeUrl = escapeHtml(resetUrl);
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      signal: AbortSignal.timeout(8000),
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: process.env.SMTP_FROM,
        to: [email],
        subject: 'إعادة تعيين كلمة المرور - Learn English',
        html: `<p>مرحباً ${safeName},</p><p>اضغط على الرابط التالي لإعادة تعيين كلمة المرور (صالح لمدة 15 دقيقة):</p><p><a href="${safeUrl}">${safeUrl}</a></p>`,
      }),
    });
    return resp.ok;
  }
  return false;
}

// ===== Cookie, Refresh Token & CSRF Helpers =====
function parseCookies(req) {
  const raw = req.headers?.cookie || '';
  const out = {};
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    try { out[k] = decodeURIComponent(v); } catch (_) { out[k] = v; }
  }
  return out;
}

function isHttpsRequest(req) {
  if (req.secure) return true;
  const proto = String(req.get('x-forwarded-proto') || '').split(',')[0].trim().toLowerCase();
  return proto === 'https';
}

function buildCookieString(req, name, value, maxAgeSeconds) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly'];
  if (typeof maxAgeSeconds === 'number') {
    parts.push(`Max-Age=${maxAgeSeconds}`);
    if (maxAgeSeconds <= 0) parts.push('Expires=Thu, 01 Jan 1970 00:00:00 GMT');
  }
  if (isHttpsRequest(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

function setAuthCookies(req, res, accessJwt, refreshRaw, persistent = true) {
  const cookies = [
    buildCookieString(req, 'le_at', accessJwt, ACCESS_TTL_SEC),
    buildCookieString(req, 'le_rt', refreshRaw, persistent ? REFRESH_PERSISTENT_DAYS * 86400 : undefined),
  ];
  res.setHeader('Set-Cookie', cookies);
}

function clearAuthCookies(req, res) {
  res.setHeader('Set-Cookie', [
    buildCookieString(req, 'le_at', '', 0),
    buildCookieString(req, 'le_rt', '', 0),
  ]);
}

function hashToken(raw) {
  return crypto.createHash('sha256').update(String(raw)).digest('hex');
}

const accessTokenFor = id => jwt.sign({ uid: id, type: 'access' }, SECRET, { expiresIn: ACCESS_TTL_SEC });
const tokenFor = id => jwt.sign({ uid: id }, SECRET, { expiresIn: '30d' });

async function issueSession(req, res, userId, { persistent = true } = {}) {
  const accessToken = accessTokenFor(userId);
  const refreshRaw = crypto.randomBytes(48).toString('hex');
  const refreshHash = hashToken(refreshRaw);
  const familyId = crypto.randomUUID();
  const now = db.nowSql();
  const ttlDays = persistent ? REFRESH_PERSISTENT_DAYS : REFRESH_SESSION_DAYS;
  const expiresAt = db.nowSql(ttlDays * DAY_MS);
  const ua = String(req.get('user-agent') || '').slice(0, 240);

  await db.insert(
    'INSERT INTO refresh_tokens(user_id,token_hash,family_id,is_persistent,user_agent,expires_at,last_used_at,created_at) VALUES(?,?,?,?,?,?,?,?)',
    [userId, refreshHash, familyId, persistent ? 1 : 0, ua, expiresAt, now, now]
  );
  setAuthCookies(req, res, accessToken, refreshRaw, persistent);
  return accessToken;
}

async function rotateRefreshToken(req, res) {
  const raw = req.cookies?.le_rt;
  if (!raw || typeof raw !== 'string' || raw.length < 32) return null;

  const tokenHash = hashToken(raw);
  const rec = await db.get('SELECT * FROM refresh_tokens WHERE token_hash=?', [tokenHash]);
  if (!rec) {
    clearAuthCookies(req, res);
    return null;
  }

  const now = db.nowSql();
  if (rec.revoked_at) {
    // Reuse of a rotated/revoked token detected -> revoke the entire token family.
    await db.run('UPDATE refresh_tokens SET revoked_at=? WHERE family_id=? AND revoked_at IS NULL', [now, rec.family_id]);
    clearAuthCookies(req, res);
    return null;
  }
  if (rec.expires_at <= now) {
    await db.run('UPDATE refresh_tokens SET revoked_at=? WHERE id=? AND revoked_at IS NULL', [now, rec.id]);
    clearAuthCookies(req, res);
    return null;
  }

  const user = await db.get('SELECT id FROM users WHERE id=?', [rec.user_id]);
  if (!user) {
    await db.run('UPDATE refresh_tokens SET revoked_at=? WHERE family_id=? AND revoked_at IS NULL', [now, rec.family_id]);
    clearAuthCookies(req, res);
    return null;
  }

  const persistent = Number(rec.is_persistent) !== 0;
  const newRaw = crypto.randomBytes(48).toString('hex');
  const newHash = hashToken(newRaw);
  const ttlDays = persistent ? REFRESH_PERSISTENT_DAYS : REFRESH_SESSION_DAYS;
  const nextExpires = db.nowSql(ttlDays * DAY_MS);
  const ua = String(req.get('user-agent') || rec.user_agent || '').slice(0, 240);

  const rotated = await db.transaction(async tx => {
    const upd = await tx.run(
      'UPDATE refresh_tokens SET revoked_at=?,replaced_by_hash=?,last_used_at=? WHERE id=? AND revoked_at IS NULL',
      [now, newHash, now, rec.id]
    );
    if (!upd.changes) return false;
    await tx.insert(
      'INSERT INTO refresh_tokens(user_id,token_hash,family_id,is_persistent,user_agent,expires_at,last_used_at,created_at) VALUES(?,?,?,?,?,?,?,?)',
      [user.id, newHash, rec.family_id, persistent ? 1 : 0, ua, nextExpires, now, now]
    );
    return true;
  });

  if (!rotated) {
    clearAuthCookies(req, res);
    return null;
  }

  const newAccess = accessTokenFor(user.id);
  setAuthCookies(req, res, newAccess, newRaw, persistent);
  return { uid: user.id, persistent };
}

function verifyCookieCsrf(req) {
  const origin = req.get('origin');
  const expectedHost = (req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim().toLowerCase();
  if (origin) {
    try {
      const parsed = new URL(origin);
      if (!expectedHost || parsed.host.toLowerCase() !== expectedHost) return false;
      return true;
    } catch (_) {
      return false;
    }
  }
  return req.get('x-requested-with') === 'XMLHttpRequest';
}

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), geolocation=()',
  });
  req.cookies = parseCookies(req);
  next();
});
app.use(express.json({ limit: '1mb' }));

const hits = new Map();
function rateLimit(limit, windowMs) {
  return (req, res, next) => {
    const now = Date.now();
    if (hits.size > 2000) {
      for (const [k, v] of hits.entries()) {
        if (v.until < now) hits.delete(k);
      }
    }
    const key = `${req.ip}:${req.path}`;
    let item = hits.get(key);
    if (!item || item.until < now) item = { count: 0, until: now + windowMs };
    item.count += 1;
    hits.set(key, item);
    if (item.count > limit) return res.status(429).json({ error: 'محاولات كثيرة، يرجى الانتظار ثم المحاولة مجددًا.' });
    next();
  };
}

const wrap = fn => (req, res, next) => {
  try {
    const result = fn(req, res, next);
    if (result && typeof result.then === 'function') result.catch(next);
  } catch (error) {
    next(error);
  }
};

app.use('/api', wrap(async (req, res, next) => {
  await ready;
  next();
}));

const auth = wrap(async (req, res, next) => {
  const header = req.get('authorization') || '';
  if (header.startsWith('Bearer ')) {
    try {
      const payload = jwt.verify(header.slice(7), SECRET);
      if (!(await db.get('SELECT 1 FROM users WHERE id=?', [payload.uid]))) {
        return res.status(401).json({ error: 'unauthorized' });
      }
      req.uid = payload.uid;
      req.authVia = 'bearer';
      return next();
    } catch (_) {
      return res.status(401).json({ error: 'unauthorized' });
    }
  }

  const cookieAt = req.cookies?.le_at;
  if (!cookieAt) return res.status(401).json({ error: 'unauthorized' });

  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && !verifyCookieCsrf(req)) {
    return res.status(403).json({ error: 'forbidden' });
  }

  try {
    const payload = jwt.verify(cookieAt, SECRET);
    if (!(await db.get('SELECT 1 FROM users WHERE id=?', [payload.uid]))) {
      return res.status(401).json({ error: 'unauthorized' });
    }
    req.uid = payload.uid;
    req.authVia = 'cookie';
    return next();
  } catch (_) {
    return res.status(401).json({ error: 'unauthorized' });
  }
});

function admin(req, res, next) {
  const provided = Buffer.from(req.get('x-admin-key') || '');
  const expected = Buffer.from(ADMIN);
  if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) {
    return res.status(403).json({ error: 'forbidden' });
  }
  next();
}

function validLevel(value) { return LEVELS.includes(value); }
function validTab(value) { return TABS.includes(value); }
function validKey(value) { return typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{1,49}$/i.test(value); }
function validateWords(words) {
  return Array.isArray(words) && words.length <= 200 && words.every(w => Array.isArray(w) && typeof w[0] === 'string' && w[0].trim() && typeof w[1] === 'string' && w[1].trim());
}

// ===== Progression & Persistent Progress Engine =====
async function getUserProgression(userId, runner = db) {
  const user = await runner.get(
    'SELECT id,email,name,xp,streak,last_active,level,daily_goal,role,voice_gender,voice_speed,voice_accent FROM users WHERE id=?',
    [userId]
  );
  if (!user) return null;

  const topics = await runner.all('SELECT id,key,title,emoji,level,ord,objective FROM topics WHERE is_published=1 ORDER BY ord,id');
  topics.sort((a, b) => (LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level)) || (a.ord - b.ord) || (a.id - b.id));

  const progressRows = await runner.all(
    'SELECT t.key,t.level,p.stars,p.score,p.completed_at FROM progress p JOIN topics t ON t.id=p.topic_id WHERE p.user_id=?',
    [userId]
  );
  const done = {};
  const scores = {};
  let highestDoneLvIdx = -1;
  let scoreSum = 0;
  let scoreCount = 0;

  for (const row of progressRows) {
    done[row.key] = Number(row.stars) || 3;
    const sc = row.score == null ? 100 : Number(row.score);
    scores[row.key] = sc;
    scoreSum += sc;
    scoreCount++;
    const idx = LEVELS.indexOf(row.level);
    if (idx > highestDoneLvIdx) highestDoneLvIdx = idx;
  }

  const byLevel = { A1: [], A2: [], B1: [], B2: [], C1: [], C2: [] };
  const topicByKey = new Map();
  for (const t of topics) {
    topicByKey.set(t.key, t);
    if (byLevel[t.level]) byLevel[t.level].push(t);
  }

  // Sequential level unlocking: level i+1 unlocks once all lessons in level i are completed.
  let seqUnlockedIdx = 0;
  for (let i = 0; i < LEVELS.length - 1; i++) {
    const arr = byLevel[LEVELS[i]];
    if (arr.length > 0 && arr.every(t => Boolean(done[t.key]))) {
      seqUnlockedIdx = i + 1;
    } else {
      break;
    }
  }
  const storedUserLevelIdx = Math.max(0, LEVELS.indexOf(user.level || 'A1'));
  const unlockedLevelIdx = Math.max(seqUnlockedIdx, highestDoneLvIdx, storedUserLevelIdx);
  const unlockedLevel = LEVELS[unlockedLevelIdx] || 'A1';

  const nextLessonByLevel = {};
  const unlockedKeys = new Set();
  for (let li = 0; li <= unlockedLevelIdx; li++) {
    const lv = LEVELS[li];
    const arr = byLevel[lv] || [];
    let firstTodoIdx = arr.findIndex(t => !done[t.key]);
    if (firstTodoIdx === -1) firstTodoIdx = arr.length - 1;
    nextLessonByLevel[lv] = arr[firstTodoIdx]?.key || '';
    arr.forEach((t, idx) => {
      if (done[t.key] || idx <= firstTodoIdx) unlockedKeys.add(t.key);
    });
  }

  const stateRow = await runner.get('SELECT * FROM user_progress_state WHERE user_id=?', [userId]);
  const rawCurLv = stateRow?.current_level || user.level || 'A1';
  const curLvIdx = LEVELS.indexOf(rawCurLv);
  const currentLevel = (curLvIdx >= 0 && curLvIdx <= unlockedLevelIdx) ? rawCurLv : unlockedLevel;
  const currentTab = validTab(stateRow?.current_tab) ? stateRow.current_tab : 'learn';
  const rawLessonKey = stateRow?.current_lesson_key || '';
  const currentLessonKey = (rawLessonKey && topicByKey.has(rawLessonKey) && unlockedKeys.has(rawLessonKey))
    ? rawLessonKey
    : (nextLessonByLevel[currentLevel] || byLevel[currentLevel]?.[0]?.key || '');

  const currentStepIndex = Math.max(0, Math.min(500, Number(stateRow?.current_step_index) || 0));
  const completedLessonsCount = Object.keys(done).length;
  const totalLessonsCount = topics.length;
  const completionPct = totalLessonsCount ? Math.round((completedLessonsCount / totalLessonsCount) * 100) : 0;
  const averageScore = scoreCount ? Math.round(scoreSum / scoreCount) : 0;

  return {
    user,
    topics,
    topicByKey,
    byLevel,
    done,
    scores,
    unlockedLevel,
    unlockedLevelIdx,
    unlockedKeys,
    nextLessonByLevel,
    currentLevel,
    currentTab,
    currentLessonKey,
    currentStepIndex,
    lastCompletedLessonKey: stateRow?.last_completed_lesson_key || '',
    lastCompletedScore: stateRow?.last_completed_score == null ? null : Number(stateRow.last_completed_score),
    lastCompletedAt: stateRow?.last_completed_at || null,
    shadowLessonIdx: Math.max(0, Number(stateRow?.shadow_lesson_idx) || 0),
    shadowWordIdx: Math.max(0, Number(stateRow?.shadow_word_idx) || 0),
    completedLessonsCount,
    totalLessonsCount,
    completionPct,
    averageScore,
  };
}

async function upsertProgressState(runner, userId, patch) {
  const now = db.nowSql();
  await runner.run(
    `INSERT INTO user_progress_state(
      user_id,current_level,current_tab,current_lesson_key,current_step_index,
      last_completed_lesson_key,last_completed_score,last_completed_at,
      shadow_lesson_idx,shadow_word_idx,updated_at
    ) VALUES(?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(user_id) DO UPDATE SET
      current_level=COALESCE(excluded.current_level,user_progress_state.current_level),
      current_tab=COALESCE(excluded.current_tab,user_progress_state.current_tab),
      current_lesson_key=COALESCE(excluded.current_lesson_key,user_progress_state.current_lesson_key),
      current_step_index=COALESCE(excluded.current_step_index,user_progress_state.current_step_index),
      last_completed_lesson_key=COALESCE(excluded.last_completed_lesson_key,user_progress_state.last_completed_lesson_key),
      last_completed_score=COALESCE(excluded.last_completed_score,user_progress_state.last_completed_score),
      last_completed_at=COALESCE(excluded.last_completed_at,user_progress_state.last_completed_at),
      shadow_lesson_idx=COALESCE(excluded.shadow_lesson_idx,user_progress_state.shadow_lesson_idx),
      shadow_word_idx=COALESCE(excluded.shadow_word_idx,user_progress_state.shadow_word_idx),
      updated_at=excluded.updated_at`,
    [
      userId,
      patch.currentLevel ?? 'A1',
      patch.currentTab ?? 'learn',
      patch.currentLessonKey ?? null,
      patch.currentStepIndex ?? 0,
      patch.lastCompletedLessonKey ?? null,
      patch.lastCompletedScore ?? null,
      patch.lastCompletedAt ?? null,
      patch.shadowLessonIdx ?? 0,
      patch.shadowWordIdx ?? 0,
      now,
    ]
  );
}

app.get('/api/health', wrap(async (req, res) => {
  await ready;
  res.json({ ok: true, database: db.engine, timestamp: new Date().toISOString() });
}));

app.get('/api/auth/config', (req, res) => {
  const enabled = Boolean(FIREBASE_CONFIG?.apiKey && FIREBASE_CONFIG?.authDomain && FIREBASE_CONFIG?.projectId);
  res.json({
    googleEnabled: enabled,
    firebase: enabled ? {
      apiKey: FIREBASE_CONFIG.apiKey,
      authDomain: FIREBASE_CONFIG.authDomain,
      projectId: FIREBASE_CONFIG.projectId,
      appId: FIREBASE_CONFIG.appId || '',
      firestoreDatabaseId: FIREBASE_CONFIG.firestoreDatabaseId || '',
    } : null,
  });
});

app.get('/api/auth/session', wrap(async (req, res) => {
  const at = req.cookies?.le_at;
  if (at) {
    try {
      const payload = jwt.verify(at, SECRET);
      const user = await db.get('SELECT id FROM users WHERE id=?', [payload.uid]);
      if (user) {
        return res.json({ authenticated: true, userId: user.id, restored: false });
      }
    } catch (_) {}
  }

  if (req.cookies?.le_rt) {
    const refreshed = await rotateRefreshToken(req, res);
    if (refreshed) {
      return res.json({ authenticated: true, userId: refreshed.uid, restored: true, persistent: refreshed.persistent });
    }
  }
  res.json({ authenticated: false });
}));

app.post('/api/auth/refresh', rateLimit(60, 15 * 60 * 1000), wrap(async (req, res) => {
  if (!verifyCookieCsrf(req)) return res.status(403).json({ error: 'forbidden' });
  const refreshed = await rotateRefreshToken(req, res);
  if (!refreshed) return res.status(401).json({ error: 'unauthorized' });
  res.json({ ok: true, userId: refreshed.uid, persistent: refreshed.persistent });
}));

app.post('/api/register', rateLimit(20, 15 * 60 * 1000), wrap(async (req, res) => {
  const { email, password, confirmPassword, name, level, dailyGoal, remember } = req.body || {};
  const normalized = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!normalized || !/^\S+@\S+\.\S+$/.test(normalized)) return res.status(400).json({ error: 'يرجى إدخال بريد إلكتروني صحيح.' });
  if (typeof password !== 'string' || password.length < 8 || password.length > 200) return res.status(400).json({ error: 'يجب أن تتكون كلمة المرور من 8 أحرف على الأقل.' });
  if (confirmPassword !== undefined && confirmPassword !== password) return res.status(400).json({ error: 'كلمتا المرور غير متطابقتين.' });
  if (level && !validLevel(level)) return res.status(400).json({ error: 'المستوى غير صالح.' });
  const goal = [5, 10, 15].includes(Number(dailyGoal)) ? Number(dailyGoal) : 10;
  const cleanName = typeof name === 'string' ? name.trim().slice(0, 80) : '';
  const initialLevel = 'A1';

  try {
    const result = await db.insert(
      'INSERT INTO users(email,password_hash,name,level,daily_goal,google_id,auth_provider,created_at) VALUES(?,?,?,?,?,?,?,?)',
      [normalized, bcrypt.hashSync(password, 12), cleanName || normalized.split('@')[0], initialLevel, goal, null, 'local', db.nowSql()]
    );
    await upsertProgressState(db, result.lastInsertRowid, { currentLevel: initialLevel, currentTab: 'learn', currentStepIndex: 0 });
    await issueSession(req, res, result.lastInsertRowid, { persistent: remember !== false });
    res.status(201).json({ ok: true, token: tokenFor(result.lastInsertRowid), userId: result.lastInsertRowid });
  } catch (error) {
    if (db.isUniqueViolation(error)) return res.status(409).json({ error: 'البريد الإلكتروني مسجّل مسبقًا.' });
    throw error;
  }
}));

app.post('/api/login', rateLimit(20, 15 * 60 * 1000), wrap(async (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const remember = req.body?.remember !== false;
  if (!email || !password) return res.status(400).json({ error: 'يرجى إدخال البريد الإلكتروني وكلمة المرور.' });
  if (!/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ error: 'يرجى إدخال بريد إلكتروني صحيح.' });
  const user = await db.get('SELECT id,password_hash,auth_provider FROM users WHERE email=?', [email]);
  if (!user) return res.status(401).json({ error: 'البريد الإلكتروني أو كلمة المرور غير صحيحة.' });
  if (!user.password_hash) {
    return res.status(401).json({ error: 'هذا الحساب مسجّل عبر Google. استخدم زر "تسجيل الدخول بحساب Google" أو أعد تعيين كلمة المرور.' });
  }
  if (!bcrypt.compareSync(password, user.password_hash)) return res.status(401).json({ error: 'البريد الإلكتروني أو كلمة المرور غير صحيحة.' });
  await issueSession(req, res, user.id, { persistent: remember });
  res.json({ ok: true, token: tokenFor(user.id), userId: user.id });
}));

app.post('/api/auth/google', rateLimit(20, 15 * 60 * 1000), wrap(async (req, res) => {
  const idToken = req.body?.idToken;
  const remember = req.body?.remember !== false;
  const verified = await verifyFirebaseIdToken(idToken);
  const displayName = verified.name || verified.email.split('@')[0];

  let user = await db.get('SELECT id,email,name,password_hash,google_id,auth_provider FROM users WHERE google_id=?', [verified.googleId]);
  if (!user) {
    user = await db.get('SELECT id,email,name,password_hash,google_id,auth_provider FROM users WHERE email=?', [verified.email]);
  }
  if (user) {
    if (user.google_id && user.google_id !== verified.googleId) {
      return res.status(409).json({ error: 'هذا البريد مرتبط بحساب Google مختلف.' });
    }
    const nextProvider = user.password_hash ? 'both' : 'google';
    await db.run(
      "UPDATE users SET google_id=?,auth_provider=?,name=COALESCE(NULLIF(name,''),?) WHERE id=?",
      [verified.googleId, nextProvider, displayName, user.id]
    );
    await issueSession(req, res, user.id, { persistent: remember });
    return res.json({ ok: true, token: tokenFor(user.id), userId: user.id, isNew: false });
  }

  const created = await db.insert(
    'INSERT INTO users(email,password_hash,name,level,daily_goal,google_id,auth_provider,created_at) VALUES(?,?,?,?,?,?,?,?)',
    [verified.email, null, displayName, 'A1', 10, verified.googleId, 'google', db.nowSql()]
  );
  await upsertProgressState(db, created.lastInsertRowid, { currentLevel: 'A1', currentTab: 'learn', currentStepIndex: 0 });
  await issueSession(req, res, created.lastInsertRowid, { persistent: remember });
  res.json({ ok: true, token: tokenFor(created.lastInsertRowid), userId: created.lastInsertRowid, isNew: true });
}));

app.post('/api/forgot-password', rateLimit(8, 15 * 60 * 1000), wrap(async (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  if (!/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ error: 'يرجى إدخال بريد إلكتروني صحيح.' });
  const user = await db.get('SELECT id,email,name,password_hash,google_id,auth_provider FROM users WHERE email=?', [email]);
  if (user) {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashToken(rawToken);
    const expiresAt = db.nowSql(15 * 60 * 1000);
    await db.insert('INSERT INTO password_resets(user_id,token_hash,expires_at,created_at) VALUES(?,?,?,?)', [user.id, tokenHash, expiresAt, db.nowSql()]);
    const origin = `${req.protocol}://${req.get('host')}`;
    await dispatchPasswordResetEmail(user.email, user.name, rawToken, origin).catch(() => false);
  }
  res.json({ ok: true, message: 'إذا كان البريد الإلكتروني مسجلاً لدينا، ستصلك رسالة لإعادة تعيين كلمة المرور خلال دقائق.' });
}));

app.post('/api/reset-password', rateLimit(10, 15 * 60 * 1000), wrap(async (req, res) => {
  const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const confirmPassword = req.body?.confirmPassword;
  if (!/^[a-f0-9]{64}$/i.test(token)) return res.status(400).json({ error: 'رابط إعادة التعيين غير صالح.' });
  if (password.length < 8 || password.length > 200) return res.status(400).json({ error: 'يجب أن تتكون كلمة المرور من 8 أحرف على الأقل.' });
  if (confirmPassword !== undefined && confirmPassword !== password) return res.status(400).json({ error: 'كلمتا المرور غير متطابقتين.' });

  const tokenHash = hashToken(token);
  const rec = await db.get('SELECT id,user_id,expires_at,used_at FROM password_resets WHERE token_hash=?', [tokenHash]);
  const nowSql = db.nowSql();
  if (!rec || rec.used_at || rec.expires_at <= nowSql) {
    return res.status(400).json({ error: 'رابط إعادة التعيين غير صالح أو منتهي الصلاحية.' });
  }
  await db.transaction(async tx => {
    await tx.run('UPDATE users SET password_hash=? WHERE id=?', [bcrypt.hashSync(password, 12), rec.user_id]);
    await tx.run('UPDATE password_resets SET used_at=? WHERE id=?', [nowSql, rec.id]);
    await tx.run('UPDATE refresh_tokens SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL', [nowSql, rec.user_id]);
  });
  clearAuthCookies(req, res);
  res.json({ ok: true, message: 'تم تحديث كلمة المرور بنجاح. يمكنك تسجيل الدخول الآن.' });
}));

app.post('/api/logout', wrap(async (req, res) => {
  if ((req.cookies?.le_at || req.cookies?.le_rt) && !verifyCookieCsrf(req)) {
    return res.status(403).json({ error: 'forbidden' });
  }
  const rt = req.cookies?.le_rt;
  if (rt && typeof rt === 'string') {
    const rec = await db.get('SELECT family_id FROM refresh_tokens WHERE token_hash=?', [hashToken(rt)]);
    if (rec?.family_id) {
      await db.run('UPDATE refresh_tokens SET revoked_at=? WHERE family_id=? AND revoked_at IS NULL', [db.nowSql(), rec.family_id]);
    }
  }
  clearAuthCookies(req, res);
  res.json({ ok: true });
}));

app.get('/api/course', auth, wrap(async (req, res) => {
  const prog = await getUserProgression(req.uid);
  const topics = {};
  const wordsByTopic = new Map();
  const wordRows = await db.all('SELECT topic_id,id,en,ar,def_ar,emoji,sent_en,sent_ar,audio_url FROM words ORDER BY ord,id');
  for (const w of wordRows) {
    let arr = wordsByTopic.get(w.topic_id);
    if (!arr) { arr = []; wordsByTopic.set(w.topic_id, arr); }
    arr.push([w.en, w.ar, w.def_ar, w.emoji, w.sent_en, w.sent_ar, w.audio_url, w.id]);
  }
  const byLevelKeys = { A1: [], A2: [], B1: [], B2: [], C1: [], C2: [] };
  for (const topic of prog.topics) {
    const w = wordsByTopic.get(topic.id) || [];
    topics[topic.key] = { id: topic.id, t: topic.title, e: topic.emoji, level: topic.level, objective: topic.objective || '', w };
    if (byLevelKeys[topic.level]) byLevelKeys[topic.level].push(topic.key);
  }
  const daySlot = Math.floor(Date.now() / DAY_MS);
  const dailyByLevel = {};
  for (const lv of LEVELS) {
    const arr = byLevelKeys[lv];
    dailyByLevel[lv] = arr.length ? arr[daySlot % arr.length] : '';
  }
  const activeLv = prog.currentLevel || 'A1';
  const dailyKey = dailyByLevel[activeLv] || Object.keys(topics)[0] || '';
  const due = Number((await db.get('SELECT COUNT(*) AS n FROM user_word_reviews WHERE user_id=? AND due_at<=?', [req.uid, db.nowSql()]))?.n || 0);
  res.json({ topics, today: dailyKey, dailyByLevel, level: activeLv, unlockedLevel: prog.unlockedLevel, dueReviews: due });
}));

async function buildMePayload(userId, runner = db) {
  const prog = await getUserProgression(userId, runner);
  const user = prog.user;
  const y = new Date(Date.now() - DAY_MS).toISOString().slice(0, 10);
  const streak = user.last_active === today() || user.last_active === y ? Number(user.streak || 0) : 0;
  const savedRows = await runner.all(
    'SELECT w.en,w.ar,w.def_ar,w.emoji,w.sent_en,w.sent_ar FROM saved_words sw JOIN words w ON w.id=sw.word_id WHERE sw.user_id=? ORDER BY sw.created_at DESC',
    [userId]
  );
  const saved = savedRows.map(row => [row.en, row.ar]);
  const review = Number((await runner.get('SELECT COUNT(*) AS n FROM user_word_reviews WHERE user_id=? AND due_at<=?', [userId, db.nowSql()]))?.n || 0);

  return {
    userId: user.id,
    name: user.name,
    xp: Number(user.xp || 0),
    streak,
    done: prog.done,
    scores: prog.scores,
    saved,
    savedDetails: savedRows,
    level: prog.currentLevel,
    currentLevel: prog.currentLevel,
    unlockedLevel: prog.unlockedLevel,
    unlockedLevelIdx: prog.unlockedLevelIdx,
    currentTab: prog.currentTab,
    currentLessonKey: prog.currentLessonKey,
    currentStepIndex: prog.currentStepIndex,
    lastCompletedLessonKey: prog.lastCompletedLessonKey,
    lastCompletedScore: prog.lastCompletedScore,
    lastCompletedAt: prog.lastCompletedAt,
    shadowLessonIdx: prog.shadowLessonIdx,
    shadowWordIdx: prog.shadowWordIdx,
    completedLessonsCount: prog.completedLessonsCount,
    totalLessonsCount: prog.totalLessonsCount,
    completionPct: prog.completionPct,
    averageScore: prog.averageScore,
    nextLessonByLevel: prog.nextLessonByLevel,
    dailyGoal: Number(user.daily_goal || 10),
    role: user.role,
    dueReviews: review,
    voiceGender: user.voice_gender === 'male' ? 'male' : 'female',
    voiceSpeed: Number(user.voice_speed) || 1.0,
    voiceAccent: user.voice_accent === 'en-GB' ? 'en-GB' : 'en-US',
  };
}

app.get('/api/me', auth, wrap(async (req, res) => {
  res.json(await buildMePayload(req.uid));
}));

app.patch('/api/me', auth, wrap(async (req, res) => {
  const { level, dailyGoal, name, voiceGender, voiceSpeed, voiceAccent } = req.body || {};
  if (level !== undefined) {
    if (!validLevel(level)) return res.status(400).json({ error: 'المستوى غير صالح.' });
    const prog = await getUserProgression(req.uid);
    if (LEVELS.indexOf(level) > prog.unlockedLevelIdx) {
      return res.status(403).json({ error: 'لا يمكنك فتح هذا المستوى قبل إكمال المستوى السابق.' });
    }
  }
  if (dailyGoal !== undefined && ![5, 10, 15].includes(Number(dailyGoal))) return res.status(400).json({ error: 'الهدف اليومي يجب أن يكون 5 أو 10 أو 15 دقيقة.' });
  if (name !== undefined && (typeof name !== 'string' || !name.trim() || name.length > 80)) return res.status(400).json({ error: 'الاسم غير صالح.' });
  if (voiceGender !== undefined && !['female', 'male'].includes(voiceGender)) return res.status(400).json({ error: 'اختيار الصوت يجب أن يكون female أو male.' });
  if (voiceAccent !== undefined && !['en-US', 'en-GB'].includes(voiceAccent)) return res.status(400).json({ error: 'اختيار اللهجة غير صالح.' });
  let speedVal = null;
  if (voiceSpeed !== undefined) {
    const num = Number(voiceSpeed);
    if (!Number.isFinite(num) || num < 0.5 || num > 1.5) return res.status(400).json({ error: 'سرعة النطق يجب أن تكون بين 0.5 و 1.5.' });
    speedVal = Math.round(num * 100) / 100;
  }
  await db.run(
    'UPDATE users SET level=COALESCE(?,level),daily_goal=COALESCE(?,daily_goal),name=COALESCE(?,name),voice_gender=COALESCE(?,voice_gender),voice_speed=COALESCE(?,voice_speed),voice_accent=COALESCE(?,voice_accent) WHERE id=?',
    [level || null, dailyGoal === undefined ? null : Number(dailyGoal), name === undefined ? null : name.trim(), voiceGender || null, speedVal, voiceAccent || null, req.uid]
  );
  if (level) {
    await upsertProgressState(db, req.uid, { currentLevel: level });
  }
  res.json({ ok: true });
}));

app.put('/api/progress/state', auth, wrap(async (req, res) => {
  const { currentLevel, currentTab, currentLessonKey, currentStepIndex, shadowLessonIdx, shadowWordIdx } = req.body || {};
  const prog = await getUserProgression(req.uid);

  const patch = {};
  if (currentLevel !== undefined) {
    if (!validLevel(currentLevel)) return res.status(400).json({ error: 'المستوى غير صالح.' });
    if (LEVELS.indexOf(currentLevel) > prog.unlockedLevelIdx) {
      return res.status(403).json({ error: 'هذا المستوى مقفل حتى إكمال المستوى السابق.' });
    }
    patch.currentLevel = currentLevel;
  } else {
    patch.currentLevel = prog.currentLevel;
  }

  if (currentTab !== undefined) {
    if (!validTab(currentTab)) return res.status(400).json({ error: 'التبويب غير صالح.' });
    patch.currentTab = currentTab;
  } else {
    patch.currentTab = prog.currentTab;
  }

  if (currentLessonKey !== undefined) {
    if (currentLessonKey !== '' && currentLessonKey !== null) {
      if (!prog.topicByKey.has(currentLessonKey)) return res.status(404).json({ error: 'الدرس غير موجود.' });
      if (!prog.unlockedKeys.has(currentLessonKey)) {
        return res.status(403).json({ error: 'هذا الدرس مقفل حتى إكمال الدروس السابقة.' });
      }
    }
    patch.currentLessonKey = currentLessonKey || '';
  } else {
    patch.currentLessonKey = prog.currentLessonKey;
  }

  if (currentStepIndex !== undefined) {
    const stepNum = Math.trunc(Number(currentStepIndex));
    if (!Number.isFinite(stepNum) || stepNum < 0 || stepNum > 500) return res.status(400).json({ error: 'رقم الخطوة غير صالح.' });
    patch.currentStepIndex = stepNum;
  } else {
    patch.currentStepIndex = prog.currentStepIndex;
  }

  patch.shadowLessonIdx = shadowLessonIdx !== undefined ? Math.max(0, Math.min(500, Math.trunc(Number(shadowLessonIdx) || 0))) : prog.shadowLessonIdx;
  patch.shadowWordIdx = shadowWordIdx !== undefined ? Math.max(0, Math.min(500, Math.trunc(Number(shadowWordIdx) || 0))) : prog.shadowWordIdx;

  await upsertProgressState(db, req.uid, patch);
  if (patch.currentLevel && patch.currentLevel !== prog.user.level) {
    await db.run('UPDATE users SET level=? WHERE id=?', [patch.currentLevel, req.uid]);
  }
  res.json({ ok: true, state: patch });
}));

async function completeLessonForUser(userId, lessonKey, rawScore, rawAttemptId) {
  const prog = await getUserProgression(userId);
  const topic = prog.topicByKey.get(lessonKey);
  if (!topic) {
    const err = new Error('الدرس غير موجود.');
    err.status = 404;
    throw err;
  }
  if (!prog.unlockedKeys.has(topic.key)) {
    const err = new Error('يرجى إكمال الدروس السابقة بالترتيب قبل هذا الدرس.');
    err.status = 403;
    throw err;
  }

  const attemptKey = String(rawAttemptId || crypto.randomUUID()).slice(0, 80);
  const score = Math.max(0, Math.min(100, Math.round(Number(rawScore) || 100)));
  const day = today();
  const y = new Date(Date.now() - DAY_MS).toISOString().slice(0, 10);
  const streak = prog.user.last_active === day
    ? Number(prog.user.streak || 0)
    : (prog.user.last_active === y ? Number(prog.user.streak || 0) + 1 : 1);
  const wordCount = Number((await db.get('SELECT COUNT(*) AS n FROM words WHERE topic_id=?', [topic.id]))?.n || 0);
  const gain = Math.max(5, wordCount * 2);
  let awarded = 0;

  const now = db.nowSql();
  await db.transaction(async tx => {
    const attempt = await tx.run(
      'INSERT INTO lesson_attempts(user_id,topic_id,completed_date,attempt_key,score,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT(user_id,topic_id,completed_date) DO NOTHING',
      [userId, topic.id, day, attemptKey, score, now]
    );
    if (attempt.changes) {
      awarded = gain;
      await tx.run(
        'INSERT INTO progress(user_id,topic_id,stars,score,completed_at) VALUES(?,?,3,?,?) ON CONFLICT(user_id,topic_id) DO UPDATE SET stars=CASE WHEN progress.stars>3 THEN progress.stars ELSE 3 END, score=CASE WHEN excluded.score>progress.score THEN excluded.score ELSE progress.score END, completed_at=excluded.completed_at',
        [userId, topic.id, score, now]
      );
      if (awarded) {
        await tx.insert('INSERT INTO xp_events(user_id,amount,source,created_at) VALUES(?,?,?,?)', [userId, awarded, 'lesson:' + lessonKey, now]);
      }
      await tx.run('UPDATE users SET xp=xp+?,streak=?,last_active=? WHERE id=?', [awarded, streak, day, userId]);
    } else {
      await tx.run(
        'INSERT INTO progress(user_id,topic_id,stars,score,completed_at) VALUES(?,?,3,?,?) ON CONFLICT(user_id,topic_id) DO UPDATE SET stars=CASE WHEN progress.stars>3 THEN progress.stars ELSE 3 END, score=CASE WHEN excluded.score>progress.score THEN excluded.score ELSE progress.score END, completed_at=excluded.completed_at',
        [userId, topic.id, score, now]
      );
    }
  });

  // Compute updated progression after commit to advance checkpoint cleanly
  const after = await getUserProgression(userId);
  const levelTopics = after.byLevel[topic.level] || [];
  const nextInLevel = levelTopics.find(t => !after.done[t.key])?.key || '';
  let nextLevel = topic.level;
  let nextLessonKey = nextInLevel;
  if (!nextLessonKey) {
    const lvIdx = LEVELS.indexOf(topic.level);
    if (lvIdx >= 0 && lvIdx < LEVELS.length - 1 && after.unlockedLevelIdx > lvIdx) {
      nextLevel = LEVELS[lvIdx + 1];
      nextLessonKey = after.nextLessonByLevel[nextLevel] || after.byLevel[nextLevel]?.[0]?.key || topic.key;
    } else {
      nextLessonKey = topic.key;
    }
  }
  await upsertProgressState(db, userId, {
    currentLevel: nextLevel,
    currentTab: 'learn',
    currentLessonKey: nextLessonKey,
    currentStepIndex: 0,
    lastCompletedLessonKey: lessonKey,
    lastCompletedScore: score,
    lastCompletedAt: now,
  });
  await db.run('UPDATE users SET level=? WHERE id=?', [nextLevel, userId]);

  const updated = await db.get('SELECT xp,streak FROM users WHERE id=?', [userId]);
  return {
    xp: Number(updated.xp || 0),
    streak: Number(updated.streak || 0),
    gained: awarded,
    me: await buildMePayload(userId),
  };
}

app.post('/api/lessons/:key/complete', auth, wrap(async (req, res) => {
  const result = await completeLessonForUser(req.uid, req.params.key, req.body?.score, req.body?.attemptId);
  res.json(result);
}));

app.post('/api/progress/sync', auth, wrap(async (req, res) => {
  const { completions, state } = req.body || {};
  if (Array.isArray(completions)) {
    for (const item of completions.slice(0, 50)) {
      if (!item || typeof item.lessonKey !== 'string') continue;
      try {
        await completeLessonForUser(req.uid, item.lessonKey, item.score, item.attemptId);
      } catch (_) {}
    }
  }
  if (state && typeof state === 'object') {
    const prog = await getUserProgression(req.uid);
    const patch = {};
    if (validLevel(state.currentLevel) && LEVELS.indexOf(state.currentLevel) <= prog.unlockedLevelIdx) {
      patch.currentLevel = state.currentLevel;
    }
    if (validTab(state.currentTab)) patch.currentTab = state.currentTab;
    if (typeof state.currentLessonKey === 'string' && prog.unlockedKeys.has(state.currentLessonKey)) {
      patch.currentLessonKey = state.currentLessonKey;
    }
    if (state.currentStepIndex !== undefined) {
      patch.currentStepIndex = Math.max(0, Math.min(500, Math.trunc(Number(state.currentStepIndex) || 0)));
    }
    if (state.shadowLessonIdx !== undefined) {
      patch.shadowLessonIdx = Math.max(0, Math.min(500, Math.trunc(Number(state.shadowLessonIdx) || 0)));
    }
    if (state.shadowWordIdx !== undefined) {
      patch.shadowWordIdx = Math.max(0, Math.min(500, Math.trunc(Number(state.shadowWordIdx) || 0)));
    }
    if (Object.keys(patch).length) {
      await upsertProgressState(db, req.uid, patch);
    }
  }
  res.json({ ok: true, me: await buildMePayload(req.uid) });
}));

async function handleTts(req, res) {
  const src = req.method === 'POST' ? (req.body || {}) : (req.query || {});
  const text = src.text;
  const user = await db.get('SELECT voice_gender,voice_speed,voice_accent FROM users WHERE id=?', [req.uid]);
  const voice = src.voice || user?.voice_gender || 'female';
  const accent = src.accent || user?.voice_accent || 'en-US';
  const rate = src.rate !== undefined ? src.rate : (user?.voice_speed ?? 1.0);
  const result = await synthesizeSpeech({ text, voice, accent, rate });
  res.set({
    'Content-Type': result.contentType,
    'Cache-Control': 'public, max-age=86400',
    'X-Voice-Name': result.voiceName,
    'X-Audio-Cached': result.cached ? '1' : '0',
  });
  res.send(result.buffer);
}
app.get('/api/tts', auth, rateLimit(300, 60 * 1000), wrap(handleTts));
app.post('/api/tts', auth, rateLimit(300, 60 * 1000), wrap(handleTts));

app.get('/api/dialogues', auth, (req, res) => {
  const level = req.query.level;
  if (level && validLevel(level)) return res.json({ dialogues: DIALOGUES[level] || [] });
  res.json({ dialogues: DIALOGUES });
});

app.get('/api/stats', auth, wrap(async (req, res) => {
  const words = Number((await db.get('SELECT COUNT(DISTINCT word_id) AS n FROM user_word_reviews WHERE user_id=? AND mastery>=0.6', [req.uid]))?.n || 0);
  const lessons = Number((await db.get('SELECT COUNT(*) AS n FROM lesson_attempts WHERE user_id=?', [req.uid]))?.n || 0);
  const todayLessons = Number((await db.get('SELECT COUNT(*) AS n FROM lesson_attempts WHERE user_id=? AND completed_date=?', [req.uid, today()]))?.n || 0);
  res.json({ wordsLearned: words, lessonsCompleted: lessons, lessonsToday: todayLessons });
}));

app.get('/api/lessons/today', auth, wrap(async (req, res) => {
  const prog = await getUserProgression(req.uid);
  const eligible = prog.topics.filter(t => LEVELS.indexOf(t.level) <= prog.unlockedLevelIdx);
  const topic = eligible.length ? eligible[Math.floor(Date.now() / DAY_MS) % eligible.length] : null;
  res.json({ lesson: topic || null });
}));

app.post('/api/saved', auth, wrap(async (req, res) => {
  const { en, on } = req.body || {};
  if (typeof en !== 'string') return res.status(400).json({ error: 'الكلمة مطلوبة.' });
  const word = await db.get('SELECT id FROM words WHERE LOWER(en)=LOWER(?) ORDER BY id LIMIT 1', [en.trim()]);
  if (!word) return res.status(404).json({ error: 'الكلمة غير موجودة.' });
  if (on) {
    await db.run('INSERT INTO saved_words(user_id,word_id,created_at) VALUES(?,?,?) ON CONFLICT(user_id,word_id) DO NOTHING', [req.uid, word.id, db.nowSql()]);
  } else {
    await db.run('DELETE FROM saved_words WHERE user_id=? AND word_id=?', [req.uid, word.id]);
  }
  res.json({ ok: true });
}));

app.get('/api/reviews', auth, wrap(async (req, res) => {
  const rows = await db.all(
    `SELECT w.id,w.en,w.ar,w.def_ar,w.emoji,w.sent_en,w.sent_ar,r.correct_count,r.wrong_count,r.mastery,r.due_at
     FROM user_word_reviews r JOIN words w ON w.id=r.word_id WHERE r.user_id=? AND r.due_at<=? ORDER BY r.due_at LIMIT 100`,
    [req.uid, db.nowSql()]
  );
  res.json({ reviews: rows });
}));

app.post('/api/reviews/:wordId', auth, wrap(async (req, res) => {
  const id = Number(req.params.wordId);
  const correct = req.body?.correct;
  if (!Number.isSafeInteger(id) || typeof correct !== 'boolean') return res.status(400).json({ error: 'إجابة المراجعة غير صالحة.' });
  if (!(await db.get('SELECT 1 FROM words WHERE id=?', [id]))) return res.status(404).json({ error: 'الكلمة غير موجودة.' });
  const current = await db.get('SELECT interval_step,correct_count,wrong_count FROM user_word_reviews WHERE user_id=? AND word_id=?', [req.uid, id]) || { interval_step: 0, correct_count: 0, wrong_count: 0 };
  const intervals = [1, 3, 7, 14, 30];
  const step = correct ? Math.min(Number(current.interval_step) + 1, intervals.length - 1) : 0;
  const dueDate = db.nowSql(correct ? intervals[step] * DAY_MS : 10 * 60 * 1000);
  const correctCount = Number(current.correct_count) + (correct ? 1 : 0);
  const wrongCount = Number(current.wrong_count) + (correct ? 0 : 1);
  const mastery = Math.max(0, Math.min(1, (correctCount - wrongCount * 0.5) / Math.max(1, correctCount + wrongCount)));
  const now = db.nowSql();
  await db.run(
    `INSERT INTO user_word_reviews(user_id,word_id,correct_count,wrong_count,interval_step,mastery,last_reviewed_at,due_at)
     VALUES(?,?,?,?,?,?,?,?)
     ON CONFLICT(user_id,word_id) DO UPDATE SET correct_count=excluded.correct_count,wrong_count=excluded.wrong_count,interval_step=excluded.interval_step,mastery=excluded.mastery,last_reviewed_at=excluded.last_reviewed_at,due_at=excluded.due_at`,
    [req.uid, id, correctCount, wrongCount, step, mastery, now, dueDate]
  );
  res.json({ ok: true, dueAt: dueDate, mastery, intervalDays: correct ? intervals[step] : 0 });
}));

app.get('/api/leaderboard', auth, wrap(async (req, res) => {
  const rows = await db.all(
    'SELECT u.name,SUM(x.amount) AS xp FROM xp_events x JOIN users u ON u.id=x.user_id WHERE x.created_at>=? GROUP BY u.id,u.name ORDER BY xp DESC LIMIT 20',
    [db.nowSql(-7 * DAY_MS)]
  );
  res.json(rows.map(r => ({ name: r.name, xp: Number(r.xp || 0) })));
}));

app.get('/api/videos', auth, wrap(async (req, res) => {
  const topicKey = req.query.topic;
  const base = 'SELECT v.* FROM video_clips v WHERE v.is_published=1';
  const clips = topicKey
    ? await db.all(base + ' AND v.topic_id=(SELECT id FROM topics WHERE key=?) ORDER BY v.id DESC', [topicKey])
    : await db.all(base + ' ORDER BY v.id DESC LIMIT 50');
  const videos = [];
  for (const v of clips) {
    const lines = await db.all(
      'SELECT id,line_order AS ord,start_seconds AS start,end_seconds AS end,text_en AS en,text_ar AS ar,target_word AS target FROM video_lines WHERE clip_id=? ORDER BY line_order',
      [v.id]
    );
    videos.push({ ...v, words: JSON.parse(v.words_json || '[]'), lines });
  }
  res.json({ videos });
}));

// Admin APIs
app.get('/api/admin/topics', admin, wrap(async (req, res) => res.json({ topics: await db.all('SELECT * FROM topics ORDER BY ord,id') })));
app.post('/api/admin/topics', admin, wrap(async (req, res) => {
  const topic = req.body;
  if (!topic || !validKey(topic.key) || typeof topic.title !== 'string' || !topic.title.trim() || !validateWords(topic.words) || (topic.level && !validLevel(topic.level))) {
    return res.status(400).json({ error: 'تحقق من المفتاح والعنوان والمستوى والكلمات.' });
  }
  const order = Number((await db.get('SELECT COALESCE(MAX(ord),-1)+1 AS n FROM topics'))?.n || 0);
  await db.transaction(async tx => addTopic(tx, { ...topic, title: topic.title.trim() }, order));
  res.status(201).json({ ok: true });
}));

app.put('/api/admin/topics/:key', admin, wrap(async (req, res) => {
  const key = req.params.key;
  const topic = await db.get('SELECT id FROM topics WHERE key=?', [key]);
  if (!topic) return res.status(404).json({ error: 'الدرس غير موجود.' });
  const { title, emoji, level, objective, words, ord, is_published: isPublished } = req.body || {};
  if (level !== undefined && !validLevel(level)) return res.status(400).json({ error: 'المستوى غير صالح.' });
  if (words !== undefined && !validateWords(words)) return res.status(400).json({ error: 'قائمة الكلمات غير صالحة.' });
  await db.transaction(async tx => {
    await tx.run(
      'UPDATE topics SET title=COALESCE(?,title),emoji=COALESCE(?,emoji),level=COALESCE(?,level),objective=COALESCE(?,objective),ord=COALESCE(?,ord),is_published=COALESCE(?,is_published) WHERE id=?',
      [title || null, emoji || null, level || null, objective === undefined ? null : objective, ord === undefined ? null : Number(ord), isPublished === undefined ? null : (isPublished ? 1 : 0), topic.id]
    );
    if (words) {
      for (let i = 0; i < words.length; i++) {
        const w = words[i];
        const existing = await tx.get('SELECT id FROM words WHERE topic_id=? AND LOWER(en)=LOWER(?)', [topic.id, w[0]]);
        if (existing) {
          await tx.run('UPDATE words SET ar=?,def_ar=?,emoji=?,sent_en=?,sent_ar=?,audio_url=? WHERE id=?', [w[1], w[2] || '', w[3] || '📘', w[4] || '', w[5] || '', w[6] || null, existing.id]);
        } else {
          await tx.insert('INSERT INTO words(topic_id,en,ar,def_ar,emoji,sent_en,sent_ar,ord,audio_url) VALUES(?,?,?,?,?,?,?,?,?)', [topic.id, w[0], w[1], w[2] || '', w[3] || '📘', w[4] || '', w[5] || '', i, w[6] || null]);
        }
      }
    }
  });
  res.json({ ok: true });
}));

app.delete('/api/admin/topics/:key', admin, wrap(async (req, res) => {
  const result = await db.run('UPDATE topics SET is_published=0 WHERE key=?', [req.params.key]);
  if (!result.changes) return res.status(404).json({ error: 'الدرس غير موجود.' });
  res.json({ ok: true, archived: true });
}));

async function cleanClip(input) {
  const c = input || {};
  if (!String(c.title || '').trim() || !String(c.source || '').trim() || !String(c.url || '').trim() || !String(c.license || '').trim() || !validLevel(c.level || 'A1')) {
    throw new Error('بيانات الفيديو والترخيص والمستوى مطلوبة.');
  }
  let parsed;
  try { parsed = new URL(c.url); } catch (_) { throw new Error('رابط الفيديو غير صالح.'); }
  if (!['https:'].includes(parsed.protocol)) throw new Error('يجب استخدام رابط HTTPS.');
  const words = Array.isArray(c.words) ? c.words : [];
  if (words.length > 100 || !Array.isArray(c.lines || [])) throw new Error('بيانات الكلمات أو الجمل غير صالحة.');
  const topicRow = c.topicKey ? await db.get('SELECT id FROM topics WHERE key=?', [c.topicKey]) : null;
  return {
    title: String(c.title).trim().slice(0, 200),
    source: String(c.source).trim().slice(0, 120),
    url: parsed.toString(),
    license: String(c.license).trim().slice(0, 300),
    duration: Number(c.duration) || null,
    start: Math.max(0, Number(c.start) || 0),
    end: c.end == null ? null : Math.max(0, Number(c.end)),
    level: c.level || 'A1',
    words,
    defaultSpeed: [0.5, 0.75, 1, 1.25].includes(Number(c.defaultSpeed)) ? Number(c.defaultSpeed) : 1,
    published: !!c.published,
    topicId: topicRow?.id || null,
    lines: c.lines || [],
  };
}

app.get('/api/admin/videos', admin, wrap(async (req, res) => res.json({ videos: await db.all('SELECT * FROM video_clips ORDER BY id DESC') })));
app.post('/api/admin/videos', admin, wrap(async (req, res) => {
  let c;
  try { c = await cleanClip(req.body); } catch (e) { return res.status(400).json({ error: e.message }); }
  const id = await db.transaction(async tx => {
    const r = await tx.insert(
      'INSERT INTO video_clips(topic_id,title,source,url,license,duration_seconds,start_seconds,end_seconds,level,words_json,default_speed,is_published,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      [c.topicId, c.title, c.source, c.url, c.license, c.duration, c.start, c.end, c.level, JSON.stringify(c.words), c.defaultSpeed, c.published ? 1 : 0, db.nowSql(), db.nowSql()]
    );
    for (let i = 0; i < c.lines.length; i++) {
      const l = c.lines[i];
      if (typeof l.en === 'string' && typeof l.ar === 'string') {
        await tx.insert('INSERT INTO video_lines(clip_id,line_order,start_seconds,end_seconds,text_en,text_ar,target_word) VALUES(?,?,?,?,?,?,?)', [r.lastInsertRowid, i, Number(l.start) || null, Number(l.end) || null, l.en, l.ar, l.target || null]);
      }
    }
    return r.lastInsertRowid;
  });
  res.status(201).json({ ok: true, id });
}));

app.put('/api/admin/videos/:id', admin, wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id)) return res.status(400).json({ error: 'معرّف غير صالح.' });
  let c;
  try { c = await cleanClip(req.body); } catch (e) { return res.status(400).json({ error: e.message }); }
  if (!(await db.get('SELECT id FROM video_clips WHERE id=?', [id]))) return res.status(404).json({ error: 'الفيديو غير موجود.' });
  await db.transaction(async tx => {
    await tx.run(
      'UPDATE video_clips SET topic_id=?,title=?,source=?,url=?,license=?,duration_seconds=?,start_seconds=?,end_seconds=?,level=?,words_json=?,default_speed=?,is_published=?,updated_at=? WHERE id=?',
      [c.topicId, c.title, c.source, c.url, c.license, c.duration, c.start, c.end, c.level, JSON.stringify(c.words), c.defaultSpeed, c.published ? 1 : 0, db.nowSql(), id]
    );
    await tx.run('DELETE FROM video_lines WHERE clip_id=?', [id]);
    for (let i = 0; i < c.lines.length; i++) {
      const l = c.lines[i];
      if (typeof l.en === 'string' && typeof l.ar === 'string') {
        await tx.insert('INSERT INTO video_lines(clip_id,line_order,start_seconds,end_seconds,text_en,text_ar,target_word) VALUES(?,?,?,?,?,?,?)', [id, i, Number(l.start) || null, Number(l.end) || null, l.en, l.ar, l.target || null]);
      }
    }
  });
  res.json({ ok: true });
}));

app.delete('/api/admin/videos/:id', admin, wrap(async (req, res) => {
  const result = await db.run('DELETE FROM video_clips WHERE id=?', [Number(req.params.id)]);
  if (!result.changes) return res.status(404).json({ error: 'الفيديو غير موجود.' });
  res.json({ ok: true });
}));

app.get('/api/admin/stats', admin, wrap(async (req, res) => res.json({
  users: Number((await db.get('SELECT COUNT(*) AS n FROM users'))?.n || 0),
  lessons: Number((await db.get('SELECT COUNT(*) AS n FROM lesson_attempts'))?.n || 0),
  topics: Number((await db.get('SELECT COUNT(*) AS n FROM topics WHERE is_published=1'))?.n || 0),
  videos: Number((await db.get('SELECT COUNT(*) AS n FROM video_clips WHERE is_published=1'))?.n || 0),
})));

app.use('/api', (req, res) => res.status(404).json({ error: 'المسار غير موجود.' }));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: production ? '1h' : 0 }));
app.get(/^\/(?!api\/).*/, (req, res, next) => {
  if (!req.accepts('html')) return next();
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});
app.use((error, req, res, next) => {
  console.error('[server error]', error?.message || error);
  if (res.headersSent) return next(error);
  const status = error.status || (error.type === 'entity.too.large' ? 413 : 500);
  res.status(status).json({ error: status === 500 ? 'حدث خطأ في الخادم.' : error.message });
});

if (process.argv.includes('--seed-only')) {
  ready.then(async () => {
    await db.close();
    process.exit(0);
  }).catch(async err => {
    console.error('[seed error]', err);
    await db.close();
    process.exit(1);
  });
} else {
  const server = app.listen(PORT, '0.0.0.0', () => console.log(`Learn English listening on 0.0.0.0:${PORT}; Engine: ${db.engine}`));
  let shuttingDown = false;
  function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal || 'shutdown'}, closing server...`);
    const forceTimer = setTimeout(() => { db.close().finally(() => process.exit(1)); }, 5000);
    forceTimer.unref();
    server.close(() => { clearTimeout(forceTimer); db.close().finally(() => process.exit(0)); });
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
  }
  process.on('unhandledRejection', reason => console.error('[unhandledRejection]', reason?.message || reason));
  // On Netlify Server the platform manages shutdown (see netlify/server/index.mjs).
  if (!process.env.NETLIFY_SERVER) {
    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('uncaughtException', err => { console.error('[uncaughtException]', err?.message || err); shutdown('uncaughtException'); });
  }
  module.exports = { app, db, server, ready };
}
