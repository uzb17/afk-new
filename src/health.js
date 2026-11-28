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
  });
}

module.exports = { startHealthServer };
