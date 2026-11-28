const http = require('http');
const { accountsState } = require('./state');

function startHealthServer() {
  const port = process.env.PORT || 3000;

  http.createServer((req, res) => {
    const names = Array.from(accountsState.values()).map(a => a.config.username).join(', ');
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end(`Multi-account AFK bot (${names}) is running\n`);
  }).listen(port, () => {
    console.log(`[HTTP] Health server :${port}`);
    // Render free tier da 15 daqiqada bir o'chib ketmaslik uchun o'z-o'ziga ping
    startSelfPing(port);
  });
}

function startSelfPing(port) {
  const RENDER_URL = process.env.RENDER_EXTERNAL_URL; // Render avtomatik beradi
  if (!RENDER_URL) {
    console.log('[PING] RENDER_EXTERNAL_URL yo\'q — self-ping o\'chiq.');
    return;
  }

  // Har 10 daqiqada bir o'z-o'ziga HTTP so'rov yuboradi
  setInterval(() => {
    http.get(RENDER_URL, (res) => {
      console.log(`[PING] Self-ping OK: ${res.statusCode}`);
    }).on('error', (err) => {
      console.log('[PING] Self-ping xatosi:', err.message);
    });
  }, 10 * 60 * 1000); // 10 daqiqa

  console.log(`[PING] Self-ping yoqildi → ${RENDER_URL} (har 10 daqiqada)`);
}

module.exports = { startHealthServer };
