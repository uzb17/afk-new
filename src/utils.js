const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const randomDelay = (min = 200, max = 500) =>
  Math.floor(Math.random() * (max - min + 1)) + min;

/**
 * Mineflayer / NBT text node lardan sof matn ajratib olish
 */
function extractNbtText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(extractNbtText).join('');

  if (node.type === 'string' && typeof node.value === 'string') {
    return node.value;
  }

  let out = '';
  if (node.value && typeof node.value === 'object') {
    if (node.value.text)  out += extractNbtText(node.value.text);
    if (node.value.extra) out += extractNbtText(node.value.extra);
  }
  if (node.text)  out += extractNbtText(node.text);
  if (node.extra) out += extractNbtText(node.extra);
  return out;
}

module.exports = { sleep, randomDelay, extractNbtText };
