// GKD RawSubscription.version 是 Kotlin Int，最大值为 2^31 - 1。
const MAX_VERSION = 2147483647;

function assertVersion(version) {
  if (!Number.isInteger(version) || version < 1 || version > MAX_VERSION) {
    throw new Error(`订阅 version 必须是 1..${MAX_VERSION} 的整数，实际为 ${version}`);
  }
  return version;
}

function nextVersion(previous = 0) {
  // 迁移旧构建脚本生成的 14 位日期时间戳；旧文件无法被 GKD 导入。
  if (Number.isSafeInteger(previous) && /^\d{14}$/.test(String(previous))) return 1;
  if (previous === 0) return 1;
  assertVersion(previous);
  return assertVersion(previous + 1);
}

module.exports = { MAX_VERSION, assertVersion, nextVersion };
