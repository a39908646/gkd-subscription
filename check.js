// 静态回归：官方选择器引擎 + 脱敏快照；不触发手机上的动作。
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const JSON5 = require('json5');
const { unzipSync } = require('fflate');
const { assertVersion } = require('./subscription-version');
const ROOT = __dirname;
const asArray = (v) => v == null ? [] : Array.isArray(v) ? v : [v];
let enginePromise;
const engine = () => enginePromise ??= import('@gkd-kit/selector');

function prepareSnapshot(raw) {
  if (!raw.appId || !raw.activityId || !Array.isArray(raw.nodes) || !raw.nodes.length) {
    throw new Error('快照缺少 appId/activityId/nodes');
  }
  const byId = new Map();
  const children = new Map();
  for (const node of raw.nodes) {
    if (byId.has(node.id)) throw new Error(`重复节点 ID: ${node.id}`);
    byId.set(node.id, node);
    if (!children.has(node.pid)) children.set(node.pid, []);
    children.get(node.pid).push(node);
  }
  const roots = raw.nodes.filter((n) => !byId.has(n.pid));
  if (roots.length !== 1) throw new Error(`快照必须有且只有一个根节点，实际 ${roots.length}`);
  const root = roots[0];
  const visited = new Set();
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    if (visited.has(node.id)) throw new Error('快照节点存在循环');
    visited.add(node.id);
    stack.push(...(children.get(node.id) || []));
  }
  if (visited.size !== byId.size) throw new Error('快照存在不可达或循环节点');
  for (const list of children.values()) list.sort((a, b) => (a.index ?? a.attr?.index ?? 0) - (b.index ?? b.attr?.index ?? 0));
  return { ...raw, root, byId, children };
}

async function makeAdapter(snapshot) {
  const { JsNodeAdapter, FastQuery } = await engine();
  class SnapshotAdapter extends JsNodeAdapter {
    getAttr(node, name) {
      if (name === 'parent') return this.getParent(node);
      if (name === 'index') return node.index ?? node.attr?.index ?? null;
      if (name === 'childCount') return this.getChildCount(node);
      if (name === 'vid' && node.attr?.vid === undefined) {
        const id = node.attr?.id;
        return id?.startsWith(snapshot.appId + ':id/') ? id.split(':id/')[1] : null;
      }
      return node.attr?.[name] ?? null;
    }
    getName(node) { return this.getAttr(node, 'name'); }
    getChildCount(node) { return (snapshot.children.get(node.id) || []).length; }
    getChild(node, i) { return snapshot.children.get(node.id)?.[i] ?? null; }
    getParent(node) { return snapshot.byId.get(node.pid) ?? null; }
    getNodeKey(node) { return node.id; }
    getRoot() { return snapshot.root; }
    // 默认 JS 适配器只按属性过滤。这里额外使用采集时的索引可达性标记。
    *getFastQueryDescendants(node, queries) {
      const stack = [node];
      while (stack.length) {
        const candidate = stack.pop();
        if (queries.some((query) => {
          const text = query instanceof FastQuery.Text;
          const flag = text ? 'textQf' : 'idQf';
          // 旧版 quickFind 不能区分 text/id；缺失新标记时只能近似查询。
          if (Object.hasOwn(candidate, flag) && candidate[flag] !== true) return false;
          const attr = text ? 'text' : query instanceof FastQuery.Vid ? 'vid' : 'id';
          return query.accepts(this.getAttr(candidate, attr));
        })) yield candidate;
        const children = snapshot.children.get(candidate.id) || [];
        for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
      }
    }
  }
  return new SnapshotAdapter();
}

function compileRule(rule, Selector) {
  const result = {};
  for (const kind of ['matches', 'anyMatches', 'excludeMatches', 'excludeAllMatches']) {
    const sources = asArray(rule[kind]);
    if (sources.some((s) => typeof s !== 'string' || !s.trim())) throw new Error(`${kind} 必须是非空选择器字符串`);
    result[kind] = sources.map((s) => Selector.parse(s).value);
  }
  if (!result.matches.length && !result.anyMatches.length) throw new Error('缺少 matches / anyMatches');
  return result;
}

function activityMatches(value, actual, appId) {
  return actual.startsWith(value.startsWith('.') ? appId + value : value);
}

async function evaluateRule(appId, rule, raw, fast = !!rule.fastQuery) {
  const { Selector, MatchOptions } = await engine();
  const snapshot = raw.byId ? raw : prepareSnapshot(raw);
  const adapter = await makeAdapter(snapshot);
  const selectors = compileRule(rule, Selector);
  if (snapshot.appId !== appId) return { matched: false, reason: 'appId 不匹配' };
  if (asArray(rule.activityIds).length && !asArray(rule.activityIds).some((id) => activityMatches(id, snapshot.activityId, appId))) {
    return { matched: false, reason: 'activityIds 不匹配' };
  }
  if (asArray(rule.excludeActivityIds).some((id) => activityMatches(id, snapshot.activityId, appId))) {
    return { matched: false, reason: 'excludeActivityIds 排除' };
  }
  const query = (list) => list.map((s) => adapter.querySelector(snapshot.root, s, new MatchOptions(fast)));
  const all = query(selectors.matches);
  const any = query(selectors.anyMatches);
  if (all.some((n) => !n) || (any.length && !any.some(Boolean))) return { matched: false, reason: '必需选择器未命中' };
  if (query(selectors.excludeMatches).some(Boolean)) return { matched: false, reason: 'excludeMatches 排除' };
  if (selectors.excludeAllMatches.length && query(selectors.excludeAllMatches).every(Boolean)) {
    return { matched: false, reason: 'excludeAllMatches 排除' };
  }
  const node = all.at(-1) || any.find(Boolean);
  return { matched: !!node, nodeId: node?.id, reason: node ? `命中 #${node.id}` : '无目标节点' };
}

async function loadRemoteSnapshot(url) {
  // 可选远程回归只接受 GKD 的数字短号；本地时间戳应使用 fixtures。
  const match = /^https:\/\/(?:i\.gkd\.li\/(?:i|import)\/|f\.gkd\.li\/)(\d+)\/?$/.exec(url);
  if (!match) throw new Error(`不支持的快照地址: ${url}`);
  const id = match[1];
  const cacheRoot = process.env.GKD_CACHE_DIR || (process.platform === 'win32'
    ? 'D:/ProgramData/temp/gkd-subscription-cache' : path.join(os.tmpdir(), 'gkd-subscription-cache'));
  fs.mkdirSync(cacheRoot, { recursive: true });
  const cache = path.join(cacheRoot, id + '.json');
  if (fs.existsSync(cache)) return prepareSnapshot(JSON.parse(fs.readFileSync(cache, 'utf8')));
  const response = await fetch(`https://f.gkd.li/${id}`, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`下载快照失败: HTTP ${response.status}`);
  const zip = unzipSync(new Uint8Array(await response.arrayBuffer()));
  const filename = Object.keys(zip).find((name) => /(^|\/)snapshot\.json$/.test(name));
  if (!filename) throw new Error('快照 zip 中缺少 snapshot.json');
  const json = Buffer.from(zip[filename]).toString('utf8');
  const snapshot = prepareSnapshot(JSON.parse(json));
  fs.writeFileSync(cache, json);
  return snapshot;
}

async function main() {
  const subscription = JSON5.parse(fs.readFileSync(path.join(ROOT, 'gkd.json5'), 'utf8'));
  assertVersion(subscription.version);
  console.log(`✓ 订阅版本号 ${subscription.version} 在 GKD Int 范围内`);
  const remote = process.argv.includes('--remote');
  const { Selector } = await engine();
  const apps = fs.readdirSync(path.join(ROOT, 'apps')).filter((f) => f.endsWith('.json5')).sort()
    .map((f) => JSON5.parse(fs.readFileSync(path.join(ROOT, 'apps', f), 'utf8')));
  if (!apps.length) throw new Error('apps/ 中没有应用');
  const rules = new Map();
  for (const app of apps) {
    if (typeof app.id !== 'string' || !app.id || !Array.isArray(app.groups)) throw new Error('应用缺少 id/groups');
    const groupKeys = new Set();
    for (const group of app.groups) {
      if (!Number.isInteger(group.key) || !group.name || groupKeys.has(group.key)) throw new Error(`${app.id}: 分组名称/key 缺失或重复`);
      groupKeys.add(group.key);
      const ruleKeys = new Set();
      for (const [index, value] of asArray(group.rules).entries()) {
        const local = typeof value === 'string' ? { matches: value } : value;
        const key = local.key ?? index;
        if (ruleKeys.has(key)) throw new Error(`${app.id}/${group.key}: 重复规则 key=${key}`);
        ruleKeys.add(key);
        const rule = { ...group, ...local };
        compileRule(rule, Selector);
        const id = `${app.id}/${group.key}/${key}`;
        if (rules.has(id)) throw new Error(`重复规则: ${id}`);
        rules.set(id, { appId: app.id, rule, positiveCount: 0 });
      }
    }
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'fixtures', 'cases.json'), 'utf8'));
  let failures = 0;
  let total = 0;
  const snapshots = new Map();
  for (const test of manifest.cases) {
    total++;
    try {
      const entry = rules.get(test.rule);
      if (!entry) throw new Error('测试指向不存在的规则');
      if (typeof test.matched !== 'boolean') throw new Error('测试必须声明 matched');
      if (!snapshots.has(test.snapshot)) {
        const file = path.resolve(ROOT, 'fixtures', test.snapshot);
        if (!file.startsWith(path.resolve(ROOT, 'fixtures') + path.sep)) throw new Error('快照路径超出 fixtures');
        snapshots.set(test.snapshot, prepareSnapshot(JSON.parse(fs.readFileSync(file, 'utf8'))));
      }
      const snapshot = snapshots.get(test.snapshot);
      const result = await evaluateRule(entry.appId, entry.rule, snapshot);
      if (result.matched !== test.matched || (test.nodeId !== undefined && result.nodeId !== test.nodeId)) {
        throw new Error(`期望 ${test.matched ? '命中 #' + test.nodeId : '不命中'}，实际 ${result.reason}`);
      }
      if (test.matched) entry.positiveCount++;
      console.log(`✓ ${test.rule} @ ${test.snapshot}: ${result.reason}`);
    } catch (error) {
      failures++;
      console.error(`✗ ${test.rule} @ ${test.snapshot}: ${error.message}`);
    }
  }
  for (const [id, entry] of rules) {
    if (remote) {
      for (const url of asArray(entry.rule.snapshotUrls)) {
        total++;
        try {
          const snapshot = await loadRemoteSnapshot(url);
          const result = await evaluateRule(entry.appId, entry.rule, snapshot);
          if (!result.matched) throw new Error(result.reason);
          entry.positiveCount++;
          console.log(`✓ ${id} @ ${url}: ${result.reason}`);
          if (entry.rule.fastQuery && snapshot.nodes.some((n) => !Object.hasOwn(n, 'idQf') || !Object.hasOwn(n, 'textQf'))) {
            console.warn('  ! 快照缺少细分索引标记；fastQuery 仅能近似验证，请在真机确认');
          }
        } catch (error) {
          failures++;
          console.error(`✗ ${id} @ ${url}: ${error.message}`);
        }
      }
    }
    if (!entry.positiveCount) {
      failures++;
      console.error(`✗ ${id}: 没有通过的正例，必须补充快照测试`);
    }
  }
  console.log(`\n规则 ${rules.size} 条；快照用例 ${total} 项；失败 ${failures} 项`);
  if (failures) process.exitCode = 1;
}

module.exports = { prepareSnapshot, evaluateRule, compileRule, loadRemoteSnapshot };
if (require.main === module) main().catch((error) => { console.error(error.message); process.exitCode = 1; });
