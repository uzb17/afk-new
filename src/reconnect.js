const { sleep } = require('./utils');

function cleanupAccountTimers(acc) {
  if (acc.antiAfkInterval)  { clearInterval(acc.antiAfkInterval);  acc.antiAfkInterval  = null; }
  if (acc.dropItemsInterval){ clearInterval(acc.dropItemsInterval); acc.dropItemsInterval= null; }
  if (acc.reconnectTimeout) { clearTimeout(acc.reconnectTimeout);   acc.reconnectTimeout = null; }
  if (Array.isArray(acc.stepTimeouts)) {
    for (const t of acc.stepTimeouts) clearTimeout(t);
    acc.stepTimeouts = [];
  }
}

function scheduleReconnect(acc, reason) {
  if (acc.isReconnecting) return;
  acc.isReconnecting         = true;
  acc.awaitingUserInput      = false;
  acc.continueAfterUserInput = null;
  acc.captchaSolving         = false;
  cleanupAccountTimers(acc);

  console.log(`[RECONNECT:${acc.config.username}] ${reason}. 15s dan keyin qayta ulanadi...`);

  // notifyOwner — lazy require (circular dependency dan qochish)
  try {
    const { notifyOwner } = require('./telegram');
    notifyOwner(`⚠️ [${acc.config.username}] ${reason}. 15s dan keyin qayta ulanadi...`);
  } catch (_) {}

  acc.reconnectTimeout = setTimeout(() => {
    acc.isReconnecting = false;
    const { startAccountBot } = require('./bot');
    startAccountBot(acc);
  }, 15000);
}

module.exports = { cleanupAccountTimers, scheduleReconnect };
