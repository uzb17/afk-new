const mineflayer = require('mineflayer');
const { MC_HOST, MC_PORT, MC_VERSION } = require('./config');
const { sleep, randomDelay, extractNbtText } = require('./utils');
const { dropAllItems } = require('./inventory');
const { notifyOwner, sendTgPhotoBuffer } = require('./telegram');
const state = require('./state');

// scheduleReconnect — circular dependency dan qochish uchun lazy require
function scheduleReconnect(acc, reason) {
  require('./reconnect').scheduleReconnect(acc, reason);
}
function cleanupAccountTimers(acc) {
  require('./reconnect').cleanupAccountTimers(acc);
}

// ==============================================================
// BOT YARATISH
// ==============================================================
function startAccountBot(acc) {
  cleanupAccountTimers(acc);

  acc.isDropping        = false;
  acc.awaitingUserInput = false;
  acc.captchaSolving    = false;
  acc.mapCanvas         = null;
  acc.hasMapPixels      = false;
  acc.mapSentToUser     = false;
  acc.promptSentToUser  = false;

  const bot = mineflayer.createBot({
    host:     MC_HOST,
    port:     MC_PORT,
    username: acc.config.username,
    version:  MC_VERSION,
  });
  acc.bot = bot;

  let loginSent       = false;
  let captchaTriggered = false;

  // addStepTimeout — faqat bot hali ham ulangan bo'lsa ishga tushadi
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
    acc.awaitingUserInput = false;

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

  acc.continueAfterUserInput = () => {
    if (acc.bot !== bot || !bot.entity) return;
    runLoginAndCommands();
  };

  // ==============================================================
  // CAPTCHA REJIMI — frokamc.uz CHAT CAPTCHA
  // Bu server xarita emas, chat orqali matn captcha ishlatadi.
  // Bot captcha xabarini ko'rsa → Telegram ga yuboradi →
  // Foydalanuvchi javob yozadi → bot chatga yuboradi → login davom etadi
  // ==============================================================
  async function enterCaptchaMode(captchaText) {
    if (captchaTriggered || loginSent || acc.bot !== bot || !bot.entity) return;
    captchaTriggered      = true;
    acc.awaitingUserInput = true;

    console.log(`[CAPTCHA:${acc.config.username}] Captcha aniqlandi: "${captchaText}"`);

    // Telegram ga captcha xabarini yuborish
    notifyOwner(
      `🧩 [${acc.config.username}] CAPTCHA!\n\n` +
      `📋 Server xabari:\n"${captchaText}"\n\n` +
      `✏️ Captcha javobini shu yerga yozib yuboring:`
    );
  }

  // ==============================================================
  // SPAWN
  // ==============================================================
  bot.once('spawn', () => {
    if (acc.bot !== bot) return;
    console.log(`[BOT:${acc.config.username}] Spawn — ${MC_HOST}`);
    notifyOwner(`🟢 [${acc.config.username}] ${MC_HOST} serveriga kirdi.`);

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

    // Auto drop: har 3 daqiqada
    acc.dropItemsInterval = setInterval(() => {
      if (!acc.awaitingUserInput && acc.bot === bot && bot.entity) {
        dropAllItems(acc, false);
      }
    }, 3 * 60 * 1000);
  });

  // ==============================================================
  // CHAT — captcha aniqlash va relay
  // ==============================================================
  bot.on('message', (jsonMsg) => {
    if (acc.bot !== bot) return;
    const text = jsonMsg.toString().trim();
    if (!text) return;
    console.log(`[CHAT:${acc.config.username}]`, text);

    // Chat relay
    if (state.chatRelayEnabled) {
      state.chatBuffer.push(`[${acc.config.username}] ${text}`);
    }

    const lower = text.toLowerCase();

    // frokamc.uz captcha triggerlari
    const isCaptcha =
      lower.includes('captcha') ||
      lower.includes('urinish') ||
      lower.includes('bot-filtr') ||
      lower.includes('iltimos');   // "iltimos captchani yeching"

    if (isCaptcha && !loginSent && !captchaTriggered) {
      addStepTimeout(() => enterCaptchaMode(text), 300);
      return;
    }

    // /login yoki /register so'rasa — captcha yo'q, to'g'ri login
    const needsLogin =
      lower.includes('/login') ||
      lower.includes('/register') ||
      lower.includes('kirish uchun');

    if (needsLogin && !loginSent && !captchaTriggered) {
      addStepTimeout(() => runLoginAndCommands(), 1000);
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
    notifyOwner(`🚫 [${acc.config.username}] kick:\n${clean.slice(0, 500)}`);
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
