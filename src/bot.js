const mineflayer = require('mineflayer');
const { MC_HOST, MC_PORT, MC_VERSION } = require('./config');
const { sleep, randomDelay, extractNbtText } = require('./utils');
const { dropAllItems } = require('./inventory');
const { applyMapPacketToBuffer, mapDataToPngBuffer } = require('./captcha');
const state = require('./state');

function getNotifyOwner()      { return require('./telegram').notifyOwner; }
function getSendTgPhoto()      { return require('./telegram').sendTgPhotoBuffer; }
function getScheduleReconnect(){ return require('./reconnect').scheduleReconnect; }
function getCleanupTimers()    { return require('./reconnect').cleanupAccountTimers; }

function startAccountBot(acc) {
  getCleanupTimers()(acc);

  acc.isDropping        = false;
  acc.awaitingUserInput = false;
  acc.captchaSolving    = false;
  acc.mapCanvas         = null;
  acc.hasMapPixels      = false;
  acc.mapSentToUser     = false;
  acc.promptSentToUser  = false;

  const bot = mineflayer.createBot({
    host: MC_HOST, port: MC_PORT,
    username: acc.config.username,
    version: MC_VERSION,
  });
  acc.bot = bot;

  let loginSent        = false;
  let captchaTriggered = false;

  // ==============================================================
  // LOGIN
  // ==============================================================
  function runLoginAndCommands() {
    if (loginSent) return;
    loginSent = true;
    acc.awaitingUserInput = false;
    console.log(`[CMD:${acc.config.username}] /login yuborilmoqda...`);
    bot.chat(`/login ${acc.config.password}`);
    setTimeout(() => { if (acc.bot===bot) bot.chat('/server anarxiya2'); }, 6000);
    setTimeout(() => { if (acc.bot===bot) bot.chat('/pay casxuz 1m'); },   14000);
    setTimeout(() => { if (acc.bot===bot) bot.chat('/tpa casxuz'); },       19000);
  }

  acc.continueAfterUserInput = () => {
    if (acc.bot !== bot) return;
    runLoginAndCommands();
  };

  // ==============================================================
  // RASM YUBORISH
  // ==============================================================
  async function sendMapPhoto() {
    if (acc.mapSentToUser) return;
    if (!acc.hasMapPixels || !acc.mapCanvas) {
      // Xarita yo'q — matn so'raymiz
      if (!acc.promptSentToUser) {
        acc.promptSentToUser = true;
        getNotifyOwner()(
          `⚠️ [${acc.config.username}] Xarita kelmadi.\nJavobni to'g'ridan yozing:`
        );
      }
      return;
    }

    const png = mapDataToPngBuffer(acc.mapCanvas, 3);
    if (!png) return;

    acc.mapSentToUser = true;
    console.log(`[CAPTCHA:${acc.config.username}] PNG rasm yuborilmoqda (${png.length} bytes)...`);

    const { OWNER_ID } = require('./config');
    try {
      await getSendTgPhoto()(
        OWNER_ID,
        png,
        `🧩 [${acc.config.username}] captcha rasmi!\nJavobni yozing:`
      );
      console.log(`[CAPTCHA:${acc.config.username}] Rasm muvaffaqiyatli yuborildi!`);
    } catch (err) {
      console.log(`[CAPTCHA:${acc.config.username}] Rasm yuborishda xato:`, err.message);
    }
  }

  // ==============================================================
  // CAPTCHA MODE
  // ==============================================================
  function enterCaptchaMode(captchaText) {
    if (captchaTriggered || loginSent) return;
    captchaTriggered      = true;
    acc.awaitingUserInput = true;

    console.log(`[CAPTCHA:${acc.config.username}] "${captchaText}"`);
    console.log(`[CAPTCHA:${acc.config.username}] hasMapPixels: ${acc.hasMapPixels}`);

    // Xarita allaqachon to'ldirilgan bo'lsa — darhol yuborish
    if (acc.hasMapPixels && acc.mapCanvas) {
      console.log(`[CAPTCHA:${acc.config.username}] Xarita tayyor — darhol yuborilmoqda...`);
      sendMapPhoto();
    } else {
      // Xarita kutilmoqda — matn xabar
      console.log(`[CAPTCHA:${acc.config.username}] Xarita yo'q — kutilmoqda...`);
      getNotifyOwner()(
        `🧩 [${acc.config.username}] CAPTCHA!\n` +
        `⏳ Xarita yuklanmoqda...`
      );
      // Biroz kutib qayta urinish
      setTimeout(() => sendMapPhoto(), 2000);
      setTimeout(() => sendMapPhoto(), 5000);
    }
  }

  // ==============================================================
  // MAP PAKET LISTENERI
  // ==============================================================
  if (bot._client) {
    bot._client.on('packet', (data, meta) => {
      if (acc.bot !== bot) return;
      if (!meta || !meta.name) return;

      const name = meta.name.toLowerCase();
      if (!name.includes('map')) return;

      // Faqat "map" paketini qayta ishlash (map_chunk emas — bu world chunk)
      if (name !== 'map') return;

      console.log(`[MAP:${acc.config.username}] map paketi keldi`);

      let pixelData = null;
      let columns = 128, rows = 128, x = 0, y = 0;

      if (data.colorPatch) {
        pixelData = data.colorPatch.data;
        columns   = data.colorPatch.columns ?? 128;
        rows      = data.colorPatch.rows    ?? 128;
        x         = data.colorPatch.x       ?? 0;
        y         = data.colorPatch.y       ?? 0;
      } else if (data.data) {
        pixelData = data.data;
        columns   = data.columns ?? 128;
        rows      = data.rows    ?? 128;
        x         = data.x      ?? 0;
        y         = data.y      ?? 0;
      }

      if (!pixelData || !pixelData.length) {
        console.log(`[MAP:${acc.config.username}] pixelData bo'sh`);
        return;
      }

      const updated = applyMapPacketToBuffer(acc, { columns, rows, x, y, data: pixelData });
      console.log(`[MAP:${acc.config.username}] canvas yangilandi: ${updated}, hasPixels: ${acc.hasMapPixels}`);

      // Captcha kutilayotgan va rasm hali yuborilmagan bo'lsa — yuborish
      if (updated && acc.awaitingUserInput && !acc.mapSentToUser) {
        sendMapPhoto();
      }
    });
  }

  // ==============================================================
  // CHAT
  // ==============================================================
  bot.on('message', (jsonMsg) => {
    if (acc.bot !== bot) return;
    const text = jsonMsg.toString().trim();
    if (!text) return;

    console.log(`[CHAT:${acc.config.username}]`, text);

    if (state.chatRelayEnabled) {
      state.chatBuffer.push(`[${acc.config.username}] ${text}`);
    }

    const lower = text.toLowerCase();

    if (!loginSent && !captchaTriggered) {
      if (
        lower.includes('captcha') ||
        lower.includes('urinish') ||
        lower.includes('bot-filtr') ||
        lower.includes('iltimos')
      ) {
        enterCaptchaMode(text);
        return;
      }

      if (
        lower.includes('/login') ||
        lower.includes('/register') ||
        lower.includes('kirish uchun')
      ) {
        setTimeout(() => runLoginAndCommands(), 1000);
      }
    }
  });

  // ==============================================================
  // SPAWN
  // ==============================================================
  bot.once('spawn', () => {
    if (acc.bot !== bot) return;
    console.log(`[BOT:${acc.config.username}] Spawn — ${MC_HOST}`);
    getNotifyOwner()(`🟢 [${acc.config.username}] ${MC_HOST} serveriga kirdi.`);

    acc.antiAfkInterval = setInterval(() => {
      if (acc.bot !== bot || !bot.entity || acc.awaitingUserInput) return;
      const yaw   = bot.entity.yaw + (Math.random() * 0.4 - 0.2);
      const pitch = Math.max(-0.5, Math.min(0.5, bot.entity.pitch + (Math.random() * 0.2 - 0.1)));
      bot.look(yaw, pitch, false).catch(() => {});
      bot.setControlState('jump', true);
      setTimeout(() => { if (acc.bot === bot) bot.setControlState('jump', false); }, randomDelay(200, 500));
    }, 45000);

    acc.dropItemsInterval = setInterval(() => {
      if (!acc.awaitingUserInput && acc.bot === bot && bot.entity) dropAllItems(acc, false);
    }, 3 * 60 * 1000);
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
    try { getNotifyOwner()(`🚫 [${acc.config.username}] kick:\n${clean.slice(0,500)}`); } catch(_){}
    acc.bot = null;
    getScheduleReconnect()(acc, 'Kick qilindi');
  });

  bot.on('end', (reason) => {
    if (acc.bot !== bot) return;
    console.log(`[END:${acc.config.username}]`, reason || 'Ulanish yopildi');
    acc.bot = null;
    getScheduleReconnect()(acc, 'Sessiya tugadi');
  });

  bot.on('error', (err) => {
    if (acc.bot !== bot) return;
    console.log(`[ERROR:${acc.config.username}]`, err.message);
    acc.bot = null;
    getScheduleReconnect()(acc, 'Xatolik: ' + err.message.slice(0, 80));
  });
}

module.exports = { startAccountBot };
