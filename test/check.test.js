const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { prepareSnapshot, evaluateRule } = require('../check');
const appId = 'com.jingdong.app.mall';
const load = (id) => JSON.parse(fs.readFileSync(path.join(__dirname, '../fixtures', id + '.json'), 'utf8'));
const scratch = () => load('1796095647085');
const scratchSelector = '[text="立即刮卡"][clickable=true]';
const backSelector = '[vid="b1u"][text="点击立即返回"]';

test('matches 必须全部命中，部分命中不能报告成功', async () => {
  const result = await evaluateRule(appId, { matches: [scratchSelector, '[text="不存在的按钮"]'] }, scratch());
  assert.equal(result.matched, false);
});
test('anyMatches 任一命中即可，matches 仍然是必需条件', async () => {
  assert.equal((await evaluateRule(appId, { anyMatches: ['[text="不存在"]', scratchSelector] }, scratch())).nodeId, 128);
  assert.equal((await evaluateRule(appId, { matches: '[text="不存在"]', anyMatches: [scratchSelector] }, scratch())).matched, false);
});
test('excludeMatches 命中任一个即排除', async () => {
  assert.equal((await evaluateRule(appId, { matches: scratchSelector, excludeMatches: ['[text="不存在"]', scratchSelector] }, scratch())).matched, false);
});
test('excludeAllMatches 必须全部命中才排除', async () => {
  assert.equal((await evaluateRule(appId, { matches: scratchSelector, excludeAllMatches: [scratchSelector, '[text="不存在"]'] }, scratch())).matched, true);
  assert.equal((await evaluateRule(appId, { matches: scratchSelector, excludeAllMatches: [scratchSelector, '[clickable=true]'] }, scratch())).matched, false);
});
test('WebView textQf=false 时，启用 fastQuery 必须暴露漏匹配', async () => {
  assert.equal((await evaluateRule(appId, { matches: scratchSelector }, scratch())).nodeId, 128);
  assert.equal((await evaluateRule(appId, { matches: scratchSelector, fastQuery: true }, scratch())).matched, false);
});
test('原生返回徽标 idQf=true 时可快速查询，b1u 拼成 biu 必须失败', async () => {
  assert.equal((await evaluateRule(appId, { matches: backSelector, fastQuery: true }, load('1796092260473'))).nodeId, 479);
  assert.equal((await evaluateRule(appId, { matches: '[vid="biu"][text="点击立即返回"]', fastQuery: true }, load('1796092260473'))).matched, false);
});
test('解析失败必须报错，不能当作未命中或成功', async () => {
  await assert.rejects(() => evaluateRule(appId, { matches: '[text=' }, scratch()));
});
test('appId、Activity 包含与排除条件参与结果', async () => {
  assert.equal((await evaluateRule('other.app', { matches: scratchSelector }, scratch())).matched, false);
  assert.equal((await evaluateRule(appId, { matches: scratchSelector, activityIds: 'other.Activity' }, scratch())).matched, false);
  assert.equal((await evaluateRule(appId, { matches: scratchSelector, excludeActivityIds: 'com.jd.lib.babel.' }, scratch())).matched, false);
});
test('脱敏快照仍保留父子层级，可从文字选中可点击祖先', async () => {
  // 使用已知直接父节点验证，避免依赖页面上父节点是否可点击。
  const snapshot = load('1796092260473');
  const target = snapshot.nodes.find((n) => n.id === 479);
  const parent = snapshot.nodes.find((n) => n.id === target.pid);
  const selected = await evaluateRule(appId, { matches: '@[childCount>0] > [text="点击立即返回"]' }, snapshot);
  assert.equal(selected.nodeId, parent.id);
});
test('节点顺序打乱后仍按原始 index 遍历', async () => {
  const raw = scratch();
  raw.nodes.reverse();
  assert.equal((await evaluateRule(appId, { matches: scratchSelector }, raw)).nodeId, 128);
});
test('快照重复 ID 或不可达节点必须拒绝', () => {
  const raw = scratch();
  raw.nodes.push(raw.nodes[0]);
  assert.throws(() => prepareSnapshot(raw), /重复节点/);
  const other = scratch();
  other.nodes.push({ id: 99999, pid: 99999, attr: {} });
  assert.throws(() => prepareSnapshot(other), /不可达|循环/);
});
