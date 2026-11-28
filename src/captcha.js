const zlib = require('zlib');
const { CLAUDE_API_KEY, OWNER_ID, TG_TOKEN } = require('./config');
const { sleep } = require('./utils');

// ==============================================================
// 1. XARITA → PNG
// ==============================================================

/** Minecraft xarita rang palitasi (colorId → [R, G, B]) */
const MC_PALETTE = [
  [255, 255, 255], // 0 - transparent/white
  [127, 178,  56], [247, 233, 163], [199, 199, 199], [255,   0,   0],
  [160, 160, 255], [167, 167, 167], [  0, 124,   0], [255, 255, 255],
  [164, 168, 184], [151, 109,  77], [112, 112, 112], [ 64,  64, 255],
  [143, 119,  72], [255, 252, 245], [216, 127,  51], [178,  76, 216],
  [102, 153, 216], [229, 229,  51], [127, 204,  25], [242, 127, 165],
  [ 76,  76,  76], [153, 153, 153], [ 76, 127, 153], [127,  63, 178],
  [ 51,  76, 178], [102,  76,  51], [102, 127,  51], [153,  51,  51],
  [ 25,  25,  25], [250, 238,  77], [ 92, 219, 213], [ 74, 128, 255],
  [  0, 217,  58], [129,  86,  49], [112,   2,   0],
];

/** 128×128 xarita baytlarini (scale × scale) kattalashtirib PNG Buffer qaytaradi */
function mapDataToPngBuffer(dataBytes, scale = 3) {
  const W = 128, H = 128;
  if (!dataBytes || dataBytes.length < W * H) return null;

  const outW = W * scale;
  const outH = H * scale;
  // PNG raw: har satr uchun 1 filter byte + (outW × 4) RGBA byte
  const raw = Buffer.alloc((outW * 4 + 1) * outH);

  for (let y = 0; y < outH; y++) {
    const srcY = Math.floor(y / scale);
    const rowStart = y * (outW * 4 + 1);
    raw[rowStart] = 0; // filter type: None

    for (let x = 0; x < outW; x++) {
      const srcX = Math.floor(x / scale);
      const val = dataBytes[srcY * W + srcX] & 0xff;
      const colorId = val >> 2;
      const shadeId = val & 3;

      let r = 255, g = 255, b = 255;
      if (val !== 0) {
        const base = MC_PALETTE[colorId] || [0, 0, 0];
        const mult = [0.71, 0.86, 1.0, 0.53][shadeId] ?? 1.0;
        r = Math.min(255, Math.round(base[0] * mult));
        g = Math.min(255, Math.round(base[1] * mult));
        b = Math.min(255, Math.round(base[2] * mult));
      }

      const px = rowStart + 1 + x * 4;
      raw[px]     = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
      raw[px + 3] = 255;
    }
  }

  return buildPng(raw, outW, outH);
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf  = Buffer.alloc(4); lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf  = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function buildPng(raw, outW, outH) {
  const idatData = zlib.deflateSync(raw);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(outW, 0);
  ihdr.writeUInt32BE(outH, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit, RGBA
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idatData),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ==============================================================
// 2. XARITA PATCH LARNI CANVAS GA QOʻSHISH
// ==============================================================

function applyMapPacketToBuffer(acc, packet) {
  if (!packet) return false;
  if (!acc.mapCanvas) acc.mapCanvas = Buffer.alloc(128 * 128, 0);

  const cols   = Number(packet.columns || 0);
  const rows   = Number(packet.rows    || 0);
  const startX = Number(packet.x       || 0);
  const startY = Number(packet.y       || 0);
  const data   = packet.data;

  if (!data || !data.length) return false;

  if (cols > 0 && rows > 0) {
    for (let dy = 0; dy < rows; dy++) {
      for (let dx = 0; dx < cols; dx++) {
        const dstX = startX + dx;
        const dstY = startY + dy;
        const srcIdx = dy * cols + dx;
        if (srcIdx < data.length && dstX >= 0 && dstX < 128 && dstY >= 0 && dstY < 128) {
          acc.mapCanvas[dstY * 128 + dstX] = data[srcIdx];
        }
      }
    }
    acc.hasMapPixels = true;
    return true;
  }

  if (data.length >= 128 * 128) {
    Buffer.from(data.slice(0, 128 * 128)).copy(acc.mapCanvas);
    acc.hasMapPixels = true;
    return true;
  }

  return false;
}

// ==============================================================
// 3. CLAUDE VISION → CAPTCHA YECHISH (AUTO)
//    Ikki format qo'llab-quvvatlanadi:
//    • "anthropic" — rasmiy api.anthropic.com (x-api-key header)
//    • "openai"    — OmniRoute / OpenRouter / boshqa OpenAI-compatible proxy
// ==============================================================

const CAPTCHA_PROMPT = `Bu Minecraft serveridagi map captcha rasmi.
Rasmda bitta so'z yoki son tasvirlangan (odatda 4-8 belgi).
FAQAT shu so'z/sonni yoz — boshqa hech narsa yozma, izoh berma, nuqta qo'yma.
Lotin harflar bo'lsa kichik harfda, raqamlar bo'lsa faqat raqamlarni yoz.`;

/**
 * Anthropic native format (api.anthropic.com yoki shu formatni qo'llagan proxy)
 */
async function solveAnthropicFormat(base64, cfg) {
  const response = await fetch(`${cfg.CLAUDE_BASE_URL}/v1/messages`, {
    method: 'POST',
    headers: {
      'Content-Type':      'application/json',
      'x-api-key':         cfg.CLAUDE_API_KEY,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model:      cfg.CLAUDE_MODEL,
      max_tokens: 32,
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: base64 } },
          { type: 'text',  text: CAPTCHA_PROMPT },
        ],
      }],
    }),
  });

  if (!response.ok) {
    const err = await response.text();
    throw new Error(`HTTP ${response.status}: ${err.slice(0, 200)}`);
  }
  const json = await response.json();
  return json?.content?.[0]?.text?.trim() || null;
}

/**
 * OpenAI-compatible format (OmniRoute, OpenRouter va boshqalar)
 * Image URL — data URI sifatida uzatiladi
 */
async function solveOpenAIFormat(base64, cfg) {
  const response = await fetch(`${cfg.CLAUDE_BASE_URL}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type':  'application/json',
      'Authorization': `Bearer ${cfg.CLAUDE_API_KEY}`,
    },
    body: JSON.stringify({
      model:      cfg.CLAUDE_MODEL,
      max_tokens: 32,
      messages: [{
        role: 'user',
        content: [
          {
            type:      'image_url',
            image_url: { url: `data:image/png;base64,${base64}` },
          },
          { type: 'text', text: CAPTCHA_PROMPT },
        ],
      }],
    }),
  });

  if (!response.ok) {
    const err = await response.text();
    throw new Error(`HTTP ${response.status}: ${err.slice(0, 200)}`);
  }
  const json = await response.json();
  return json?.choices?.[0]?.message?.content?.trim() || null;
}

/**
 * PNG buffer ni AI ga yuborib captcha javobini oladi.
 * API_FORMAT ga qarab anthropic yoki openai format ishlatiladi.
 * Qaytadi: string (javob) | null (aniqlay olmadi)
 */
async function solveCaptchaWithClaude(pngBuffer) {
  const cfg = require('./config');

  if (!cfg.CLAUDE_API_KEY) {
    console.log('[CAPTCHA] AI_API_KEY yo\'q — avtomatik yechish o\'chiq.');
    return null;
  }

  try {
    const base64 = pngBuffer.toString('base64');
    console.log(`[CAPTCHA] Format: ${cfg.API_FORMAT} | URL: ${cfg.CLAUDE_BASE_URL} | Model: ${cfg.CLAUDE_MODEL}`);

    let answer = null;
    if (cfg.API_FORMAT === 'openai') {
      answer = await solveOpenAIFormat(base64, cfg);
    } else {
      answer = await solveAnthropicFormat(base64, cfg);
    }

    // Javobni tozalash: faqat harf va raqamlar (captcha odatda shunday)
    const clean = answer
      ? answer.replace(/[^a-zA-Z0-9]/g, '').toLowerCase().slice(0, 20)
      : null;

    console.log('[CAPTCHA AI]', clean ? `Javob: "${clean}" (raw: "${answer}")` : 'Aniqlay olmadi');
    return clean || null;

  } catch (err) {
    console.log('[CAPTCHA ERROR]', err.message);
    return null;
  }
}

// ==============================================================
// 4. ASOSIY CAPTCHA PROCESS LOGIKASI
// ==============================================================

/**
 * Bot pastga qaradi, xarita PNG tayyor bo'lsa:
 *   1. Claude Vision ga yuborib javobni oladi (auto)
 *   2. Agar Claude javob bera olmasa → Telegram ga rasm yuboradi (manual fallback)
 *
 * Qaytadi: { solved: bool, answer: string|null }
 */
async function processMapCaptcha(acc, sendTgPhotoBuffer, notifyOwner, reasonText = '') {
  const bot = acc.bot;
  if (!bot || !bot.entity) return { solved: false, answer: null };

  // Bot kamerasi pastga qarasin (captcha xaritasi ko'rinsin)
  try {
    await bot.look(bot.entity.yaw, Math.PI / 2, false);
  } catch (_) {}
  await sleep(500);

  if (!acc.hasMapPixels || !acc.mapCanvas) {
    // Xarita paketi hali kelmagan — faqat bildirishnoma
    if (!acc.promptSentToUser) {
      acc.promptSentToUser = true;
      const cfg = require('./config');
      if (cfg.OWNER_ID && cfg.TG_TOKEN) {
        notifyOwner(
          `🧩 [${acc.config.username}] captcha ekrani.\n` +
          (reasonText ? `Chat: ${reasonText}\n` : '') +
          `Xarita paketi kutilmoqda...`
        );
      }
    }
    return { solved: false, answer: null };
  }

  const png = mapDataToPngBuffer(acc.mapCanvas, 3);
  if (!png) return { solved: false, answer: null };

  // --- AUTO yechish urinishi ---
  // module.exports.solveCaptchaWithClaude orqali chaqiramiz — test/mock uchun override mumkin
  const cfgNow = require('./config');
  if (cfgNow.CLAUDE_API_KEY && !acc.captchaSolving) {
    acc.captchaSolving = true;
    console.log(`[CAPTCHA:${acc.config.username}] Claude Vision ga yuborilmoqda...`);

    const answer = await module.exports.solveCaptchaWithClaude(png);
    acc.captchaSolving = false;

    if (answer && answer.length >= 1 && answer.length <= 32) {
      console.log(`[CAPTCHA:${acc.config.username}] AUTO javob: "${answer}"`);
      notifyOwner(`🤖 [${acc.config.username}] captcha AUTO yechildi: "${answer}"`);
      return { solved: true, answer };
    }

    console.log(`[CAPTCHA:${acc.config.username}] Claude aniqlay olmadi — manual rejimga o'tish.`);
  }

  // --- MANUAL fallback: Telegram ga rasm yuborish ---
  // Config dan run-time da o'qiymiz (monkey-patch va env o'zgarishlariga chidamli)
  const cfg = require('./config');
  if (!acc.mapSentToUser && cfg.OWNER_ID && cfg.TG_TOKEN) {
    acc.mapSentToUser = true;
    await sendTgPhotoBuffer(
      cfg.OWNER_ID,
      png,
      `🧩 [${acc.config.username}] captcha rasmi.\n` +
      `Claude aniqlay olmadi — javobni shu yerga yozib yuboring:`
    );
  }

  return { solved: false, answer: null };
}

module.exports = {
  mapDataToPngBuffer,
  applyMapPacketToBuffer,
  processMapCaptcha,
  solveCaptchaWithClaude,
};
