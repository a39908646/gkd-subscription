# GKD 订阅规则

自用的 [GKD](https://gkd.li) 订阅规则库。

## 目录结构

```
gkd-subscription/
├── apps/                       # 规则源文件（手改这里）
│   ├── com.jingdong.app.mall.json5
│   └── com.maomao.app.json5
├── gkd.json5                   # 自动生成，请勿手改
├── build.js                    # 合并 apps/*.json5 → gkd.json5
├── subscription-version.js     # GKD Int32 版本号校验与递增
├── check.js                    # 官方选择器引擎执行静态回归
├── fixtures/                   # 脱敏快照及正反例清单
├── test/check.test.js           # 校验器自身的测试
├── .githooks/pre-commit         # 提交前运行测试和规则校验
├── .github/workflows/check.yml  # GitHub push / PR 自动校验
├── package.json
├── package-lock.json
└── README.md
```

**分工**：`apps/` 下每个文件是一个应用配置（`{ id, name, groups: [...] }`），一个应用一个文件；`gkd.json5` 是把它们包成订阅外壳（`{ id, name, version, apps: [...] }`）的产物。

## 改规则的流程

首次安装（Node.js 20+）：

```bash
npm ci
npm run setup-hooks
```

1. 编辑 `apps/` 下对应文件；新规则同时补充 `fixtures/cases.json` 的正例和必要反例
2. 运行测试和回归校验，再生成订阅
3. 提交并推送到 GitHub，在手机 GKD 中更新订阅

```bash
npm test
npm run check
npm run build
git add .
git commit -m "Update rules"
git push
```

本仓库启用提交钩子后，`git commit` 会自动运行 `npm test` 和 `npm run check`；任一失败就阻止提交。GitHub 的 push / PR 也会运行同样检查。

输出示例：

```
  ✓ com.jingdong.app.mall.json5        京东  组 3 / 规则 5

生成 gkd.json5  OK  version=1  apps=1
```

`version` 使用从 1 开始的递增整数，每次构建加一。GKD 的此字段是 32 位有符号整数，本项目只生成 `1..2147483647`；不能使用 14 位日期时间戳。旧版无效时间戳会在首次构建时迁移为 1，达到上界时停止构建。构建脚本、提交前检查和 CI 都会验证版本号范围。

依赖通过 `npm ci` 按 lockfile 安装；构建和本地回归不需要联网，不再临时调用 `npx`。

## 回归校验

`npm run check` 用 `@gkd-kit/selector` 解析选择器并在十份脱敏快照上执行：六条规则共 48 项正反例。它检查 `matches` 的 AND、`anyMatches` 的 OR、排除选择器、Activity 条件及目标节点 ID；分组上的公共属性会被规则继承。每条规则至少要有一个通过的正例，失败退出码为 1。

`idQf` / `textQf` 用来模拟快速查询的索引限制，因此误给 WebView 刮卡按钮开启 `fastQuery` 会导致回归失败。测试还覆盖拼错 `b1u`、部分条件命中、排除条件、损坏快照等错误。

快照文件名里的数字是本地快照时间戳，不能直接当作公开短号。已从规则中移除这些无效分享链接，改用 `fixtures/` 离线验证。快照脱敏范围和限制见 [fixtures/README.md](fixtures/README.md)。

后续规则若有真正公开的 GKD 分享链接，可填 `snapshotUrls`，再额外运行：

```bash
npm run check -- --remote
```

该模式从 `https://f.gkd.li/<短号>` 下载快照 zip。Windows 默认缓存放 `D:\ProgramData\temp\gkd-subscription-cache`，其他系统使用系统临时目录；可用 `GKD_CACHE_DIR` 覆盖。旧快照缺少细分索引标记时会警告，快速查询只能近似验证。

静态校验不会操作手机，也不覆盖点击是否有效、返回落点、延迟、冷却、动作次数与事件调度；这些仍需真机测试。

## 导入手机

远程订阅地址（在 GKD「添加订阅」中粘贴）：

```text
https://raw.githubusercontent.com/a39908646/gkd-subscription/main/gkd.json5
```

修改后先构建，再提交并推送；手机更新时读取此文件。

也可按场景使用以下方式：

| 场景 | 操作 |
|---|---|
| 临时测试某一条 | GKD 内 `首页-订阅-本地订阅` → 用「修改内存订阅」对话框，粘**应用配置**（`{ id, name, groups }`）或**规则组**（`{ key, name, rules }`），推完立刻生效 |
| 长期使用 | 把 `gkd.json5` 内容整份贴进「本地订阅」的文本编辑器 |
| 多台设备/自动更新 | 在 GKD 里「添加订阅」，填上方 GitHub Raw 地址 |

⚠️ 「修改内存订阅」不接受**单条规则**（`{ key, activityIds, matches, ... }`），会报 `miss group[0].name`。必须至少是规则组这一层。

## 现有规则

### 京东（`com.jingdong.app.mall`）

| 组 | 规则 | 触发条件 | 动作 | 延迟/冷却 |
|---|---|---|---|---|
| 浮层完成提示返回 | `[text="点击立即返回"]` | 视频浮层播放完成（每个任务都会出现一次） | `clickCenter`（真实触摸，见下方坑） | — / 1500 |
| 天天领豆-立即刮卡 | `[text="立即刮卡"][clickable=true]` | 可刮卡（旧版页面） | `click` | 1000 / 1500 |
| 天天领豆-立即刮卡 | `[desc="立即刮卡"][clickable=true]` | 可刮卡（16.2.0 新版页面，Button + desc） | `click` | 1000 / 1500 |
| 天天领豆-做任务解锁刮卡 | `[text="做任务解锁刮卡"][clickable=true]` | 无卡待解锁（旧版页面，TextView + text） | `click` | 1000 / 1500 |
| 天天领豆-做任务解锁刮卡 | `[desc="做任务解锁刮卡"][clickable=true]` | 无卡待解锁（16.2.0 新版页面，Button + desc） | `click` | 1000 / 1500 |

「天天领豆-立即刮卡」两条规则都带 `matchRoot: true`：该页有一个每秒跳动的倒计时，无障碍事件绝大多数由倒计时发出，而它和刮卡按钮是兄弟分支（见 `fixtures/1796349754663.json` 的 `#68/#69/#70` 与 `#60`），默认从事件节点向下匹配就会「时有时无」。

### 猫猫影视（`com.maomao.app`）

| 组 | 规则 | 触发条件 | 动作 | 延迟/冷却 |
|---|---|---|---|---|
| 首页公告关闭 | `[desc="我知道了"][clickable=true]` | 打开 App 弹出公告 | `clickNode` | — / 2000 |

## 写规则时踩过的坑（备忘）

**选择器**

- `vid` 里 `1`（数字一）和 `i` 常长得一样（如 `b1u` vs `biu`）。**从属性面板复制，别手打，也别看截图猜**。
- **`vid` 会被京东改**：浮层那个「点击立即返回」徽标从 `b1u` 改成了 `task_sub_text`，文字没变。凡是文字稳定、id 易变的节点，优先只写 `[text="..."]`；只有 id 才是鉴别特征时才夹 id。
- 选择器从右往左匹配：`A > B` 是先找 `B` 再校验父节点。所以「先找稳定锚点、再向上/向侧边找目标」通常更快也更稳。
- `matches: [a, b]` 是 **AND**（全部要命中）；要 OR 用 `anyMatches: [a, b]`，或者拆成两条规则。
- 想点父容器：`@[clickable=true] >n [vid="x"]` —— `@` 指定目标节点，`>n` 表示任意层祖先。
- 只写了 `desc`（内容描述）的选择器天然没有快速查询索引，必须保持 `fastQuery` 关闭；`desc` 常用于 ImageView / View 的说明文字，`text` 才是 TextView 的可见文字。
- **`text` 和 `desc` 不互通**：`[text="x"]` 不会回退去查 `contentDescription`，反之亦然。京东这类 babel 页面会把同一个按钮在版本之间从 `TextView + text` 换成 `Button + desc`（属性面板里 `text` 空、`desc` 有值、`name` 变成 `android.widget.Button`），旧规则就静默失效。改文案类规则时先看属性面板里字符串到底在哪个字段。

**性能**

- `fastQuery: true` 有格式硬要求：**末尾属性选择器的第一个表达式**必须是 `[vid='x']` / `[text='x']` / `[text*=...]` 之类的纯查找形式。写成 `[childCount=2][vid='x']` 就失效。
- WebView 合成的节点常常 `textQf: false`（查不到快速索引），这种**必须关掉 `fastQuery`**，否则永远匹配不到。
- `fastQuery` 会改变返回顺序，需要严格深度优先顺序时别开。

**行为**

- `actionMaximum` 不写 = 不限次数；要限次才写。
- `action` 默认 `click`：节点 `clickable=true` 时走 `clickNode`，否则（或不被接收时）降级 `clickCenter` 点坐标中心。
- **`click` 可能一下点出两次**：源码是「`clickNode` 后若 `result.result` 为 false，就再 `clickCenter` 补一次坐标点击」。自定义 View 常见的坑：ACTION_CLICK 已经生效（弹窗关了），但 `performAction` 返回 false，于是补的那一下落到了刚暴露出来的下层内容上（如弹窗一关就跳到详情页）。弹窗 / 浮层类按钮优先写 `action: 'clickNode'`，彻底不碰坐标。
- `clickable=true` **不代表有 `OnClickListener`**。有些 View 设成 clickable 只是为了吃掉触摸，`clickNode` 会「成功但无反应」→ 配合 `actionCd` 就变成无限点击。
- **`clickable=true` 也可能是假的**：京东任务徽标外层容器 `clickable=true`，但**没有 `OnClickListener`**（只是吃掉触摸）。`clickNode` 发 `ACTION_CLICK` 时返回 `false` 且页面不动，而**真人手指点却能返回** —— GKD 的 `clickNode` 失败后不会自动降级，于是「提示语疯狂弹、页面毫无反应」。这种触摸型 View 只能用 `clickCenter` 发真实坐标；点哪段文字/哪个节点由选择器决定，**靶心选文字本身**（容器中心可能落在图形上半部、不在触摸热区）。
- `action: 'back'` 如果非用不可，就一定配 `actionMaximum: 1` + `resetMatch: 'match'`，否则浮层不消失时会连续返回，一路退到桌面。但**如果这个浮层会随多个任务反复出现，`actionMaximum` 就只能生效一次**——此时不要用 `back`，改成 `clickNode` 点浮层自己的可点击容器（`@[clickable=true] >n [text="..."]`），靠 `actionCd` 限速：节点消失即停，重复点一次也只是再返回一次，不会退页面。
- `actionMaximum: 1` + `resetMatch: 'match'` 的计数只在「规则不再匹配」时清零。若目标浮层跟着换页一直存在，GKD 可能一次都没看到「不匹配」的中间态，计数就卡在 1 —— 表现为**第一个页面能触发，换个页面就不动了**。区分办法：杀掉 App 重开，第一次仍能触发就是计数没重置；仅 v 号变化导致全部页面都不触发则先怀疑订阅没更新。临时把 `resetMatch` 改 `'activity'` 可验证这个猜想，但正式规则要改回 `'match'`（否则每个 activity 都能再退一次，一路退到桌面）。
- `resetMatch` 默认 `'activity'`：按返回、页面跳转都会重置计数。想「元素消失再出现才重置」得显式写 `'match'`。
- 浮层只是「变可见」而不发无障碍事件时，规则不会被唤醒 → 加 `forcedTime`。
- 事件节点不含目标节点时（例如屏幕上只有倒计时在变）→ 加 `matchRoot: true`。**这是一个很难发现的坑**：GKD 默认从「本次无障碍事件的节点」向下匹配，只在节点事件很少的安静页面（如播放中的视频页）才会一直停在小节点上，此时未端选择器若不是它的子孙就永远匹配失败——而 `i.gkd.li` 审查工具是从根节点查询的，**审查工具能查到 ≠ 规则能匹配到**。京东浮层「点击立即返回」就踩了这个（同一条规则在商品列表页能触发、在视频沉浸页不触发）。
- 同一个坑的另一种形态：**页面里有个高频跳动的节点**（倒计时、计时器、进度百分比）。天天领豆页的「今日助力任务 13:57:28 后结束」每秒发一次事件，而刮卡按钮和它是**兄弟分支**（`fixtures/1796349754663.json`：#68/#69/#70 与 #60 同在父节点 #19 下），所以事件源永远盖不到按钮 → 时有时无，只有偶发的大范围事件（滚动、导航、内容刷新）才能命中。靠 `actionCd` 调快没用，必须 `matchRoot: true`；代价是每次事件都从根节点重扫一遍树，所以能配 `fastQuery` 的规则尽量配上（WebView 里 `textQf` 为 null 的配不了）。

**验证**

- `i.gkd.li` 审查工具里的「规则静态诊断」跑的是**当前打开的那张快照**，能看到每个条件的命中情况，是权威校验器。
- 审查工具的「执行选择器」走的是**真机实时查询**，浮层不在那一刻就查不到，和静态验证互不替代。
- 快照地址栏的 `https://i.gkd.li/snapshot/<ts>` 是本地链接，别人打不开；分享要拿页面右上角生成的 `https://i.gkd.li/i/<短号>`。
