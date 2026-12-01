# 万象寰宇 3.1.0 · 深空影像台 发布验收

发布内容：在 L0 地月系与 L0-B 地表生态之间新增第 8 个尺度 **L0-I 深空影像台**，复刻参考影像中的「真实影像行星观测台」。旧有 7 个尺度的渲染、物理与交互代码路径未改动。

## 一、代码审查结论（改造前）

- 产物由 `.work/assemble.py` 把 15 个分片源码（`earth-hd.js` / `motion.js` / `lab.js` / `sandbox2.js` / `encyclopedia.js` / `ui.js` …）注入 `cosmic_atlas_3_0.original.html`，产出单文件离线 HTML。
- 尺度切换依赖 `SCALE_META` 与 `scaleGroups` **两处**必须同时登记；`switchScale()` 末尾的 `frameOverview()` 会再次写入 `state.camTransition`，新尺度若在此之后自行设定机位会被覆盖。
- 左侧快捷栏 `#toggle-left-btn` / `#btn-cosmic-book` / `#btn-sandbox-game` 的移动端样式使用 `body[data-layout="mobile"] #id { display:inline-flex !important }`，**ID 选择器优先级高于类选择器**，仅用类选择器隐藏会失效。
- `updateSceneGuide()` 直接下标 `SCENE_GUIDE[scale][0..2]`，新增尺度不登记会抛 `TypeError` 并中断 `switchScale()`。

## 二、本次实现

| 项目 | 说明 |
| --- | --- |
| 贴图资产 | `.work/build-imager-textures.py` 将 8K 源图降采样并编码为 WebP：地球日面 4096×2048、夜面 2048×1024、云层 2048×1024、月球 3072×1536、火星 3072×1536，合计 2.18 MB（base64 后 2.91 MB）。 |
| 大气 | 背面壳 + 12 步视线积分解析单次散射（`IMG_ATMO_FRAG`），另加贴合地表的薄雾壳；得到亮边、蓝色霭光与逆光轮廓。 |
| 地表 | `IMG_SURFACE_FRAG` 共用：日面影像 + 海洋镜面 + 夜面灯光 + 云影 + 亮度梯度法线 + 近距离程序化地形/环形山；`uTexFade` / `uCraterAmt` 按天体分离（地球 0/0、月球 0.86/1.0、火星 0.45/0.30）。 |
| 程序化行星 | `IMG_PROC_FRAG` 统一驱动水星（环形山）、金星（硫酸云）、木星/土星（条带 + 风暴 + 极冠）、天王星/海王星；土星附卡西尼缝环。 |
| 机位 | 六套预设：全球影像 / 从月球看地球 / 月球轨道 / 月球地表 / 近看火星 / 飞往地标。月球机位以**当地竖直为相机 up** 并按「地平线落点」反解视轴俯角，自动选择日照侧，避免月夜面与画面翻转。 |
| 运镜 | 墙钟驱动的球面插值 + 中段抬升弧线 + FOV 联动，低帧率下不会变成慢动作。 |
| HUD | 左上任务卡（动态标题 + 实时 UTC + 动作胶囊）、右上 `缩放 / 俯仰角` 遥测、右侧八行星导轨、左下数据来源、图层开关、渲染诊断面板、电影字幕。 |
| 集成 | `SCALE_META.L0I` + `scaleGroups.L0I` + Dock 按钮 + `SCENE_GUIDE.L0I` + `frameOverview` 特判 + `__atlas.snapshot().imager` 测试钩子。 |

## 三、测试证据

| 项 | 结果 |
| --- | --- |
| 构建 | `python .work/assemble.py` → 5,985,291 字符（磁盘 6,001,213 字节，含 CRLF） |
| 前端回归 `.work/regress.mjs` | **40 项 / 40 通过 / 0 失败**，控制台 0 error |
| 覆盖范围 | 8 个尺度切换、L0I 就绪与贴图加载、8 大行星齐备、6 套机位与标题、图层三开关、导轨切木星、诊断面板、退出后 `camera.near / up / controls 距离范围` 复原、移动端 414×896 无横向溢出 |
| 后端 `npm test` | **50 / 50 通过** |
| 离线 `file://` | L0I 正常进入，贴图加载成功（`/models/*.glb` 404 为既有离线预期行为） |
| 截图 | `release-qa/3.1.0-imager/` 内 8 个尺度 + 6 机位 + 图层/诊断/移动端 |

## 四、清理

已归档至 `.work/archive/legacy-20261201.zip` 后删除：

- `pelican_seaside_bike.html`（与本项目无关的遗留页，1.0 MB）
- `星海图鉴_4.0_引力轨道_武器重构_双端适配.html`（被 3.1.0 取代，11.6 MB）
- `星海图鉴_天体百科完整项目.zip`（旧快照，7.8 MB）
- `.work/cosmic_atlas_3_0.pre-polish.html`（中间产物，2.0 MB）
- 分析临时目录：`.work/vidframes` / `.work/sheets` / `.work/shots` / `.work/tex-src`

## 五、已知边界

- 影像台为**离线影像复刻**，不接入在线瓦片服务；「飞往地标」是下潜到真实影像地表，不是街道级矢量底图。
- 月球/火星贴图为 3072 级，贴地机位的细节由程序化地形补足，非实测测高数据。
- `缩放` 读数由相机与最近天体的距离反解，与 MapLibre 的缩放级别仅量纲相近，不表示真实瓦片级别。
## 五、部署（124.220.54.64）

- 新版本目录 `/opt/cosmic-atlas/releases/3.1.0-20261201`，`current` 软链已原子切换到该目录，`2.1.1-20261129` 保留作回滚。
- `cosmic-atlas.service` 新增 `Environment=COSMIC_APP_DIR=/opt/cosmic-atlas/current/app`（原 unit 已备份到 `/root/cosmic-atlas.service.bak-*`）。
- `server/account-service.mjs` 新增 `/cosmic/app`、`/cosmic/app/`、`/cosmic/app/encyclopedia-catalog.js`、`/cosmic/app/models/:name` 四条受控静态路由；未设置 `COSMIC_APP_DIR` 时行为与之前完全一致。
- `glb-loader.js` 的模型路径由绝对 `/models/` 改为跟随文档目录，避免子路径部署下 17 个 `.glb` 请求 502。
- 公网校验（均 HTTP 200）：`/cosmic/` 1979B、`/cosmic/app/` 6,001,667B、`/cosmic/app/encyclopedia-catalog.js`、`/cosmic/app/models/occ_ring.glb` 84,944B、`/cosmic-api/v1/health`。
- 公网端到端（Playwright + 系统 Chrome）：L0-I 就绪、地球贴图加载、`全球影像 缩放 1.10 / 俯仰角 0.0°`、`从月球看地球 缩放 14.26 / 俯仰角 71.5°`、`飞往地标 缩放 13.80 / 俯仰角 68.4°`，**控制台 0 error、0 个 4xx/5xx 请求**。

## 六、已知边界

- 本次未重新构建 Windows EXE 与 Android APK（APK 需要原有签名口令 `COSMIC_ANDROID_KEYSTORE_PASSWORD`，未提供）；服务器上保留 2.1.1 安装包，新增的 Web 版可直接体验 3.1.0 的全部效果。
