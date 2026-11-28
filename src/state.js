// Barcha akkauntlar holati saqlanadigan umumiy Map
const accountsState = new Map();

// Hozirgi faol akkaunt ID si (Telegram buyruqlari shu akkauntga ketadi)
let activeAccountId = '1';

function getActiveAccount() {
  return accountsState.get(activeAccountId) || accountsState.values().next().value;
}

function setActiveAccountId(id) {
  activeAccountId = id;
}

// Chat relay sozlamalari
let chatRelayEnabled = true;
let chatBuffer = [];

module.exports = {
  accountsState,
  get activeAccountId() { return activeAccountId; },
  getActiveAccount,
  setActiveAccountId,
  get chatRelayEnabled() { return chatRelayEnabled; },
  set chatRelayEnabled(v) { chatRelayEnabled = v; },
  get chatBuffer() { return chatBuffer; },
  set chatBuffer(v) { chatBuffer = v; },
};
