const path = require('path');
const fs = require('fs');
const { MsEdgeTTS, OUTPUT_FORMAT } = require('msedge-tts');

const AUDIO_DIR = path.join(__dirname, 'public', 'audio');

const VOICE_MAP = {
  'en-US': {
    female: ['en-US-AvaNeural', 'en-US-JennyNeural'],
    male: ['en-US-AndrewNeural', 'en-US-BrianNeural'],
  },
  'en-GB': {
    female: ['en-GB-SoniaNeural', 'en-GB-LibbyNeural'],
    male: ['en-GB-RyanNeural', 'en-GB-ThomasNeural'],
  },
};

const MAX_CACHE = 1500;
const cache = new Map();
const inflight = new Map();

function sanitizeSpeechText(raw) {
  return String(raw || '')
    .replace(/&/g, ' and ')
    .replace(/[<>]/g, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 450);
}

function normalizeOptions(opts = {}) {
  const voice = opts.voice === 'male' ? 'male' : 'female';
  const accent = opts.accent === 'en-GB' ? 'en-GB' : 'en-US';
  const parsedRate = Number(opts.rate);
  const rate = Number.isFinite(parsedRate) ? Math.min(1.5, Math.max(0.5, Math.round(parsedRate * 100) / 100)) : 1.0;
  const text = sanitizeSpeechText(opts.text);
  return { text, voice, accent, rate };
}

function getCache(key) {
  if (!cache.has(key)) return null;
  const entry = cache.get(key);
  cache.delete(key);
  cache.set(key, entry);
  return entry;
}

function setCache(key, entry) {
  if (cache.has(key)) cache.delete(key);
  else if (cache.size >= MAX_CACHE) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, entry);
}

function tryLocalHumanRecording(text, rate) {
  const slug = text.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (!slug) return null;
  const suffix = rate <= 0.75 ? '_slow.mp3' : '.mp3';
  const filePath = path.join(AUDIO_DIR, slug + suffix);
  if (fs.existsSync(filePath)) {
    return { buffer: fs.readFileSync(filePath), contentType: 'audio/mpeg', voiceName: 'human-local', cached: true };
  }
  return null;
}

async function synthEdgeVoice(text, voiceName, locale, rate) {
  const tts = new MsEdgeTTS({ connectionTimeoutMs: 7000, synthesisTimeoutMs: 12000 });
  try {
    await tts.setMetadata(voiceName, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3, { voiceLocale: locale });
    const { audioStream } = tts.toStream(text, { rate });
    const chunks = [];
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('TTS stream timeout')), 12000);
      audioStream.on('data', chunk => chunks.push(chunk));
      audioStream.on('end', () => { clearTimeout(timer); resolve(); });
      audioStream.on('error', err => { clearTimeout(timer); reject(err); });
    });
    const buffer = Buffer.concat(chunks);
    if (!buffer.length) throw new Error('Empty audio stream');
    return buffer;
  } finally {
    try { tts.close(); } catch (_) {}
  }
}

function pcm16ToWav(pcmBuffer, sampleRate = 24000, channels = 1) {
  const header = Buffer.alloc(44);
  const byteRate = sampleRate * channels * 2;
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmBuffer.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(channels * 2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcmBuffer.length, 40);
  return Buffer.concat([header, pcmBuffer]);
}

async function tryGeminiTts(text, voice) {
  if (!process.env.GEMINI_API_KEY) return null;
  const { GoogleGenAI } = require('@google/genai');
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  const voiceName = voice === 'male' ? 'Charon' : 'Kore';
  const res = await ai.models.generateContent({
    model: 'gemini-3.8-flash-lite-tts',
    contents: `Read clearly and naturally in American English: ${text}`,
    config: {
      responseModalities: ['AUDIO'],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } },
    },
  });
  const part = res?.candidates?.[0]?.content?.parts?.[0]?.inlineData;
  if (!part?.data) return null;
  const raw = Buffer.from(part.data, 'base64');
  const mime = String(part.mimeType || '');
  if (mime.includes('mpeg') || mime.includes('mp3')) {
    return { buffer: raw, contentType: 'audio/mpeg', voiceName: `gemini-${voiceName}` };
  }
  return { buffer: pcm16ToWav(raw), contentType: 'audio/wav', voiceName: `gemini-${voiceName}` };
}

async function synthesizeSpeech(rawOpts) {
  const { text, voice, accent, rate } = normalizeOptions(rawOpts);
  if (!text) {
    const err = new Error('النص المطلوب للنطق فارغ.');
    err.status = 400;
    throw err;
  }

  // Human recording first if female default American
  if (voice === 'female' && accent === 'en-US') {
    const local = tryLocalHumanRecording(text, rate);
    if (local) return local;
  }

  const cacheKey = `${accent}|${voice}|${rate.toFixed(2)}|${text.toLowerCase()}`;
  const hit = getCache(cacheKey);
  if (hit) return { ...hit, cached: true };

  if (inflight.has(cacheKey)) {
    const shared = await inflight.get(cacheKey);
    return { ...shared, cached: true };
  }

  const task = (async () => {
    const candidates = VOICE_MAP[accent][voice];
    let lastError = null;
    for (const voiceName of candidates) {
      try {
        const buffer = await synthEdgeVoice(text, voiceName, accent, rate);
        const result = { buffer, contentType: 'audio/mpeg', voiceName, cached: false };
        setCache(cacheKey, result);
        return result;
      } catch (err) {
        lastError = err;
      }
    }

    try {
      const gem = await tryGeminiTts(text, voice);
      if (gem) {
        const result = { ...gem, cached: false };
        setCache(cacheKey, result);
        return result;
      }
    } catch (err) {
      lastError = err;
    }

    const err = new Error(lastError?.message || 'تعذر توليد الصوت العصبي حاليًا.');
    err.status = 502;
    throw err;
  })();

  inflight.set(cacheKey, task);
  try {
    return await task;
  } finally {
    inflight.delete(cacheKey);
  }
}

module.exports = { synthesizeSpeech, sanitizeSpeechText, VOICE_MAP };
