// ================= ENV SOZLAMALARI =================
const TG_TOKEN    = process.env.TG_TOKEN    || '';
const OWNER_ID    = Number(process.env.OWNER_ID || 0);

const MC_HOST     = process.env.MC_HOST     || 'frokamc.uz';
const MC_PORT     = Number(process.env.MC_PORT || 25565);
const MC_VERSION  = process.env.MC_VERSION  || '1.21.11';
const SHARED_PASS = process.env.MC_PASS     || '123456';

// AI API — captcha avtomatik yechish uchun
// OmniRoute yoki rasmiy Anthropic API qo'llab-quvvatlanadi
const CLAUDE_API_KEY  = process.env.CLAUDE_API_KEY  || process.env.AI_API_KEY || '';
const CLAUDE_BASE_URL = process.env.CLAUDE_BASE_URL || 'https://api.anthropic.com';
const CLAUDE_MODEL    = process.env.CLAUDE_MODEL    || 'claude-sonnet-4-6';

// OmniRoute uchun API formati (openai-compatible vs anthropic-native)
// "openai"    → OmniRoute / OpenRouter / boshqa OpenAI-compatible proxy lar
// "anthropic" → rasmiy api.anthropic.com
const API_FORMAT = process.env.API_FORMAT || 'anthropic';

const ACCOUNTS_CONFIG = [
  {
    id: '1',
    username: process.env.MC_USER_1 || process.env.MC_USER || 'uzcraft',
    password: SHARED_PASS,
  },
  {
    id: '2',
    username: process.env.MC_USER_2 || 'moddie',
    password: SHARED_PASS,
  },
].filter((acc) => acc.username && acc.password);
// ===================================================

module.exports = {
  TG_TOKEN,
  OWNER_ID,
  MC_HOST,
  MC_PORT,
  MC_VERSION,
  SHARED_PASS,
  CLAUDE_API_KEY,
  CLAUDE_BASE_URL,
  CLAUDE_MODEL,
  API_FORMAT,
  ACCOUNTS_CONFIG,
};
