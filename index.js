const { sleep } = require('./src/utils');
const { ACCOUNTS_CONFIG } = require('./src/config');
const { startAccountBot } = require('./src/bot');
const { startTelegramPolling } = require('./src/telegram');
const { startHealthServer } = require('./src/health');
const { accountsState, activeAccountId } = require('./src/state');

(async () => {
  startHealthServer();

  for (let i = 0; i < ACCOUNTS_CONFIG.length; i++) {
    const cfg = ACCOUNTS_CONFIG[i];
    const accState = {
      config: cfg,
      bot: null,
      antiAfkInterval: null,
      dropItemsInterval: null,
      reconnectTimeout: null,
      stepTimeouts: [],
      isReconnecting: false,
      isDropping: false,
      // Captcha state
      awaitingUserInput: false,
      continueAfterUserInput: null,
      mapCanvas: null,
      hasMapPixels: false,
      mapSentToUser: false,
      promptSentToUser: false,
      captchaSolving: false,
    };
    accountsState.set(cfg.id, accState);
    startAccountBot(accState);

    if (i < ACCOUNTS_CONFIG.length - 1) {
      await sleep(5000);
    }
  }

  startTelegramPolling();
})();
