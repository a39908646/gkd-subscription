// 把 apps/*.json5 合成为单文件订阅 gkd.json5
// 用法: node build.js   (或 npm run build)
const fs = require('fs');
const path = require('path');
const JSON5 = require('json5');
const { assertVersion, nextVersion } = require('./subscription-version');

const root = __dirname;
const appsDir = path.join(root, 'apps');

// ---- 收集 apps ----
const files = fs.existsSync(appsDir)
  ? fs.readdirSync(appsDir).filter((f) => f.endsWith('.json5')).sort()
  : [];

if (!files.length) {
  console.error('apps/ 下没有 .json5 文件');
  process.exit(1);
}

const apps = [];
for (const f of files) {
  const app = JSON5.parse(fs.readFileSync(path.join(appsDir, f), 'utf8'));
  if (!app.id) {
    console.error(`\u2717 ${f}: 缺少 id 字段（应用配置必须有 id）`);
    process.exit(1);
  }
  const groups = app.groups || [];
  const rules = groups.reduce((n, g) => n + (g.rules || []).length, 0);
  console.log(`  \u2713 ${f.padEnd(34)} ${app.name || ''}  组 ${groups.length} / 规则 ${rules}`);
  apps.push(app);
}

// ---- 生成订阅 ----
const previousFile = path.join(root, 'gkd.json5');
const previousVersion = fs.existsSync(previousFile)
  ? JSON5.parse(fs.readFileSync(previousFile, 'utf8')).version : 0;
const version = nextVersion(previousVersion);

const sub = {
  id: 1,
  name: 'GKD 自用订阅',
  version,
  author: '',
  supportUri: 'https://github.com/a39908646/gkd-subscription',
  categories: [],
  globalGroups: [],
  apps,
};

const out =
  '// 由 build.js 自动生成，请勿手改\n' +
  '// 修改规则请改 apps/ 下的文件，然后运行: node build.js\n' +
  JSON5.stringify(sub, { space: 2, quote: "'" }) +
  '\n';

const target = path.join(root, 'gkd.json5');
assertVersion(JSON5.parse(out).version); // 写入前校验 GKD Int 范围
fs.writeFileSync(target, out, 'utf8');
assertVersion(JSON5.parse(fs.readFileSync(target, 'utf8')).version); // 回读校验
console.log(`\n生成 gkd.json5  OK  version=${version}  apps=${apps.length}`);
