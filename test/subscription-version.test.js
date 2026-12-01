const test = require('node:test');
const assert = require('node:assert/strict');
const { MAX_VERSION, assertVersion, nextVersion } = require('../subscription-version');

test('接受正整数及 Int32 上界', () => {
  assert.equal(assertVersion(1), 1);
  assert.equal(assertVersion(MAX_VERSION), MAX_VERSION);
});

test('拒绝引发手机解析失败的时间戳及其他无效版本号', () => {
  for (const value of [20261201213605, MAX_VERSION + 1, 0, -1, 1.5, '1', NaN, Infinity, undefined]) {
    assert.throws(() => assertVersion(value), /version 必须是/);
  }
});

test('首次构建从 1 开始，后续逐次递增', () => {
  assert.equal(nextVersion(), 1);
  assert.equal(nextVersion(1), 2);
  assert.equal(nextVersion(2), 3);
});

test('旧的 14 位时间戳迁移到可导入的 version=1', () => {
  assert.equal(nextVersion(20261201213605), 1);
});

test('达到 Int32 上界后停止构建，不能生成溢出或回退版本', () => {
  assert.equal(nextVersion(MAX_VERSION - 1), MAX_VERSION);
  assert.throws(() => nextVersion(MAX_VERSION), /version 必须是/);
  assert.throws(() => nextVersion(MAX_VERSION + 1), /version 必须是/);
});
