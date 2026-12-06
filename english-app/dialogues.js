module.exports = {
  A1: [
    {
      id: 'a1-cafe',
      title: 'At the Coffee Shop',
      titleAr: 'في المقهى',
      emoji: '☕',
      lines: [
        { role: 'female', name: 'Sarah 👩', en: 'Good morning! Can I help you today?', ar: 'صباح الخير! هل يمكنني مساعدتك اليوم؟' },
        { role: 'male', name: 'Omar 👨', en: 'Yes, please. I would like one hot tea and a croissant.', ar: 'نعم من فضلك. أريد كوب شاي ساخن وكرواسون.' },
        { role: 'female', name: 'Sarah 👩', en: 'Sure! Would you like sugar or honey with your tea?', ar: 'بالتأكيد! هل ترغب في السكر أم العسل مع الشاي؟' },
        { role: 'male', name: 'Omar 👨', en: 'Just a little honey, thank you very much.', ar: 'القليل من العسل فقط، شكرًا جزيلًا لك.' },
      ],
      choices: [
        { en: 'How much is it, please?', ar: 'كم السعر من فضلك؟' },
        { en: 'Thank you, have a nice day!', ar: 'شكرًا لك، أتمنى لك يومًا لطيفًا!' },
      ],
    },
    {
      id: 'a1-intro',
      title: 'Meeting a Neighbor',
      titleAr: 'التعرف على جار جديد',
      emoji: '👋',
      lines: [
        { role: 'male', name: 'Adam 👨', en: 'Hello! My name is Adam. I live in apartment four.', ar: 'مرحبًا! اسمي آدم. أسكن في الشقة رقم أربعة.' },
        { role: 'female', name: 'Layla 👩', en: 'Nice to meet you, Adam. I am Layla from next door.', ar: 'سعدت بلقائك يا آدم. أنا ليلى من الشقة المجاورة.' },
        { role: 'male', name: 'Adam 👨', en: 'Is there a grocery store near our street?', ar: 'هل يوجد متجر بقالة قريب من شارعنا؟' },
        { role: 'female', name: 'Layla 👩', en: 'Yes, turn left outside and walk for two minutes.', ar: 'نعم، انعطف يسارًا بالخارج وامشِ لدقيقتين.' },
      ],
      choices: [
        { en: 'Thank you for helping me!', ar: 'شكرًا لمساعدتي!' },
        { en: 'See you tomorrow morning!', ar: 'أراك صباح الغد!' },
      ],
    },
    {
      id: 'a1-family',
      title: 'Talking About Family',
      titleAr: 'الحديث عن العائلة',
      emoji: '👨‍👩‍👧',
      lines: [
        { role: 'female', name: 'Noor 👩', en: 'Do you have any brothers or sisters?', ar: 'هل لديك إخوة أو أخوات؟' },
        { role: 'male', name: 'Zaid 👨', en: 'Yes, I have one younger brother and one older sister.', ar: 'نعم، لدي أخ أصغر وأخت كبرى.' },
        { role: 'female', name: 'Noor 👩', en: 'That sounds lovely! What does your sister do?', ar: 'هذا جميل! ماذا تعمل أختك؟' },
        { role: 'male', name: 'Zaid 👨', en: 'She is a doctor at the city hospital.', ar: 'هي طبيبة في مستشفى المدينة.' },
      ],
      choices: [
        { en: 'My family visits us every Friday.', ar: 'تزورنا عائلتي كل يوم جمعة.' },
        { en: 'Please say hello to them!', ar: 'أبلغهم تحياتي من فضلك!' },
      ],
    },
  ],
  A2: [
    {
      id: 'a2-trip',
      title: 'Planning a Weekend Trip',
      titleAr: 'التخطيط لرحلة نهاية الأسبوع',
      emoji: '🚆',
      lines: [
        { role: 'female', name: 'Maya 👩', en: 'Are you doing anything special this Saturday?', ar: 'هل ستفعل شيئًا مميزًا يوم السبت هذا؟' },
        { role: 'male', name: 'Kareem 👨', en: 'I am thinking of taking the morning train to the coast.', ar: 'أفكر في ركوب قطار الصباح إلى الساحل.' },
        { role: 'female', name: 'Maya 👩', en: 'Check the weather forecast first because it might be windy.', ar: 'تحقق من نشرة الطقس أولًا فقد يكون الجو عاصفًا.' },
        { role: 'male', name: 'Kareem 👨', en: 'Good idea! I will pack a light jacket just in case.', ar: 'فكرة جيدة! سأحزم سترة خفيفة تحسبًا لذلك.' },
      ],
      choices: [
        { en: 'What time does the train return?', ar: 'متى يعود القطار؟' },
        { en: 'Enjoy the sea breeze and take photos!', ar: 'استمتع بنسيم البحر والتقط صورًا!' },
      ],
    },
    {
      id: 'a2-clinic',
      title: 'Booking an Appointment',
      titleAr: 'حجز موعد في العيادة',
      emoji: '📅',
      lines: [
        { role: 'male', name: 'Tariq 👨', en: 'Hello, I would like to schedule a dental checkup next week.', ar: 'مرحبًا، أود حجز موعد فحص أسنان الأسبوع القادم.' },
        { role: 'female', name: 'Hana 👩', en: 'We have an opening on Tuesday at ten thirty in the morning.', ar: 'لدينا موعد متاح يوم الثلاثاء الساعة العاشرة والنصف صباحًا.' },
        { role: 'male', name: 'Tariq 👨', en: 'Tuesday morning works perfectly for me.', ar: 'صباح الثلاثاء يناسبني تمامًا.' },
        { role: 'female', name: 'Hana 👩', en: 'Great, please arrive ten minutes early to fill out a short form.', ar: 'ممتاز، يرجى الحضور قبل عشر دقائق لتعبئة نموذج قصير.' },
      ],
      choices: [
        { en: 'Thank you, I will be on time.', ar: 'شكرًا، سأكون في الموعد.' },
        { en: 'Could you send me a reminder message?', ar: 'هل يمكنك إرسال رسالة تذكير؟' },
      ],
    },
    {
      id: 'a2-market',
      title: 'Shopping for Clothes',
      titleAr: 'شراء الملابس',
      emoji: '👕',
      lines: [
        { role: 'female', name: 'Rana 👩', en: 'Excuse me, do you have this blue shirt in a medium size?', ar: 'عفوًا، هل يتوفر هذا القميص الأزرق بمقاس وسط؟' },
        { role: 'male', name: 'Sami 👨', en: 'Let me check the shelf. Yes, here is a medium one.', ar: 'دعيني أفحص الرف. نعم، تفضلي هذا مقاس وسط.' },
        { role: 'female', name: 'Rana 👩', en: 'Where is the fitting room so I can try it on?', ar: 'أين غرفة القياس لأجربه؟' },
        { role: 'male', name: 'Sami 👨', en: 'Right behind the counter on your right side.', ar: 'خلف المنضدة مباشرة على جهتك اليمنى.' },
      ],
      choices: [
        { en: 'It fits great, I will pay by card.', ar: 'يناسبني تمامًا، سأدفع بالبطاقة.' },
        { en: 'Can I keep the receipt in case I exchange it?', ar: 'هل أحتفظ بالإيصال إذا أردت استبداله؟' },
      ],
    },
  ],
  B1: [
    {
      id: 'b1-interview',
      title: 'Job Interview Practice',
      titleAr: 'التدرب على مقابلة عمل',
      emoji: '💼',
      lines: [
        { role: 'female', name: 'Nadia 👩', en: 'Could you tell me about a challenge you solved recently?', ar: 'هل يمكنك إخباري عن تحدٍّ حللته مؤخرًا؟' },
        { role: 'male', name: 'Yusuf 👨', en: 'Last month our shipping schedule fell behind, so I reorganized the checklist.', ar: 'الشهر الماضي تأخر جدول الشحن لدينا، فأعدت تنظيم قائمة التحقق.' },
        { role: 'female', name: 'Nadia 👩', en: 'How did your teammates respond to that change?', ar: 'كيف استجاب زملاؤك لذلك التغيير؟' },
        { role: 'male', name: 'Yusuf 👨', en: 'Everyone cooperated well, and we delivered every order on time.', ar: 'تعاون الجميع جيدًا، وسلمنا كل الطلبات في الوقت المحدد.' },
      ],
      choices: [
        { en: 'I really enjoy collaborating in organized teams.', ar: 'أستمتع كثيرًا بالتعاون ضمن فرق منظمة.' },
        { en: 'What skills matter most during the first ninety days?', ar: 'ما المهارات الأهم خلال أول تسعين يومًا؟' },
      ],
    },
    {
      id: 'b1-study',
      title: 'Improving Pronunciation',
      titleAr: 'تطوير النطق والاستماع',
      emoji: '🎧',
      lines: [
        { role: 'male', name: 'Bilal 👨', en: 'I understand written articles easily, yet fast speakers still confuse me.', ar: 'أفهم المقالات المكتوبة بسهولة، لكن المتحدثين السريعين ما زالوا يربكونني.' },
        { role: 'female', name: 'Lina 👩', en: 'Try shadowing one short sentence daily at slow speed first.', ar: 'جرب ترديد جملة قصيرة يوميًا بالسرعة البطيئة أولًا.' },
        { role: 'male', name: 'Bilal 👨', en: 'Should I also record my voice to hear the difference?', ar: 'هل أسجل صوتي أيضًا لأسمع الفرق؟' },
        { role: 'female', name: 'Lina 👩', en: 'Definitely! Comparing your recording with clear audio builds real confidence.', ar: 'بالتأكيد! مقارنة تسجيلك بالصوت الواضح تبني ثقة حقيقية.' },
      ],
      choices: [
        { en: 'I will switch between female and male voices too.', ar: 'سأبدّل بين الصوت النسائي والرجالي أيضًا.' },
        { en: 'Fifteen minutes a day sounds very realistic.', ar: 'خمس عشرة دقيقة يوميًا تبدو واقعية جدًا.' },
      ],
    },
    {
      id: 'b1-hotel',
      title: 'Resolving a Hotel Request',
      titleAr: 'حل طلب في الفندق',
      emoji: '🏨',
      lines: [
        { role: 'female', name: 'Salma 👩', en: 'Excuse me, my room faces a busy street and it is quite noisy.', ar: 'عفوًا، غرفتي تطل على شارع مزدحم وهي صاخبة جدًا.' },
        { role: 'male', name: 'Hassan 👨', en: 'I apologize for the inconvenience. Would you prefer a quieter courtyard room?', ar: 'أعتذر عن الإزعاج. هل تفضلين غرفة أهدأ تطل على الفناء؟' },
        { role: 'female', name: 'Salma 👩', en: 'Yes, please, if one is available on a higher floor.', ar: 'نعم من فضلك، إذا توفرت واحدة في طابق أعلى.' },
        { role: 'male', name: 'Hassan 👨', en: 'Certainly, I have upgraded your room at no extra charge.', ar: 'بكل سرور، قمت بترقية غرفتك دون أي رسوم إضافية.' },
      ],
      choices: [
        { en: 'Thank you for resolving this so politely!', ar: 'شكرًا لحل المشكلة بهذا اللطف!' },
        { en: 'When does breakfast open tomorrow morning?', ar: 'متى يفتح الإفطار صباح الغد؟' },
      ],
    },
  ],
  B2: [
    {
      id: 'b2-team',
      title: 'Project Trade-offs',
      titleAr: 'موازنة خيارات المشروع',
      emoji: '📊',
      lines: [
        { role: 'male', name: 'Faisal 👨', en: 'Should we launch the basic version Friday or wait for extra charts?', ar: 'هل نطلق النسخة الأساسية يوم الجمعة أم ننتظر رسومًا إضافية؟' },
        { role: 'female', name: 'Dina 👩', en: 'If we prioritize reliability first, we can release cleanly and iterate next week.', ar: 'إذا قدّمنا الاعتمادية أولًا، يمكننا الإطلاق بنظافة والتطوير الأسبوع المقبل.' },
        { role: 'male', name: 'Faisal 👨', en: 'That balances speed against quality without risking user frustration.', ar: 'هذا يوازن بين السرعة والجودة دون تعريض المستخدم للإحباط.' },
        { role: 'female', name: 'Dina 👩', en: 'Let us document our benchmarks clearly before the afternoon briefing.', ar: 'لنوّثق معاييرنا بوضوح قبل إحاطة بعد الظهر.' },
      ],
      choices: [
        { en: 'I agree—incremental releases keep momentum steady.', ar: 'أتفق معك، الإطلاق التدريجي يحافظ على الزخم.' },
        { en: 'Let us review the error logs one more time first.', ar: 'لنراجع سجلات الأخطاء مرة أخرى أولًا.' },
      ],
    },
    {
      id: 'b2-habits',
      title: 'Digital Wellbeing',
      titleAr: 'التوازن الرقمي والتركيز',
      emoji: '🧘',
      lines: [
        { role: 'female', name: 'Amina 👩', en: 'Notifications constantly interrupt deep reading when I study at night.', ar: 'الإشعارات تقاطع القراءة العميقة باستمرار عندما أدرس ليلًا.' },
        { role: 'male', name: 'Rami 👨', en: 'Scheduling quiet blocks and muting non-urgent alerts transformed my focus.', ar: 'جدولة فترات هادئة وكتم التنبيهات غير العاجلة غيّر تركيزي.' },
        { role: 'female', name: 'Amina 👩', en: 'How long did it take before that routine felt natural?', ar: 'كم استغرق الأمر حتى أصبح ذلك الروتين طبيعيًا؟' },
        { role: 'male', name: 'Rami 👨', en: 'Roughly two weeks, once I replaced scrolling with brief audio lessons.', ar: 'أسبوعين تقريبًا، بعدما استبدلت التصفح بدروس صوتية قصيرة.' },
      ],
      choices: [
        { en: 'Consistent small habits truly compound over time.', ar: 'العادات الصغيرة المنتظمة تتراكم بالفعل مع الوقت.' },
        { en: 'I will set a daily twenty-minute focus timer tonight.', ar: 'سأضبط مؤقت تركيز لعشرين دقيقة الليلة.' },
      ],
    },
    {
      id: 'b2-sustainability',
      title: 'Urban Green Spaces',
      titleAr: 'المساحات الخضراء في المدن',
      emoji: '🌳',
      lines: [
        { role: 'male', name: 'Nabil 👨', en: 'Notice how much cooler the avenue feels since they planted shade trees.', ar: 'لاحظ كم أصبح الجادة أبرد منذ زرعوا أشجار الظل.' },
        { role: 'female', name: 'Rasha 👩', en: 'Urban canopies reduce heat islands while encouraging neighbors to walk.', ar: 'تخفف ظلال الأشجار حرارة المدينة وتشجع الجيران على المشي.' },
        { role: 'male', name: 'Nabil 👨', en: 'Moreover, rainwater gardens absorb heavy downpours naturally.', ar: 'علاوة على ذلك، تمتص حدائق الأمطار السيول الغزيرة طبيعيًا.' },
        { role: 'female', name: 'Rasha 👩', en: 'Smart civic planning benefits both public health and energy budgets.', ar: 'التخطيط المدني الذكي يفيد الصحة العامة وميزانية الطاقة معًا.' },
      ],
      choices: [
        { en: 'Every neighborhood deserves accessible parks.', ar: 'كل حي يستحق حدائق يسهل الوصول إليها.' },
        { en: 'Community volunteers can help maintain young trees too.', ar: 'يمكن لمتطوعي الحي المساعدة في رعاية الأشجار الصغيرة.' },
      ],
    },
  ],
  C1: [
    {
      id: 'c1-ethics',
      title: 'Technology & Human Voice',
      titleAr: 'التقنية والوضوح الإنساني',
      emoji: '🎙️',
      lines: [
        { role: 'female', name: 'Dr. Huda 👩', en: 'When educational tools sound robotic, learners disengage before grasping subtle phrasing.', ar: 'عندما تبدو الأدوات التعليمية آلية الصوت، يفقد المتعلمون التركيز قبل استيعاب العبارة.' },
        { role: 'male', name: 'Prof. Samer 👨', en: 'Precisely. Natural cadence and clear articulation anchor memory far more effectively.', ar: 'بالضبط. الإيقاع الطبيعي ومخارج الحروف الواضحة ترسّخ الذاكرة بفاعلية أكبر.' },
        { role: 'female', name: 'Dr. Huda 👩', en: 'Furthermore, offering both male and female voices reflects real-world listening.', ar: 'علاوة على ذلك، إتاحة صوت رجالي ونسائي تحاكي الاستماع في الواقع.' },
        { role: 'male', name: 'Prof. Samer 👨', en: 'Combined with active shadowing, students bridge comprehension and confident speech.', ar: 'ومع الترديد النشط، يعبر الطلاب الفجوة بين الفهم والتحدث الواثق.' },
      ],
      choices: [
        { en: 'Prosody conveys nuance that plain text alone cannot.', ar: 'ينقل التنغيم دلالات لا يظهرها النص المكتوب وحده.' },
        { en: 'Adaptive pacing empowers every learner at their own rhythm.', ar: 'تمنح السرعة المرنة كل متعلم إيقاعه المناسب.' },
      ],
    },
    {
      id: 'c1-policy',
      title: 'Evidence-Based Decisions',
      titleAr: 'القرارات المبنية على الأدلة',
      emoji: '🔬',
      lines: [
        { role: 'male', name: 'Majed 👨', en: 'While intuition sparks hypotheses, rigorous data must validate whether policies succeed.', ar: 'بينما تشعل البديهة الفرضيات، يجب أن تتحقق البيانات الرصينة من نجاح السياسات.' },
        { role: 'female', name: 'Reem 👩', en: 'Equally important is measuring unintended side effects across diverse neighborhoods.', ar: 'وبالقدر نفسه، يجب قياس الآثار الجانبية غير المقصودة عبر الأحياء المختلفة.' },
        { role: 'male', name: 'Majed 👨', en: 'Otherwise, glowing aggregate averages can obscure localized bottlenecks.', ar: 'وإلا فقد تحجب المتوسطات البراقة اختناقات محلية قائمة.' },
        { role: 'female', name: 'Reem 👩', en: 'Transparent benchmarks keep institutions accountable to the communities they serve.', ar: 'تحافظ المعايير الشفافة على مساءلة المؤسسات أمام مجتمعاتها.' },
      ],
      choices: [
        { en: 'Disaggregated metrics reveal where real support is needed.', ar: 'تكشف المؤشرات المفصلة أين يلزم الدعم الحقيقي.' },
        { en: 'Iterative evaluation allows timely course correction.', ar: 'يتيح التقييم المستمر تصحيح المسار في وقته.' },
      ],
    },
    {
      id: 'c1-literature',
      title: 'Translating Subtle Idioms',
      titleAr: 'ترجمة التعبيرات البلاغية',
      emoji: '📚',
      lines: [
        { role: 'female', name: 'Yara 👩', en: 'Literal translation rarely captures the emotional resonance of idiomatic prose.', ar: 'نادرًا ما تلتقط الترجمة الحرفية الصدى الوجداني للنثر الاصطلاحي.' },
        { role: 'male', name: 'Tamer 👨', en: 'Instead, translators preserve intent, rhythm, and cultural register together.', ar: 'بدلًا من ذلك، يحفظ المترجمون القصد والإيقاع والمستوى الأسلوبي معًا.' },
        { role: 'female', name: 'Yara 👩', en: 'Understanding the underlying metaphor illuminates why certain words pair naturally.', ar: 'فهم الاستعارة الكامنة يوضح سبب تلازم كلمات بعينها طبيعيًا.' },
        { role: 'male', name: 'Tamer 👨', en: 'That insight transforms advanced reading from effort into genuine pleasure.', ar: 'هذه البصيرة تحوّل القراءة المتقدمة من جهد إلى متعة حقيقية.' },
      ],
      choices: [
        { en: 'Context always anchors accurate lexical nuance.', ar: 'يرسّخ السياق دائمًا الفروق الدلالية الدقيقة.' },
        { en: 'Listening aloud reveals hidden musicality in good prose.', ar: 'يكشف الاستماع جهرًا عن الموسيقى الخفية في النثر الجيد.' },
      ],
    },
  ],
  C2: [
    {
      id: 'c2-rhetoric',
      title: 'Symposium on Rhetoric',
      titleAr: 'ندوة في البلاغة والفكر',
      emoji: '🏛️',
      lines: [
        { role: 'female', name: 'Eleanor 👩', en: 'True concision never sacrifices precision; rather, it distills complex arguments to their essence.', ar: 'الإيجاز الحقيقي لا يضحي بالدقة أبدًا، بل يقطّر الحجج المعقدة إلى جوهرها.' },
        { role: 'male', name: 'Julian 👨', en: 'Indeed, when speakers eschew empty pleonasm, their reasoning attains unmistakable authority.', ar: 'حقًا، عندما يتجنب المتحدثون الحشو الفارغ يكتسب منطقهم رصانة لا تخطئها العين.' },
        { role: 'female', name: 'Eleanor 👩', en: 'Yet intellectual rigor thrives best alongside warmth and respectful civility.', ar: 'ومع ذلك، تزدهر الرصانة الفكرية بأبهى صورها مع الدفء وأدب الحوار.' },
        { role: 'male', name: 'Julian 👨', en: 'Such synthesis elevates public discourse from mere debate into enduring shared insight.', ar: 'يرتقي هذا التوليف بالخطاب العام من مجرد جدال إلى بصيرة مشتركة باقية.' },
      ],
      choices: [
        { en: 'Eloquence shines brightest when clarity serves truth.', ar: 'تتألق الفصاحة بأسمى معانيها حين يخدم الوضوح الحقيقة.' },
        { en: 'Measured cadence invites listeners to reflect deeply.', ar: 'يدعو الإيقاع الموزون المستمعين إلى التأمل العميق.' },
      ],
    },
    {
      id: 'c2-linguistics',
      title: 'Phonetics & Global English',
      titleAr: 'علم الصوتيات والإنجليزية العالمية',
      emoji: '🌐',
      lines: [
        { role: 'male', name: 'Arthur 👨', en: 'Notice how subtle American vowel clarity aids cross-cultural intelligibility worldwide.', ar: 'لاحظ كيف يعين صفاء الحروف المتحركة الأمريكية على التفاهم بين الثقافات عالميًا.' },
        { role: 'female', name: 'Clara 👩', en: 'At the same time, mastering British distinctions expands one’s auditory agility effortlessly.', ar: 'وفي الوقت ذاته، إتقان التمايزات البريطانية يوسع المرونة السمعية بسلاسة.' },
        { role: 'male', name: 'Arthur 👨', en: 'Practicing elision and smooth liaison dissolves the stiffness of word-by-word reading.', ar: 'يذيب التدرب على الوصل والانسياب جمود القراءة كلمة بكلمة.' },
        { role: 'female', name: 'Clara 👩', en: 'Ultimately, linguistic poise arises from curiosity paired with deliberate daily listening.', ar: 'في المحصلة، تنبع الرصانة اللغوية من الفضول المقترن بالاستماع اليومي الواعي.' },
      ],
      choices: [
        { en: 'Acoustic awareness refines both comprehension and speech.', ar: 'يصقل الوعي الصوتي الاستيعاب والكلام معًا.' },
        { en: 'Every subtle nuance opens a richer world of expression.', ar: 'كل فارق دقيق يفتح عالمًا أغنى من التعبير.' },
      ],
    },
    {
      id: 'c2-summit',
      title: 'Completing 600 Lessons',
      titleAr: 'إتمام 600 درس وإتقان C2',
      emoji: '👑',
      lines: [
        { role: 'female', name: 'Elena 👩', en: 'Reflecting across six hundred lessons, your vocabulary now spans everyday warmth and scholarly precision.', ar: 'بتأمل ستمئة درس، باتت حصيلتك تجمع بين دفء الحياة اليومية ودقة البحث العلمي.' },
        { role: 'male', name: 'Marcus 👨', en: 'Such persistence proves that steady incremental practice achieves what sudden intensity cannot.', ar: 'يثبت هذا المثابرة أن التدرب التدريجي الثابت يحقق ما يعجز عنه الحماس العابر.' },
        { role: 'female', name: 'Elena 👩', en: 'Keep reading widely, shadowing expressive prose, and engaging confidently in live dialogue.', ar: 'واصل القراءة الواسعة وترديد النصوص البليغة والمشاركة الواثقة في الحوار الحي.' },
        { role: 'male', name: 'Marcus 👨', en: 'Congratulations on reaching mastery—your global English journey now unfolds without limits.', ar: 'تهانينا على بلوغ الإتقان — رحلتك العالمية بالإنجليزية تنطلق الآن بلا حدود.' },
      ],
      choices: [
        { en: 'Thank you! I am ready to explore every corner of English.', ar: 'شكرًا لك! أنا مستعد لاستكشاف كل آفاق الإنجليزية.' },
        { en: 'Lifelong learning keeps curiosity forever alive.', ar: 'التعلم مدى الحياة يبقي الشغف متقدًا دائمًا.' },
      ],
    },
  ],
};
