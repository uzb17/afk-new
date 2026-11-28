const mineflayer = require('mineflayer');
const { MC_HOST, MC_PORT, MC_VERSION } = require('./config');
const { sleep, randomDelay, extractNbtText } = require('./utils');
const { cleanupAccountTimers, scheduleReconnect } = require('./reconnect');
const { dropAllItems } = require('./inventory');
const { applyMapPacketToBuffer, processMapCaptcha } = require('./captcha');
const { notifyOwner, sendTgPhotoBuffer } = require('./telegram');
const state = require('./state');

// ==============================================================
// STEP TIMEOUT HELPER (memory-safe: execute bo'lgach arraydan o'chadi)
// ==============================================================
function makeStepHelper(acc) {
  return function addStepTimeout(fn, delay) {
    let id;
    id = setTimeout(() => {
      // Arraydan o'chirish
      const idx = acc.stepTimeouts.indexOf(id);
      if (idx !== -1) acc.stepTimeouts.splice(idx, 1);
      // Faqat hali ham shu bot ulangan bo'lsa chaqir
      if (acc.bot && bot && acc.bot === bot && bot.entity) fn();
    }, delay);
    acc.stepTimeouts.push(id);
    return id;
  };
  // bot ni closure dan olamiz — pastda e'lon qilinadi
  var bot; // lint warning — quyida overwrite qilamiz
}

// ==============================================================
// BOT YARATISH
// ==============================================================
function startAccountBot(acc) {
  cleanupAccountTimers(acc);

  // State reset
  acc.isDropping         = false;
  acc.awaitingUserInput  = false;
  acc.captchaSolving     = false;
  acc.mapCanvas          = null;
  acc.hasMapPixels       = false;
  acc.mapSentToUser      = false;
  acc.promptSentToUser   = false;

  const bot = mineflayer.createBot({
    host:     MC_HOST,
    port:     MC_PORT,
    username: acc.config.username,
    version:  MC_VERSION,
  });
  acc.bot = bot;

  let loginSent      = false;  // /login yuborildimi?
  let promptTriggered = false; // captcha rejimiga kirdikmi?

  // ---- addStepTimeout (closure orqali bot ni oladi) ----
  const addStepTimeout = (fn, delay) => {
    let id;
    id = setTimeout(() => {
      const idx = acc.stepTimeouts.indexOf(id);
      if (idx !== -1) acc.stepTimeouts.splice(idx, 1);
      if (acc.bot === bot && bot.entity) fn();
    }, delay);
    acc.stepTimeouts.push(id);
    return id;
  };

  // ==============================================================
  // LOGIN VA KEYINGI BUYRUQLAR
  // ==============================================================
  function runLoginAndCommands() {
    if (loginSent || acc.bot !== bot || !bot.entity) return;
    loginSent = true;

    console.log(`[CMD:${acc.config.username}] /login yuborilmoqda...`);
    bot.chat(`/login ${acc.config.password}`);

    addStepTimeout(() => {
      console.log(`[CMD:${acc.config.username}] /server anarxiya2`);
      bot.chat('/server anarxiya2');
    }, 6000);

    addStepTimeout(() => {
      console.log(`[CMD:${acc.config.username}] /pay casxuz 1m`);
      bot.chat('/pay casxuz 1m');
    }, 14000);

    addStepTimeout(() => {
      console.log(`[CMD:${acc.config.username}] /tpa casxuz`);
      bot.chat('/tpa casxuz');
    }, 19000);
  }

  // Foydalanuvchi manual captcha javob yuborgandan keyin davom etish
  acc.continueAfterUserInput = () => {
    if (acc.bot !== bot || !bot.entity) return;
    runLoginAndCommands();
  };

  // ==============================================================
  // CAPTCHA REJIMI
  // ==============================================================
  async function enterCaptchaMode(reasonText = '') {
    // Agar login allaqachon yuborilgan yoki captcha jarayoni boshlangan bo'lsa — o'tkazib yuborish
    if (loginSent || promptTriggered || acc.bot !== bot || !bot.entity) return;
    promptTriggered       = true;
    acc.awaitingUserInput = true;

    console.log(`[CAPTCHA:${acc.config.username}] Captcha rejimi. Auto yechish uriniladi...`);

    // --- Bot kamerasi pastga (xarita ko'rinsin) ---
    try { await bot.look(bot.entity.yaw, Math.PI / 2, false); } catch (_) {}
    await sleep(600);

    // --- Bir necha marta urinib xarita paketini kutamiz ---
    const MAX_WAIT_MS  = 8000;  // 8 soniya xarita paketini kutamiz
    const CHECK_INTERVAL = 300;
    let waited = 0;

    while (!acc.hasMapPixels && waited < MAX_WAIT_MS) {
      if (acc.bot !== bot || !bot.entity) return;
      await sleep(CHECK_INTERVAL);
      waited += CHECK_INTERVAL;
    }

    // --- processMapCaptcha: auto yoki manual ---
    const result = await processMapCaptcha(acc, sendTgPhotoBuffer, notifyOwner, reasonText);

    if (result.solved && result.answer) {
      // ✅ AUTO yechildi — chatga javob yoz
      await sleep(500);
      if (acc.bot === bot && bot.entity) {
        bot.chat(result.answer);
        console.log(`[CAPTCHA:${acc.config.username}] Auto javob chat ga yuborildi: "${result.answer}"`);
        acc.awaitingUserInput = false;

        // 3 soniya kuting, keyin login davom etsin
        await sleep(3000);
        runLoginAndCommands();
      }
    } else {
      // ⏳ MANUAL — Telegram ga rasm yuborildi, foydalanuvchi javobini kutamiz
      // continueAfterUserInput → Telegram handler chaqiradi
      console.log(`[CAPTCHA:${acc.config.username}] Manual rejim — Telegram javob kutilmoqda...`);
    }
  }

  // ==============================================================
  // MAP PAKET LISTENERI
  // ==============================================================
  if (bot._client) {
    bot._client.on('packet', (data, meta) => {
      if (!meta?.name?.includes('map')) return;
      if (acc.bot !== bot) return;

      // Paket tuzilmasini normallashtirish
      const patch = data.colorPatch || data;
      const pixelBuffer =
        (Buffer.isBuffer(patch.data) && patch.data) ||
        (Buffer.isBuffer(data.data)  && data.data)  ||
        null;
      if (!pixelBuffer) return;

      const normalizedPacket = {
        columns: patch.columns ?? 128,
        rows:    patch.rows    ?? 128,
        x:       patch.x      ?? 0,
        y:       patch.y      ?? 0,
        data:    pixelBuffer,
      };

      const updated = applyMapPacketToBuffer(acc, normalizedPacket);

      // Xarita yangilandi va captcha kutilmoqda — qayta urinib ko'r
      if (updated && acc.awaitingUserInput && !acc.mapSentToUser && !acc.captchaSolving) {
        setTimeout(async () => {
          if (acc.bot !== bot || !bot.entity) return;
          const result = await processMapCaptcha(acc, sendTgPhotoBuffer, notifyOwner);
          if (result.solved && result.answer) {
            await sleep(500);
            if (acc.bot === bot && bot.entity) {
              bot.chat(result.answer);
              console.log(`[CAPTCHA:${acc.config.username}] Map yangilandi — auto javob: "${result.answer}"`);
              acc.awaitingUserInput = false;
              await sleep(3000);
              runLoginAndCommands();
            }
          }
        }, 400);
      }
    });
  }

  // ==============================================================
  // SPAWN
  // ==============================================================
  bot.once('spawn', () => {
    if (acc.bot !== bot) return;
    console.log(`[BOT:${acc.config.username}] Spawn — ${MC_HOST}`);
    notifyOwner(`🟢 [${acc.config.username}] ${MC_HOST} serveriga kirdi.`);

    // 1.5 soniya kutib captcha tekshiruv boshlash
    // (server captcha xabarni 1-2 soniya ichida yuboradi)
    addStepTimeout(() => {
      if (!loginSent && !promptTriggered) {
        enterCaptchaMode('Spawn dan keyin avtomatik tekshiruv');
      }
    }, 1500);

    // Anti-AFK: har 45 soniyada kichik harakat
    acc.antiAfkInterval = setInterval(() => {
      if (acc.bot !== bot || !bot.entity || acc.awaitingUserInput) return;
      const yaw   = bot.entity.yaw + (Math.random() * 0.4 - 0.2);
      const pitch = Math.max(-0.5, Math.min(0.5, bot.entity.pitch + (Math.random() * 0.2 - 0.1)));
      bot.look(yaw, pitch, false).catch(() => {});
      bot.setControlState('jump', true);
      setTimeout(() => {
        if (acc.bot === bot) bot.setControlState('jump', false);
      }, randomDelay(200, 500));
    }, 45000);

    // Auto drop: har 3 daqiqada inventarni tozalash
    acc.dropItemsInterval = setInterval(() => {
      if (!acc.awaitingUserInput && acc.bot === bot && bot.entity) {
        dropAllItems(acc, false);
      }
    }, 3 * 60 * 1000);
  });

  // ==============================================================
  // CHAT XABARLARI — captcha trigger va relay
  // ==============================================================
  bot.on('message', (jsonMsg) => {
    if (acc.bot !== bot) return;
    const text = jsonMsg.toString().trim();
    if (!text) return;
    console.log(`[CHAT:${acc.config.username}]`, text);

    // Chat relay (Telegram ga yuborish)
    if (state.chatRelayEnabled && acc.config.username) {
      state.chatBuffer.push(`[${acc.config.username}] ${text}`);
    }

    // Chat orqali captcha trigger (map paketi kelmagan holat uchun)
    const lower = text.toLowerCase();
    if (
      !loginSent && !promptTriggered &&
      (
        lower.includes('captcha')    ||
        lower.includes('urinish')    ||
        lower.includes('/register')  ||
        lower.includes('/login')     ||
        lower.includes('verify')     ||
        lower.includes('tekshir')    ||
        lower.includes('kod')        ||
        lower.includes('yozing')
      )
    ) {
      addStepTimeout(() => {
        enterCaptchaMode(text);
      }, 600);
    }
  });

  // ==============================================================
  // KICK / END / ERROR
  // ==============================================================
  bot.on('kicked', (reason) => {
    if (acc.bot !== bot) return;
    let parsed = '';
    try {
      parsed = typeof reason === 'string'
        ? extractNbtText(JSON.parse(reason)) || reason
        : extractNbtText(reason) || JSON.stringify(reason);
    } catch (_) { parsed = String(reason); }

    const clean = parsed.replace(/\s+/g, ' ').trim();
    console.log(`[KICKED:${acc.config.username}]`, clean);
    notifyOwner(`🚫 [${acc.config.username}] kick:\n${clean.slice(0, 1000)}`);
    acc.bot = null;
    scheduleReconnect(acc, 'Kick qilindi');
  });

  bot.on('end', (reason) => {
    if (acc.bot !== bot) return;
    console.log(`[END:${acc.config.username}]`, reason || 'Ulanish yopildi');
    acc.bot = null;
    scheduleReconnect(acc, 'Sessiya tugadi');
  });

  bot.on('error', (err) => {
    if (acc.bot !== bot) return;
    console.log(`[ERROR:${acc.config.username}]`, err.message);
    acc.bot = null;
    scheduleReconnect(acc, 'Xatolik: ' + err.message.slice(0, 80));
  });
}

module.exports = { startAccountBot };
