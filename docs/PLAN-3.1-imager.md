# 万象寰宇 3.1 · 深空影像台 实施方案

> 目标：完整审查现有代码 → 复刻参考视频中的「真实影像行星观测台」效果 → 全量测试 → 清理 → 推送 GitHub → 重新部署。

---

## 一、现状审查结论

### 1.1 工程结构（构建链）

本项目不是「一个 HTML 文件」，而是一条**分片源码 → 单文件产物**的构建流水线：

```
.work/cosmic_atlas_3_0.original.html   基础骨架（HTML + 内联引擎，3622 行）
        ├─ interface.css / polish-aaa.css / encyclopedia.css / sandbox2.css   ← 样式层
        ├─ continuation.py        ← 引导巡览 / 类比 / 语音 / 护照 / 测验
        ├─ encyclopedia-build.py  ← 星海百科 25262 条
        ├─ sandbox2.js            ← 宇宙沙盘 2（独立 WebGL2 引擎 + 存档）
        ├─ earth-hd.js            ← 地球高精度地貌 / 极光 / 地标
        ├─ motion.js / dynamics.js / lab.js / scenes.js / monsters.js / flight.js
        ├─ ui.js                  ← 场景导览文案、移动端布局度量
        └─ book-textures.json     ← 内嵌贴图（Earth/Moon/Mars/Jupiter/Saturn 1024×512）
                    ↓  python .work/assemble.py
cosmic_atlas_3_0.html            单文件产物（2.86 MB，Three.js 以 base64 importmap 内联）
                    ↓  node desktop/build_desktop.mjs / android/build_apk.mjs
dist_exe/  dist_apk/             双端安装包
```

关键约束：**离线优先**。产物不依赖 CDN，所有贴图/引擎必须内联。这是本次改造的硬边界。

### 1.2 功能地图与耦合关系

| 模块 | 入口 | 与其他模块的耦合 |
|---|---|---|
| 七重尺度 L0–L5 | 底部 Dock `.scale-btn` | `SCALE_META` / `scaleGroups` / `switchScale()` / `celestialBodies[]` |
| L0 地月系 | `buildL0EarthMoon()` → `registerBody()` | 撞击实验室、彗星、地标聚焦、降落提示 |
| L0-B 地表生态 | `buildL0BSurfaceEco()` | 独立光照组，不与 L0 共用 |
| 左面板 天体档案/遥测 | `renderEncyclopedia()` / `updateLeftPanelTelemetry()` | 依赖 `ENCYCLOPEDIA`、`celestialBodies` |
| 右面板 实验室/探索/光学 | `lab.js` | 依赖 `state.selectedExperiment`、`celestialBodies` |
| 星海百科 | `cosmicBook`（encyclopedia.js） | 懒加载 `encyclopedia-catalog.js`（36 MB） |
| 宇宙沙盘 2 | `sb`（sandbox2.js） | 独立渲染器，`frame()` 抢占主循环 |
| 影像/后期 | `EffectComposer` + `UnrealBloomPass` | `switchScale()` 按尺度改 `bloomPass.strength` |
| 相机 | `OrbitControls` + `startCamTransition()` | `state.camTransition` 在 `animate()` 中按 2.1/s 缓动 |

**耦合风险点**：`switchScale()` 中 `scaleGroups[scaleKey].visible` 是白名单遍历，新增尺度必须同时补 `SCALE_META` 与 `scaleGroups` 两处，否则该尺度会「全黑」。

### 1.3 实测缺陷清单（截图与代码双向确认）

| # | 问题 | 证据 | 严重度 |
|---|---|---|---|
| D1 | L0 地球仅占画面 ~6%，无电影感构图 | 实拍 `scale-L0.png` | 高 |
| D2 | 大气为单层 additive 球壳 + `pow(1-dot(N,V),3.4)`，只能得到均匀光晕，无瑞利散射的亮边 | `ATMOS_FRAG` 全文 12 行 | 高 |
| D3 | 地球/月球/火星贴图仅 1024×512，近距离糊成一团 | `book-textures.json` 尺寸探测 | 高 |
| D4 | 月球无真实反照率差异，无月海/高地对比，无撞击坑细节 | 实拍画面 | 中 |
| D5 | 无城市灯光、无云层真实贴图、无海洋高光 | 代码中 `CLOUDS_FRAG` 为纯程序化噪声 | 中 |
| D6 | 星空为均匀点云，无星云/银河带/明暗分层 | `starfield` 单层 Points | 中 |
| D7 | 无太阳光晕/镜头光斑，太阳只是一个发光球 | `sunGlow` = MeshBasicMaterial | 中 |
| D8 | 无「从月球看地球」这类电影机位预设 | 无对应代码 | 高（本视频核心） |
| D9 | 无「连续下潜至地表」的缩放体验 | L0 仅有 `landing-prompt` 跳 L0B | 中 |
| D10 | `startCamTransition` 固定 2.1/s、三次缓出，长距离运镜会「冲刺感」过强 | `animate()` 第 3529 行 | 低 |

---

## 二、参考视频逐帧拆解

视频 33.2 s / 1516×720 / 30 fps，`127.0.0.1:3018/examples/maptiler-vector-basemap.html`，一镜到底：

| 时间 | 画面 | 可复刻要素 |
|---|---|---|
| 0–5 s | 地球全景，蓝色大气亮边，右侧月球，星点稀疏 | 大气散射、地球真实影像、月球独立光照 |
| 5–9 s | 「AI 地球」字幕淡入淡出 | 标题卡动画 |
| 9–13 s | 切「月球轨道」：地球成月牙 + 太阳耀斑 + 星云尘埃 | 耀斑/星云/侧逆光 |
| 13–17 s | 「月球地表」：月面充满下半屏，地球悬于上方，`俯仰角 65.8°` | 低空贴地机位 + 地平线曲率 |
| 18–22 s | 回地球，再「近看火星」，火星暗面+亮边 | 多天体切换 |
| 23–27 s | 火星特写，橙红反照率纹理 | 高分辨率行星贴图 |
| 28–33 s | 「三维地形」：一路下潜到城市级，`缩放 14.29` | 连续下潜 + 图层叠加 |

**HUD 语言（逐字）**：左上 `全球影像 / 月球轨道 / 月球地表 / 三维地形` + `2026-11-18 02:20 UTC` + 动作胶囊 `从月球看地球 · 飞往地标 · 视角 · 图层 · 诊断`；右上 `缩放 1.10  俯仰角 0.1°`；右侧竖排 `水星 金星 地球 火星 木星 土星 天王星 海王星`（彩色圆点 + 高亮态）；左下 `数据来源 NASA Blue Marble · NASA GSFC / Reto Stöckli · © MapTiler · © OpenStreetMap contributors`。

**技术本质**：MapLibre GL globe + 真实底图。本项目离线优先，无法引入瓦片服务，因此采用**等价的离线实现**：真实 NASA 影像贴图 + 自研大气散射 + 程序化地表细节 + 电影机位，视觉目标对齐，技术路径不同。

---

## 三、实施方案

### 阶段 A · 资产升级（离线内联）

新增 `.work/build-imager-textures.py`：
- 下载 8K 源图（`solarsystemscope.com` 8k_moon / 8k_mars / 8k_earth_daymap + `unpkg three-globe` earth-blue-marble 4096 / earth-night 4096 / earth clouds），**降采样后**再编码，控制产物体积：
  - `imager_earth_day` 4096×2048 q82
  - `imager_earth_night` 2048×1024 q80
  - `imager_earth_clouds` 2048×1024 q78
  - `imager_moon` 4096×2048 q82
  - `imager_mars` 4096×2048 q82
- 输出 `.work/imager-textures.json`，由 `assemble.py` 注入为 `IMAGER_TEXTURES`。
- 预算：新增 ≤ 3.5 MB（产物 2.86 MB → ~6.3 MB，仍为单文件离线可用）。

### 阶段 B · 新尺度 L0-I「影像台」

新增 `.work/imager.js`（约 1400 行），注册尺度键 `L0I`：

**B1 场景**
- 地球：半径 1，192×96 球体，自定义着色器
  - 日面：4096 真实影像 + 海洋镜面高光 + 地形法线细节
  - 夜面：城市灯光贴图按晨昏线混合
  - 云层：独立球体 r×1.006，真实云图，按晨昏线受光，投影偏移采样到地表
- 大气：背面球壳 + 解析散射近似（视线-大气积分，瑞利 + 米氏），得到亮边、蓝色雾霭、逆光轮廓
- 月球：r = 0.2727（真实比例），4096 反照率 + 亮度梯度转法线 + 程序化微坑
- 火星：r = 0.532，4096 反照率 + 极冠 + 稀薄尘霾
- 太阳：方向光 + 屏幕空间镜头光斑（6 元素，随视角偏移/强度衰减）
- 星云：3 层程序化 canvas 星云 + 12000 星点（含色温分布与闪烁）

**B2 电影机位预设**（自带缓动曲线，3 种时长）
| 预设 | 机位 | 用途 |
|---|---|---|
| `global` 全球 | 地球占画面 55%，俯仰 0° | 首屏 |
| `fromMoon` 从月球看地球 | 月面地平线上方 2.5°，地球为「蓝弹珠」 | 视频 0–9 s |
| `moonOrbit` 月球轨道 | 月球前景大，地球远景 | 视频 9–13 s |
| `moonSurface` 月球地表 | 贴地 0.004R，俯仰 66° | 视频 13–17 s |
| `mars` 近看火星 | 火星占 60%，暗面亮边 | 视频 18–27 s |
| `landmark` 飞往地标 | 8 段关键帧连续下潜到 1.02R | 视频 28–33 s |

**B3 HUD（对齐视频）**
- 左上标题卡：动态标题 + 实时 UTC + 动作胶囊（`从月球看地球 / 飞往地标 / 视角 / 图层 / 诊断`）
- 右上遥测：`缩放 x.xx`（由相机距离反解）、`俯仰角 xx.x°`（相对天体表面）
- 右侧星球导轨：8 天体彩色圆点 + 名称 + 高亮，点击切换
- 左下数据来源（可折叠）
- 进入 L0I 时自动收起左右面板，底部 Dock 保留

**B4 图层与诊断**
- 图层开关：云层 / 大气 / 城市灯光 / 星云 / 轨道线 / 天体标签
- 诊断面板：drawcalls、triangles、textures、geometries、FPS、相机距离/俯仰、贴图分辨率

### 阶段 C · 全局视觉升级（惠及所有尺度）

- 用散射版 `ATMOS_FRAG` 替换原 12 行光晕（L0 / L1 的地球、金星、海王星等全部受益）
- `CLOUDS_FRAG` 支持真实云图 uniform（有则用，无则回退程序化），保证离线与在线一致
- 太阳光斑组件对 L1 也生效（按 `state.sunGlare` 联动）

### 阶段 D · 集成

- `SCALE_META.L0I` + `scaleGroups.L0I`（两处必须同时补，见 1.2 风险点）
- 底部 Dock 新增 `L0-I 影像台` 按钮（紧随 L0）
- `switchScale()` 增加 L0I 分支：默认 `global` 预设 + `renderEncyclopedia('earth')`
- `ui.js` `SCENE_GUIDE` 增加 L0I 导览文案
- `animate()` 注入 `__imager.frame(rawDt, elapsed)` 钩子（插在 `controls.update()` 之前）
- `__atlas.snapshot()` 增加 `imager` 字段供自动化测试断言
- 移动端：L0I 下 HUD 改为底部抽屉，星球导轨横向滚动

### 阶段 E · 测试

1. **构建完整性**：`python .work/assemble.py` 产物字节数、无 `undefined`、无残留占位符
2. **语法**：`node --check` 对抽取出的模块做语法校验
3. **运行时**：Playwright + 系统 Chrome（swiftshader）逐尺度截图，断言
   - 7 个旧尺度全部可切换且 `snapshot().scale` 正确
   - L0I 六个预设全部可进入，相机距离/俯仰在容差内
   - 星球导轨点击后锁定目标正确
   - 图层开关生效（uniform / visible 变化）
   - 诊断面板数值非零
   - 控制台零 error
4. **交互回归**：撞击实验、彗星、锁定跟随、截图、纯净模式、移动端布局
5. **后端**：`npm test`（50 项）全绿
6. **视觉验收**：人工比对 L0I 截图与视频关键帧

### 阶段 F · 清理

删除（先归档到 `.work/archive/` 再删）：
- `pelican_seaside_bike.html`（与本项目无关的遗留页）
- `星海图鉴_4.0_引力轨道_武器重构_双端适配.html`（被 3.1 取代，12 MB）
- `星海图鉴_天体百科完整项目.zip`（8 MB 旧快照）
- `.work/cosmic_atlas_3_0.pre-polish.html`（中间产物）
- `.work/vidframes/`、`.work/sheets/`、`.work/shots/`、`.work/tex-src/`（本次分析临时文件）
- `.work/backup-cosmic_atlas_3_0.html`

保留：`dist_exe/`、`dist_apk/`（发布产物，重建后覆盖）、`release-qa/`（验收证据）。

### 阶段 G · 提交与部署

1. `git add` + 规范提交信息，推送 `origin/main`
2. 服务器 124.220.54.64（`~/OneDrive/Desktop/test.pem`）：
   - 新版本目录 `/opt/cosmic-atlas/releases/3.1.0-<date>/`
   - 原子切换 `current` 软链，保留 2.1.1 回滚
   - `account-service.mjs` 增加 `COSMIC_APP_DIR` 受控静态路由 → `/cosmic/app/`（Web 版可直接在浏览器体验新效果）
   - 更新下载页与 SHA256 清单
   - `systemctl restart cosmic-atlas` + 公网回下载校验

---

## 四、验收标准

- [ ] 7 个旧尺度行为与改造前一致（截图逐像素差异仅限大气/云层增强区）
- [ ] L0I 六预设可达，切换耗时 < 2.5 s，无跳变
- [ ] 控制台零 error，零 404
- [ ] `npm test` 50/50
- [ ] 产物 ≤ 7 MB，离线 `file://` 可运行
- [ ] 公网 `/cosmic/app/` HTTP 200 且可交互
- [ ] GitHub 推送成功，本地工作区干净
