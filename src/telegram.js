const { TG_TOKEN, OWNER_ID } = require('./config');
const { sleep } = require('./utils');
const state = require('./state');
const { scheduleReconnect } = require('./reconnect');
const { dropAllItems } = require('./inventory');

// ==============================================================
// API
// ==============================================================

async function tgApi(method, payload) {
  if (!TG_TOKEN) return null;
  const res = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/${method}`, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify(payload),
  });
  return res.json();
}

async function sendTgMessage(chatId, text, replyMarkup = null) {
  if (!TG_TOKEN || !chatId || !text) return;
  try {
    const body = { chat_id: chatId, text: String(text).slice(0, 4000) };
    if (replyMarkup) body.reply_markup = replyMarkup;
    await tgApi('sendMessage', body);
  } catch (err) {
    console.log('[TG SEND ERROR]', err.message);
  }
}

async function sendTgPhotoBuffer(chatId, pngBuffer, caption = '') {
  if (!TG_TOKEN || !chatId || !pngBuffer) return;
  try {
    const formData = new FormData();
    formData.append('chat_id', String(chatId));
    formData.append('caption', String(caption).slice(0, 1000));
    formData.append('photo', new Blob([pngBuffer], { type: 'image/png' }), 'captcha.png');
    const res = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendPhoto`, {
      method: 'POST', body: formData,
    });
    const json = await res.json();
    if (!json?.ok) console.log('[TG PHOTO API ERROR]', json?.description);
  } catch (err) {
    console.log('[TG PHOTO ERROR]', err.message);
  }
}

function notifyOwner(text) {
  if (!OWNER_ID || !TG_TOKEN) return;
  sendTgMessage(OWNER_ID, text);
}

// ==============================================================
// CHAT BUFFER — 2.5 soniyada bir yuborish (rate-limit himoya)
// ==============================================================

setInterval(() => {
  if (!state.chatRelayEnabled || !OWNER_ID || state.chatBuffer.length === 0) return;
  const lines = [];
  let len = 0;
  while (state.chatBuffer.length > 0) {
    const line = state.chatBuffer[0];
    if (len + line.length + 1 > 3800 && lines.length > 0) break;
    lines.push(state.chatBuffer.shift());
    len += line.length + 1;
  }
  if (lines.length > 0) notifyOwner(`💬 MC Chat:\n${lines.join('\n')}`);
}, 2500);

// ==============================================================
// AKKAUNT TANLASH
// ==============================================================

function setActiveAccountByKey(key, chatId) {
  const norm = String(key).toLowerCase();
  let target = state.accountsState.get(norm);
  if (!target) {
    for (const acc of state.accountsState.values()) {
      if (acc.config.username.toLowerCase() === norm) { target = acc; break; }
    }
  }
  if (!target) {
    sendTgMessage(chatId, `❌ "${key}" akkaunti topilmadi.`);
    return;
  }
  state.setActiveAccountId(target.config.id);
  const mark = target.bot && target.bot.entity ? '🟢 Online' : '🔴 Offline';
  sendTgMessage(chatId, `🔀 Faol: [${target.config.id}] ${target.config.username} (${mark})`);
}

// ==============================================================
// BOT COMMANDS RO'YXATXATI
// ==============================================================

async function registerBotCommands() {
  if (!TG_TOKEN) return;
  const commands = [
    { command: 'switch',    description: 'Faol akkauntni almashtirish' },
    { command: 'online',    description: 'Online o\'yinchilar ro\'yxati' },
    { command: 'drop',      description: 'Inventarni tashlash' },
    { command: 'status',    description: 'Akkauntlar holati' },
    { command: 'chat',      description: 'MC chat relay yoqish/o\'chirish' },
    { command: 'reconnect', description: 'Faol akkauntni qayta ulash' },
    { command: 'captcha',   description: 'Captcha holatini so\'rash' },
    { command: 'help',      description: 'Yordam' },
  ];
  const data = await tgApi('setMyCommands', { commands });
  if (data?.ok) console.log('[TG] Buyruqlar menyusi o\'rnatildi.');
}

// ==============================================================
// POLLING
// ==============================================================

async function startTelegramPolling() {
  if (!TG_TOKEN) {
    console.log('[TG] TG_TOKEN yo\'q — Telegram bot o\'chiq.');
    return;
  }

  await registerBotCommands();
  let offset = 0;
  const names = Array.from(state.accountsState.values()).map(a => a.config.username).join(', ');
  console.log('[TG] Polling boshlandi...');
  notifyOwner(`🤖 Bot ishga tushdi.\nAkkauntlar: ${names}`);

  while (true) {
    try {
      const data = await tgApi('getUpdates', {
        offset, timeout: 25,
        allowed_updates: ['message', 'callback_query'],
      });

      if (!data?.ok || !Array.isArray(data.result)) continue;

      for (const update of data.result) {
        offset = update.update_id + 1;

        // --- Callback query (inline keyboard) ---
        if (update.callback_query) {
          const cb = update.callback_query;
          if (!OWNER_ID || cb.from?.id !== OWNER_ID) {
            await tgApi('answerCallbackQuery', { callback_query_id: cb.id, text: 'Ruxsat yo\'q', show_alert: true });
            continue;
          }
          if (cb.data?.startsWith('switch_')) {
            setActiveAccountByKey(cb.data.replace('switch_', ''), cb.message?.chat?.id);
            await tgApi('answerCallbackQuery', { callback_query_id: cb.id, text: 'Tanlandi' });
          }
          continue;
        }

        const msg = update.message;
        if (!msg?.text) continue;
        if (!OWNER_ID || msg.from.id !== OWNER_ID) {
          await sendTgMessage(msg.chat.id, '⛔ Ruxsat yo\'q.');
          continue;
        }

        const rawText = msg.text.trim();
        const parts   = rawText.split(/\s+/);
        const cmd     = parts[0].toLowerCase();

        // ---- /help / /start ----
        if (cmd === '/start' || cmd === '/help') {
          const active = state.getActiveAccount();
          await sendTgMessage(msg.chat.id,
            `✅ Multi-Account MC Bot\n👉 Faol: [${active?.config.id}] ${active?.config.username}\n\n` +
            `• /switch — akkaunt almashtirish\n` +
            `• /online — online o'yinchilar\n` +
            `• /drop — inventarni tashlash\n` +
            `• /status — akkauntlar holati\n` +
            `• /chat — chat relay toggle\n` +
            `• /reconnect — qayta ulash\n` +
            `• /captcha — captcha holati\n\n` +
            `MC ga xabar: faqat yozing (mc prefikssiz)\n` +
            `MC buyruq: mc /pay casxuz 100k`
          );
          continue;
        }

        // ---- /switch ----
        if (cmd === '/switch') {
          if (parts[1]) {
            setActiveAccountByKey(parts[1], msg.chat.id);
          } else {
            const rows = Array.from(state.accountsState.values()).map(acc => [{
              text: `${acc.bot?.entity ? '🟢' : '🔴'} [${acc.config.id}] ${acc.config.username}${acc.config.id === state.activeAccountId ? ' ✅' : ''}`,
              callback_data: `switch_${acc.config.id}`,
            }]);
            await sendTgMessage(msg.chat.id, '🔀 Akkaunt tanlang:', { inline_keyboard: rows });
          }
          continue;
        }

        // ---- /online ----
        if (cmd === '/online') {
          const active = state.getActiveAccount();
          const bot = active?.bot;
          if (bot?.players) {
            const names = Object.keys(bot.players);
            await sendTgMessage(msg.chat.id,
              `👥 [${active.config.username}] — ${names.length} ta online:\n${names.join(', ') || '—'}`
            );
          } else {
            await sendTgMessage(msg.chat.id, `🔴 [${active?.config.username}] serverda emas.`);
          }
          continue;
        }

        // ---- /drop ----
        if (cmd === '/drop') {
          const active = state.getActiveAccount();
          const bot = active?.bot;
          if (bot?.entity) {
            const count = await dropAllItems(active, true);
            await sendTgMessage(msg.chat.id,
              count === 0
                ? `🎒 [${active.config.username}] inventari bo'sh.`
                : `🗑 [${active.config.username}] ${count} ta slot tashlandi.`
            );
          } else {
            await sendTgMessage(msg.chat.id, `🔴 [${active?.config.username}] serverda emas.`);
          }
          continue;
        }

        // ---- /chat ----
        if (cmd === '/chat') {
          state.chatRelayEnabled = !state.chatRelayEnabled;
          state.chatBuffer = [];
          await sendTgMessage(msg.chat.id,
            state.chatRelayEnabled
              ? '🔔 Chat relay YOQILDI.'
              : '🔕 Chat relay O\'CHIRILDI.'
          );
          continue;
        }

        // ---- /status ----
        if (cmd === '/status') {
          const lines = [];
          for (const acc of state.accountsState.values()) {
            const mark = acc.config.id === state.activeAccountId ? '👉 ' : '';
            if (acc.bot?.entity) {
              const p = acc.bot.entity.position;
              const items = acc.bot.inventory?.items().length ?? 0;
              const captchaWait = acc.awaitingUserInput ? ' | ⏳ Captcha kutilmoqda' : '';
              const autoMode   = acc.captchaSolving    ? ' | 🤖 Auto yechilmoqda' : '';
              lines.push(
                `${mark}🟢 [${acc.config.id}] ${acc.config.username}${captchaWait}${autoMode}\n` +
                `   📍 X:${Math.round(p.x)} Y:${Math.round(p.y)} Z:${Math.round(p.z)} | 🎒 ${items} slot`
              );
            } else {
              lines.push(`${mark}🔴 [${acc.config.id}] ${acc.config.username} — Offline`);
            }
          }
          await sendTgMessage(msg.chat.id,
            `📊 Holat:\n\n${lines.join('\n\n')}\n\n💬 Chat: ${state.chatRelayEnabled ? 'Yoq' : 'O\'chiq'}`
          );
          continue;
        }

        // ---- /reconnect ----
        if (cmd === '/reconnect') {
          const active = state.getActiveAccount();
          if (!active) continue;
          await sendTgMessage(msg.chat.id, `🔄 [${active.config.username}] qayta ulanilmoqda...`);
          if (active.bot) { try { active.bot.quit(); } catch (_) {} active.bot = null; }
          scheduleReconnect(active, 'Telegram orqali qayta ulash');
          continue;
        }

        // ---- /captcha ----
        if (cmd === '/captcha') {
          const lines = [];
          for (const acc of state.accountsState.values()) {
            if (acc.awaitingUserInput) {
              lines.push(`⏳ [${acc.config.username}] captcha kutilmoqda`);
            } else if (acc.captchaSolving) {
              lines.push(`🤖 [${acc.config.username}] auto yechilmoqda...`);
            } else {
              lines.push(`✅ [${acc.config.username}] captcha yo'q`);
            }
          }
          await sendTgMessage(msg.chat.id, lines.join('\n'));
          continue;
        }

        // ---- CAPTCHA JAVOBI (manual) ----
        // Agar biron akkount captcha kutayotgan bo'lsa, bu xabar javob sifatida qabul qilinadi
        let captchaAcc = null;
        if (state.getActiveAccount()?.awaitingUserInput) {
          captchaAcc = state.getActiveAccount();
        } else {
          for (const acc of state.accountsState.values()) {
            if (acc.awaitingUserInput && acc.bot?.entity) { captchaAcc = acc; break; }
          }
        }

        if (captchaAcc && captchaAcc.awaitingUserInput && captchaAcc.bot?.entity) {
          captchaAcc.awaitingUserInput = false;
          const lower = rawText.toLowerCase();

          if (!['ok', 'davom', 'next', 'skip'].includes(lower)) {
            const toSend = /^mc\s+/i.test(rawText)
              ? rawText.replace(/^mc\s+/i, '').trim()
              : rawText;
            if (toSend) {
              captchaAcc.bot.chat(toSend);
              console.log(`[TG->MC:${captchaAcc.config.username} (captcha)] ${toSend}`);
            }
          }

          await sendTgMessage(msg.chat.id, `▶️ [${captchaAcc.config.username}] javob yuborildi.`);
          setTimeout(() => {
            if (typeof captchaAcc.continueAfterUserInput === 'function') {
              captchaAcc.continueAfterUserInput();
            }
          }, 2000);
          continue;
        }

        // ---- ODDIY MC XABAR ----
        const active = state.getActiveAccount();
        const mcText = /^mc\s+/i.test(rawText)
          ? rawText.replace(/^mc\s+/i, '').trim()
          : rawText;

        if (mcText && active?.bot?.entity) {
          active.bot.chat(mcText);
          console.log(`[TG->MC:${active.config.username}] ${mcText}`);
          await sendTgMessage(msg.chat.id, `📤 [${active.config.username}]: ${mcText}`);
        } else {
          await sendTgMessage(msg.chat.id, `🔴 [${active?.config.username}] serverda emas.`);
        }
      }
    } catch (err) {
      console.log('[TG POLL ERROR]', err.message);
      await sleep(5000);
    }
  }
}

module.exports = {
  startTelegramPolling,
  sendTgMessage,
  sendTgPhotoBuffer,
  notifyOwner,
  tgApi,
};
