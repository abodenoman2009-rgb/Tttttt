# Learn English — Node.js + SQLite

منصة تعلم إنجليزية عربية RTL مبنية على المشروع الموجود. يستخد�� التطبيق SQLite محلية ويحافظ التحديث على البيانات القديمة؛ migrations التشغيل إضافية وقابلة لإعادة التشغيل ولا تعيد تهيئة قاعدة البيانات.

## ما هو موجود

- تسجيل حساب ودخول بالبريد وكلمة مرور مجزأة بـ bcrypt، وJWT للمسارات الخاصة.
- مستويات A1–C2 مع اختيار المستوى والهدف اليومي (5/10/15 دقيقة)، ودروس seed للمستويات الستة. يعرض التطبيق دروس المستوى المختار والمستويات الأدنى.
- كلمات وجمل وتمارين كتابة واستماع عبر نطق المتصفح أو التسجيلات المحلية، ودروس يومية.
- تقدم ونقاط ونجوم وسلسلة يومية، كلمات محفوظة، ومراجعة متباعدة بمواعيد 1/3/7/14/30 يومًا وإعادة الكلمة بعد الخطأ خلال 10 دقائق.
- API إدارة محمي بمفتاح إداري، مع أرشفة الدروس بدل حذفها وإدارة فيديوهات ومقاطعها وترجماتها وبيانات الترخيص.
- فيديوهات HTTPS لا تُنسخ أو تُنزّل؛ على المسؤول التحقق من الترخيص وحقوق التضمين قبل النشر.

## التشغيل المحلي

يتطلب Node.js 18 أو أحدث. من مجلد التطبيق:

```bash
cd english-app
cp .env.example .env
npm install
npm start
```

ثم افتح http://localhost:3000. يُنشأ `data/app.db` عند أول تشغيل فقط؛ لا تحذف هذا الملف ولا تستبدله عند التحديث. سجّل مستخدمًا من الواجهة. في الإنتاج عيّن أسرارًا قوية في متغيرات البيئة بدل القيم المحلية.

```bash
npm test
```

تستخدم قاعدة البيانات `DB_FILE` أو `english-app/data/app.db`. احتفظ بمجلد البيانات على تخزين دائم، وخذ نسخة احتياطية بعد إيقاف الكتابة أو باستخدام SQLite backup API. مجلد `data/` مستثنى من Git.

## الصوت والفيديو

ضع التسجيلات المصرح بها في `public/audio/` باسم الكلمة أو الجملة بصيغة lowercase وunderscore، مثل `hello_there.mp3` و`hello_there_slow.mp3`. عند عدم وجود الملف يستخدم المتصفح SpeechSynthesis (صوت مولّد آليًا، لا تسجيل بشري). تقبل الكلمات حقل `audio_url` اختياريًا عبر واجهة الإدارة/قاعدة البيانات.

تُدار الفيديوهات عبر `POST /api/admin/videos` و`PUT/DELETE /api/admin/videos/:id`، وتُعرض الفيديوهات المنشورة في `GET /api/videos`. أرسل `title`, `source`, `url` (HTTPS), `license`, `level`, `topicKey`, `words`, `published`, و`lines` كقائمة `{en,ar,target,start,end}`. مثال:

```json
{"title":"English practice clip","source":"Official educational channel","url":"https://www.youtube.com/embed/VIDEO_ID","license":"Embedding permitted by publisher; verified 2026-01-01","level":"A1","topicKey":"introductions-a2","published":false,"words":["hello"],"lines":[{"en":"Hello, how are you?","ar":"مرحبًا، كيف حالك؟","target":"hello","start":0,"end":3}]}
```

اعتبر الفيديو غير منشور (`published:false`) حتى تتحقق يدويًا من الإذن وشروط التضمين. التطبيق لا يتحقق آليًا من صحة ادعاء الترخيص. لا تستخدم مقاطع أفلام محمية دون إذن.

## API موجز

- `POST /api/register`, `POST /api/login`, `POST /api/logout`
- `GET /api/course`, `GET /api/lessons/today`, `POST /api/lessons/:key/complete`
- `GET/PATCH /api/me`, `GET /api/stats`, `POST /api/saved`
- `GET /api/reviews`, `POST /api/reviews/:wordId`, `GET /api/videos`, `GET /api/leaderboard`
- Admin: `GET/POST /api/admin/topics`, `PUT/DELETE /api/admin/topics/:key`, `GET/POST /api/admin/videos`, `PUT/DELETE /api/admin/videos/:id`, `GET /api/admin/stats`

المسارات الإدارية تتطلب `x-admin-key`. لا توجد واجهة إدارة مستقلة أو إدارة رفع ملفات في هذا الإصدار؛ الواجهات الإدارية API فقط. `/api/logout` stateless: على العميل حذف JWT. لم تُضف استعادة كلمة المرور أو التحقق من البريد أو Google OAuth لعدم وجود مزود بريد/ OAuth وإعداداته.

## النشر على Render أو Railway

1. عيّن `NODE_ENV=production`, `JWT_SECRET` (عشوائي 32 حرفًا على الأقل), `ADMIN_KEY` (16 حرفًا على الأقل), `PORT` الذي توفره المنصة، و`DB_FILE` على قرص دائم.
2. أمر البناء: `npm install`؛ أمر البدء: `npm start`؛ فحص الصحة: `GET /api/health`.
3. على Render اربط Persistent Disk إلى `/var/data` واضبط `DB_FILE=/var/data/app.db`. على Railway اربط Volume واضبط `DB_FILE` إلى مسار داخل الـ Volume.
4. لا تضع `.env` أو قاعدة البيانات أو الأسرار في GitHub. خذ نسخًا احتياطية دورية واختبر استعادتها.

SQLite مناسب لتشغيل نسخة واحدة على قرص دائم. لا توجد طبقة PostgreSQL أو أداة نقل SQLite→PostgreSQL ضمن هذا الإصدار، كما أن عدة نسخ خادم تتطلب ترقية طبقة التخزين قبل التوسع.

## الهاتف والتطوير المستقبلي

الواجهة مبنية كـ web app متجاوب ويمكن تقديمها عبر HTTPS. لم يتم تضمين Capacitor أو ملفات بناء iOS/Android أو تقييم النطق/تسجيل الميكروفون؛ هذه تحتاج إعدادًا واختبارات ومنظومة توقيع مستقلة قبل نشر المتاجر.
