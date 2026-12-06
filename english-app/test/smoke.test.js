const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const http = require('node:http');

const root = path.join(__dirname, '..');

function request(port, route, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: route,
      method,
      headers: {
        ...(data ? { 'content-type': 'application/json', 'content-length': data.length } : {}),
        ...headers,
      },
    }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        let json;
        try { json = JSON.parse(buf.toString('utf8')); } catch (_) {}
        resolve({ status: res.statusCode, headers: res.headers, body: json, buffer: buf });
      });
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

test('600 unique CEFR lessons across A1-C2 with zero duplicates', () => {
  const seed = require('../seed.json');
  assert.equal(seed.length, 600);
  const byLevel = { A1: 0, A2: 0, B1: 0, B2: 0, C1: 0, C2: 0 };
  const keys = new Set(), titles = new Set(), words = new Set(), sents = new Set();
  for (const lesson of seed) {
    assert.ok(byLevel[lesson.level] !== undefined);
    byLevel[lesson.level]++;
    assert.ok(!keys.has(lesson.key), `Duplicate key ${lesson.key}`);
    keys.add(lesson.key);
    assert.ok(!titles.has(lesson.title.toLowerCase()), `Duplicate title ${lesson.title}`);
    titles.add(lesson.title.toLowerCase());
    assert.ok(Array.isArray(lesson.words) && lesson.words.length >= 5, `Lesson ${lesson.key} missing words`);
    for (const w of lesson.words) {
      const ew = w[0].toLowerCase().trim();
      const es = (w[4] || '').toLowerCase().trim();
      assert.ok(ew && w[1], `Invalid word in ${lesson.key}`);
      assert.ok(!words.has(ew), `Duplicate word ${ew}`);
      words.add(ew);
      assert.ok(es && w[5], `Missing sentence in ${lesson.key}:${ew}`);
      assert.ok(!sents.has(es), `Duplicate sentence ${es}`);
      sents.add(es);
    }
  }
  assert.deepEqual(byLevel, { A1: 100, A2: 100, B1: 100, B2: 100, C1: 100, C2: 100 });
});

test('account, 600-lesson course, Neural TTS female & male across A1-C2, voice settings, dialogues, and reviews', async t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-english-'));
  const port = Number(process.env.TEST_PORT) || 3100 + Math.floor(Math.random() * 1000);
  const dbFile = path.join(temp, 'state.db');
  const child = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PORT: String(port),
      DB_FILE: dbFile,
      JWT_SECRET: 'test-secret-with-more-than-thirty-two-characters',
      ADMIN_KEY: 'test-admin-key-long-enough',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', x => logs += x);
  child.stderr.on('data', x => logs += x);
  t.after(() => {
    child.kill('SIGTERM');
    fs.rmSync(temp, { recursive: true, force: true });
  });

  let healthy = false;
  for (let i = 0; i < 50; i++) {
    try {
      if ((await request(port, '/api/health')).status === 200) { healthy = true; break; }
    } catch (_) {}
    await new Promise(r => setTimeout(r, 100));
  }
  assert.equal(healthy, true, logs);

  const email = `test-${Date.now()}@example.test`;
  const register = await request(port, '/api/register', {
    method: 'POST',
    body: { email, password: 'safe-password-123', name: 'Test Learner', level: 'A1', dailyGoal: 5 },
  });
  assert.equal(register.status, 201);
  const auth = { authorization: `Bearer ${register.body.token}` };

  // Course includes all 600 lessons across all 6 levels
  const course = await request(port, '/api/course', { headers: auth });
  assert.equal(course.status, 200);
  assert.equal(Object.keys(course.body.topics).length, 600);
  assert.ok(course.body.topics.home.w.length > 0);
  assert.ok(course.body.topics['c2-99'].w.length > 0);
  assert.ok(course.body.dailyByLevel.C2);

  // Voice preference persistence
  const meInitial = await request(port, '/api/me', { headers: auth });
  assert.equal(meInitial.body.voiceGender, 'female');
  assert.equal(meInitial.body.voiceSpeed, 1);

  const patchVoice = await request(port, '/api/me', {
    method: 'PATCH',
    headers: auth,
    body: { voiceGender: 'male', voiceSpeed: 0.85, voiceAccent: 'en-US' },
  });
  assert.equal(patchVoice.status, 200);

  const meUpdated = await request(port, '/api/me', { headers: auth });
  assert.equal(meUpdated.body.voiceGender, 'male');
  assert.equal(meUpdated.body.voiceSpeed, 0.85);

  // Dialogues across all levels
  const dlgs = await request(port, '/api/dialogues', { headers: auth });
  assert.equal(dlgs.status, 200);
  for (const lv of ['A1', 'A2', 'B1', 'B2', 'C1', 'C2']) {
    assert.ok(dlgs.body.dialogues[lv].length >= 3, `Missing dialogues for ${lv}`);
  }

  // Neural TTS verification: female + male across levels + cache hit + validation
  const ttsBad = await request(port, '/api/tts?text=', { headers: auth });
  assert.equal(ttsBad.status, 400);

  const samples = [
    ['A1', 'female', course.body.topics.home.w[0][4]],
    ['A2', 'male', course.body.topics['introductions-a2'].w[0][4]],
    ['B1', 'female', course.body.topics['travel-b1'].w[0][4]],
    ['B2', 'male', course.body.topics['work-b2'].w[0][4]],
    ['C1', 'female', course.body.topics['ideas-c1'].w[0][4]],
    ['C2', 'male', course.body.topics['fluency-c2'].w[0][4]],
  ];
  for (const [lv, voice, text] of samples) {
    const res = await request(port, `/api/tts?text=${encodeURIComponent(text)}&voice=${voice}&rate=0.9`, { headers: auth });
    assert.equal(res.status, 200, `TTS failed for ${lv} ${voice}`);
    assert.ok(res.buffer.length > 2000, `TTS audio too small for ${lv} ${voice}: ${res.buffer.length}`);
    assert.ok(String(res.headers['content-type']).includes('audio/'), 'Invalid audio content-type');
  }
  const cachedRes = await request(port, `/api/tts?text=${encodeURIComponent(samples[0][2])}&voice=female&rate=0.9`, { headers: auth });
  assert.equal(cachedRes.status, 200);
  assert.equal(cachedRes.headers['x-audio-cached'], '1');

  // Reviews, saved words, completion, and admin checks
  const wordId = course.body.topics.home.w[0][7];
  const review = await request(port, `/api/reviews/${wordId}`, { method: 'POST', headers: auth, body: { correct: false } });
  assert.equal(review.status, 200);
  assert.equal(review.body.intervalDays, 0);

  const saved = await request(port, '/api/saved', { method: 'POST', headers: auth, body: { en: course.body.topics.home.w[0][0], on: true } });
  assert.equal(saved.status, 200);

  const lesson = await request(port, '/api/lessons/home/complete', { method: 'POST', headers: auth, body: { score: 100, attemptId: 'test-attempt' } });
  assert.equal(lesson.status, 200);
  assert.ok(lesson.body.gained > 0);

  assert.equal((await request(port, '/api/admin/topics')).status, 403);
  const added = await request(port, '/api/admin/topics', {
    method: 'POST',
    headers: { 'x-admin-key': 'test-admin-key-long-enough' },
    body: { key: 'test-topic', title: 'Test topic', level: 'A1', words: [['test-word-extra', 'اختبار', '', '📝', 'This is an extra test sentence', 'هذه جملة اختبار إضافية']] },
  });
  assert.equal(added.status, 201);

  const login = await request(port, '/api/login', { method: 'POST', body: { email, password: 'safe-password-123' } });
  assert.equal(login.status, 200);
});

test('auth: validation, duplicate check, forgot/reset password, and Google RS256 sign-in + account linking', async t => {
  const crypto = require('node:crypto');
  const jwt = require('../node_modules/jsonwebtoken');
  const fbCfg = require('../../firebase-applet-config.json');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-english-auth-'));
  const mailDir = path.join(temp, 'mail');
  fs.mkdirSync(mailDir);

  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const certServer = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'public, max-age=300' });
    res.end(JSON.stringify({ 'test-kid-1': publicKey }));
  });
  await new Promise(resolve => certServer.listen(0, '127.0.0.1', resolve));
  const certPort = certServer.address().port;

  const port = Number(process.env.TEST_PORT_AUTH) || 4100 + Math.floor(Math.random() * 1000);
  const child = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PORT: String(port),
      DB_FILE: path.join(temp, 'state.db'),
      JWT_SECRET: 'test-secret-with-more-than-thirty-two-characters',
      ADMIN_KEY: 'test-admin-key-long-enough',
      TEST_GOOGLE_CERTS_URL: `http://127.0.0.1:${certPort}/certs`,
      TEST_MAIL_DIR: mailDir,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', x => logs += x);
  child.stderr.on('data', x => logs += x);
  t.after(() => {
    child.kill('SIGTERM');
    certServer.close();
    fs.rmSync(temp, { recursive: true, force: true });
  });

  let healthy = false;
  for (let i = 0; i < 50; i++) {
    try {
      if ((await request(port, '/api/health')).status === 200) { healthy = true; break; }
    } catch (_) {}
    await new Promise(r => setTimeout(r, 100));
  }
  assert.equal(healthy, true, logs);

  // 1. Public auth config endpoint
  const cfgRes = await request(port, '/api/auth/config');
  assert.equal(cfgRes.status, 200);
  assert.equal(cfgRes.body.googleEnabled, true);
  assert.equal(cfgRes.body.firebase.projectId, fbCfg.projectId);

  // 2. Register, validation & duplicate prevention
  const email = 'learner@example.test';
  const badReg = await request(port, '/api/register', {
    method: 'POST',
    body: { email, password: 'short', name: 'A' },
  });
  assert.equal(badReg.status, 400);

  const reg = await request(port, '/api/register', {
    method: 'POST',
    body: { email, password: 'Password123!', confirmPassword: 'Password123!', name: 'Ali Ahmed' },
  });
  assert.equal(reg.status, 201);
  assert.ok(reg.body.token);

  const dupReg = await request(port, '/api/register', {
    method: 'POST',
    body: { email: 'LEARNER@example.test', password: 'Password123!', name: 'Dup' },
  });
  assert.equal(dupReg.status, 409);

  // Earn XP before linking Google to verify existing data is preserved
  const complete = await request(port, '/api/lessons/home/complete', {
    method: 'POST',
    headers: { authorization: `Bearer ${reg.body.token}` },
    body: { score: 100, attemptId: 'auth-test-1' },
  });
  assert.equal(complete.status, 200);
  const earnedXp = complete.body.xp;
  assert.ok(earnedXp > 0);

  // 3. Login validation & wrong password rejection
  assert.equal((await request(port, '/api/login', { method: 'POST', body: { email: '', password: '' } })).status, 400);
  assert.equal((await request(port, '/api/login', { method: 'POST', body: { email, password: 'wrong-password' } })).status, 401);
  assert.equal((await request(port, '/api/login', { method: 'POST', body: { email, password: 'Password123!' } })).status, 200);

  // 4. Forgot password & reset password lifecycle
  const forgot = await request(port, '/api/forgot-password', { method: 'POST', body: { email } });
  assert.equal(forgot.status, 200);
  assert.equal(forgot.body.ok, true);
  assert.equal(forgot.body.token, undefined);
  const files = fs.readdirSync(mailDir);
  assert.equal(files.length, 1);
  const mailPayload = JSON.parse(fs.readFileSync(path.join(mailDir, files[0]), 'utf8'));
  assert.ok(mailPayload.rawToken && mailPayload.rawToken.length === 64);

  const resetOk = await request(port, '/api/reset-password', {
    method: 'POST',
    body: { token: mailPayload.rawToken, password: 'NewPassword456!', confirmPassword: 'NewPassword456!' },
  });
  assert.equal(resetOk.status, 200);
  // Cannot reuse token
  const resetReuse = await request(port, '/api/reset-password', {
    method: 'POST',
    body: { token: mailPayload.rawToken, password: 'AnotherPassword789!' },
  });
  assert.equal(resetReuse.status, 400);
  assert.equal((await request(port, '/api/login', { method: 'POST', body: { email, password: 'Password123!' } })).status, 401);
  assert.equal((await request(port, '/api/login', { method: 'POST', body: { email, password: 'NewPassword456!' } })).status, 200);

  // 5. Google Sign-In RS256 verification: reject forged token
  assert.equal((await request(port, '/api/auth/google', { method: 'POST', body: { idToken: 'bad.token.here' } })).status, 401);

  const signGoogleJwt = claims => jwt.sign(claims, privateKey, {
    algorithm: 'RS256',
    keyid: 'test-kid-1',
    audience: fbCfg.projectId,
    issuer: `https://securetoken.google.com/${fbCfg.projectId}`,
    expiresIn: '10m',
  });

  // 6. Link existing email user via Google without losing XP or creating duplicate
  const linkedToken = signGoogleJwt({ sub: 'google-uid-existing', email, email_verified: true, name: 'Ali Google' });
  const linkRes = await request(port, '/api/auth/google', { method: 'POST', body: { idToken: linkedToken } });
  assert.equal(linkRes.status, 200);
  assert.equal(linkRes.body.isNew, false);
  const meAfterLink = await request(port, '/api/me', { headers: { authorization: `Bearer ${linkRes.body.token}` } });
  assert.equal(meAfterLink.status, 200);
  assert.equal(meAfterLink.body.xp, earnedXp);
  assert.equal(meAfterLink.body.name, 'Ali Ahmed');

  // Password login STILL works after Google link
  assert.equal((await request(port, '/api/login', { method: 'POST', body: { email, password: 'NewPassword456!' } })).status, 200);

  // 7. Brand new Google user created once & reused on repeat sign-in
  const newGoogleJwt = signGoogleJwt({ sub: 'google-uid-fresh', email: 'freshgoogle@example.test', email_verified: true, name: 'Sara Google' });
  const g1 = await request(port, '/api/auth/google', { method: 'POST', body: { idToken: newGoogleJwt } });
  assert.equal(g1.status, 200);
  assert.equal(g1.body.isNew, true);

  // Password login on Google-only account returns helpful 401 (never crashes)
  const gPwAttempt = await request(port, '/api/login', { method: 'POST', body: { email: 'freshgoogle@example.test', password: 'anything' } });
  assert.equal(gPwAttempt.status, 401);

  const g2 = await request(port, '/api/auth/google', { method: 'POST', body: { idToken: newGoogleJwt } });
  assert.equal(g2.status, 200);
  assert.equal(g2.body.isNew, false);

  const adminStats = await request(port, '/api/admin/stats', { headers: { 'x-admin-key': 'test-admin-key-long-enough' } });
  assert.equal(adminStats.status, 200);
  assert.equal(adminStats.body.users, 2);
});

test('persistent HttpOnly cookies, refresh rotation across restart, progression locks, and two-account isolated progress', async t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-english-persist-'));
  const dbFile = path.join(temp, 'persist.db');
  const startServer = async port => {
    const child = spawn(process.execPath, ['server.js'], {
      cwd: root,
      env: {
        ...process.env,
        NODE_ENV: 'test',
        PORT: String(port),
        DB_FILE: dbFile,
        // Intentionally NO fixed JWT_SECRET so restart exercises DB-backed refresh rotation across new server secret
        JWT_SECRET: '',
        ADMIN_KEY: 'test-admin-key-long-enough',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let logs = '';
    child.stdout.on('data', x => logs += x);
    child.stderr.on('data', x => logs += x);
    let healthy = false;
    for (let i = 0; i < 60; i++) {
      try {
        if ((await request(port, '/api/health')).status === 200) { healthy = true; break; }
      } catch (_) {}
      await new Promise(r => setTimeout(r, 100));
    }
    assert.equal(healthy, true, logs);
    return child;
  };

  const extractCookies = setCookieHeader => {
    const map = {};
    for (const raw of (setCookieHeader || [])) {
      const [nv] = raw.split(';');
      const eq = nv.indexOf('=');
      if (eq > 0) map[nv.slice(0, eq).trim()] = nv.slice(eq + 1).trim();
    }
    return map;
  };
  const cookieHeader = jar => Object.entries(jar).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join('; ');

  const port1 = 5100 + Math.floor(Math.random() * 500);
  let child1 = await startServer(port1);
  t.after(() => {
    try { child1?.kill('SIGTERM'); } catch (_) {}
    fs.rmSync(temp, { recursive: true, force: true });
  });

  // 1. HTTPS proxy header emits HttpOnly; Secure; SameSite=None; Partitioned cookies
  const regA = await request(port1, '/api/register', {
    method: 'POST',
    headers: { 'x-forwarded-proto': 'https', 'x-requested-with': 'XMLHttpRequest' },
    body: { email: 'usera@example.test', password: 'PasswordA123!', confirmPassword: 'PasswordA123!', name: 'User Alpha', remember: true },
  });
  assert.equal(regA.status, 201);
  const rawSetCookiesA = regA.headers['set-cookie'] || [];
  assert.ok(rawSetCookiesA.some(c => c.startsWith('le_at=') && /HttpOnly/i.test(c) && /Secure/i.test(c) && /SameSite=None/i.test(c) && /Partitioned/i.test(c)));
  assert.ok(rawSetCookiesA.some(c => c.startsWith('le_rt=') && /Max-Age=31536000/i.test(c) && /HttpOnly/i.test(c)));
  let jarA = extractCookies(rawSetCookiesA);

  // Determine ordered A1 lessons
  const courseA = await request(port1, '/api/course', {
    headers: { cookie: cookieHeader(jarA), 'x-requested-with': 'XMLHttpRequest' },
  });
  assert.equal(courseA.status, 200);
  const a1Keys = Object.entries(courseA.body.topics).filter(([, v]) => v.level === 'A1').map(([k]) => k);
  const b2Key = Object.entries(courseA.body.topics).find(([, v]) => v.level === 'B2')[0];

  // 2. Progression locks: User A cannot skip ahead to lesson 10 or level B2
  const skipLesson = await request(port1, `/api/lessons/${a1Keys[9]}/complete`, {
    method: 'POST',
    headers: { cookie: cookieHeader(jarA), 'x-requested-with': 'XMLHttpRequest' },
    body: { score: 100 },
  });
  assert.equal(skipLesson.status, 403);
  const skipLevel = await request(port1, '/api/me', {
    method: 'PATCH',
    headers: { cookie: cookieHeader(jarA), 'x-requested-with': 'XMLHttpRequest' },
    body: { level: 'B2' },
  });
  assert.equal(skipLevel.status, 403);
  const skipLevelLesson = await request(port1, `/api/lessons/${b2Key}/complete`, {
    method: 'POST',
    headers: { cookie: cookieHeader(jarA), 'x-requested-with': 'XMLHttpRequest' },
    body: { score: 100 },
  });
  assert.equal(skipLevelLesson.status, 403);

  // User A completes lesson 0 and lesson 1, and leaves checkpoint at lesson 2 step 4
  const cA0 = await request(port1, `/api/lessons/${a1Keys[0]}/complete`, {
    method: 'POST',
    headers: { cookie: cookieHeader(jarA), 'x-requested-with': 'XMLHttpRequest' },
    body: { score: 90, attemptId: 'a-0' },
  });
  assert.equal(cA0.status, 200);
  const cA1 = await request(port1, `/api/lessons/${a1Keys[1]}/complete`, {
    method: 'POST',
    headers: { cookie: cookieHeader(jarA), 'x-requested-with': 'XMLHttpRequest' },
    body: { score: 100, attemptId: 'a-1' },
  });
  assert.equal(cA1.status, 200);
  const stA = await request(port1, '/api/progress/state', {
    method: 'PUT',
    headers: { cookie: cookieHeader(jarA), 'x-requested-with': 'XMLHttpRequest' },
    body: { currentLevel: 'A1', currentTab: 'learn', currentLessonKey: a1Keys[2], currentStepIndex: 4 },
  });
  assert.equal(stA.status, 200);

  // 3. Register User B independently (Account B) & complete ONLY lesson 0 with score 67
  const regB = await request(port1, '/api/register', {
    method: 'POST',
    headers: { 'x-requested-with': 'XMLHttpRequest' },
    body: { email: 'userb@example.test', password: 'PasswordB123!', confirmPassword: 'PasswordB123!', name: 'User Beta', remember: true },
  });
  assert.equal(regB.status, 201);
  let jarB = extractCookies(regB.headers['set-cookie']);
  const cB0 = await request(port1, `/api/lessons/${a1Keys[0]}/complete`, {
    method: 'POST',
    headers: { cookie: cookieHeader(jarB), 'x-requested-with': 'XMLHttpRequest' },
    body: { score: 67, attemptId: 'b-0' },
  });
  assert.equal(cB0.status, 200);

  // 4. Restart server on the same DB_FILE (simulating device/browser close + server restart)
  child1.kill('SIGTERM');
  await new Promise(r => setTimeout(r, 200));
  const port2 = 5600 + Math.floor(Math.random() * 500);
  child1 = await startServer(port2);

  // Keep ONLY le_rt (drop expired/old le_at) -> session auto-restores via refresh rotation
  const oldRtA = jarA.le_rt;
  const sessRestoreA = await request(port2, '/api/auth/session', {
    headers: { cookie: `le_rt=${oldRtA}` },
  });
  assert.equal(sessRestoreA.status, 200);
  assert.equal(sessRestoreA.body.authenticated, true);
  assert.equal(sessRestoreA.body.restored, true);
  jarA = extractCookies(sessRestoreA.headers['set-cookie']);
  assert.ok(jarA.le_at && jarA.le_rt && jarA.le_rt !== oldRtA);

  // Verify User A progress fully preserved after restart
  const meA = await request(port2, '/api/me', {
    headers: { cookie: cookieHeader(jarA), 'x-requested-with': 'XMLHttpRequest' },
  });
  assert.equal(meA.status, 200);
  assert.equal(meA.body.name, 'User Alpha');
  assert.equal(meA.body.completedLessonsCount, 2);
  assert.equal(meA.body.currentLessonKey, a1Keys[2]);
  assert.equal(meA.body.currentStepIndex, 4);
  assert.equal(meA.body.lastCompletedLessonKey, a1Keys[1]);
  assert.equal(meA.body.lastCompletedScore, 100);
  assert.ok(meA.body.xp > 0);

  // Verify User B remains completely isolated & preserved
  const sessRestoreB = await request(port2, '/api/auth/session', {
    headers: { cookie: `le_rt=${jarB.le_rt}` },
  });
  assert.equal(sessRestoreB.body.authenticated, true);
  jarB = extractCookies(sessRestoreB.headers['set-cookie']);
  const meB = await request(port2, '/api/me', {
    headers: { cookie: cookieHeader(jarB), 'x-requested-with': 'XMLHttpRequest' },
  });
  assert.equal(meB.status, 200);
  assert.equal(meB.body.name, 'User Beta');
  assert.equal(meB.body.completedLessonsCount, 1);
  assert.equal(meB.body.lastCompletedLessonKey, a1Keys[0]);
  assert.equal(meB.body.lastCompletedScore, 67);
  assert.notEqual(meA.body.userId, meB.body.userId);
  assert.notEqual(meA.body.xp, meB.body.xp);

  // 5. Simulate logging in from a second device with User A credentials -> syncs identical state
  const device2Login = await request(port2, '/api/login', {
    method: 'POST',
    headers: { 'x-requested-with': 'XMLHttpRequest' },
    body: { email: 'usera@example.test', password: 'PasswordA123!', remember: true },
  });
  assert.equal(device2Login.status, 200);
  const jarDevice2 = extractCookies(device2Login.headers['set-cookie']);
  const meDevice2 = await request(port2, '/api/me', {
    headers: { cookie: cookieHeader(jarDevice2), 'x-requested-with': 'XMLHttpRequest' },
  });
  assert.equal(meDevice2.body.completedLessonsCount, 2);
  assert.equal(meDevice2.body.currentLessonKey, a1Keys[2]);
  assert.equal(meDevice2.body.currentStepIndex, 4);

  // Offline queue replay is idempotent (same attemptId does not double-award XP)
  const syncReplay = await request(port2, '/api/progress/sync', {
    method: 'POST',
    headers: { cookie: cookieHeader(jarDevice2), 'x-requested-with': 'XMLHttpRequest' },
    body: { completions: [{ lessonKey: a1Keys[1], score: 100, attemptId: 'a-1' }] },
  });
  assert.equal(syncReplay.status, 200);
  assert.equal(syncReplay.body.me.xp, meA.body.xp);

  // 6. Reuse detection on old rotated refresh token revokes User A's first session family
  const replayRes = await request(port2, '/api/auth/refresh', {
    method: 'POST',
    headers: { cookie: `le_rt=${oldRtA}`, 'x-requested-with': 'XMLHttpRequest' },
  });
  assert.equal(replayRes.status, 401);
  const familyRevokedCheck = await request(port2, '/api/auth/session', {
    headers: { cookie: `le_rt=${jarA.le_rt}` },
  });
  assert.equal(familyRevokedCheck.body.authenticated, false);

  // 7. Manual logout invalidates session on device 2 while keeping progress intact for future login
  const logoutRes = await request(port2, '/api/logout', {
    method: 'POST',
    headers: { cookie: cookieHeader(jarDevice2), 'x-requested-with': 'XMLHttpRequest' },
  });
  assert.equal(logoutRes.status, 200);
  const afterLogout = await request(port2, '/api/auth/session', {
    headers: { cookie: `le_rt=${jarDevice2.le_rt}` },
  });
  assert.equal(afterLogout.body.authenticated, false);
});


