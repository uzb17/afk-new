const { sleep, randomDelay } = require('./utils');

async function dropAllItems(acc, isManual = false) {
  const bot = acc.bot;
  if (!bot || !bot.entity || !bot.inventory || acc.isDropping) return 0;

  const items = bot.inventory.items();
  if (items.length === 0) return 0;

  acc.isDropping = true;
  console.log(`[INVENTORY:${acc.config.username}] (${isManual ? 'MANUAL' : 'AUTO'}) ${items.length} slot tashlanmoqda...`);
  let dropped = 0;

  try {
    for (const item of items) {
      if (!acc.bot || acc.bot !== bot || !bot.entity) break;
      try {
        await bot.tossStack(item);
        dropped++;
        await sleep(randomDelay(200, 500));
      } catch (err) {
        console.log(`[DROP ERROR:${acc.config.username}]`, err.message);
      }
    }
  } finally {
    acc.isDropping = false;
  }

  return dropped;
}

module.exports = { dropAllItems };
