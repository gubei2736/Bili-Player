<div align="center">

<img src="apps/desktop/public/icon.png" alt="Bili Player Logo" width="80" />

# Bili Player

一款基于 **Tauri v2 + React 18 + Rust** 构建的轻量级本地优先 Bilibili PC 桌面音乐播放器。  
基于 Bilibili 音视频生态，提供简洁、优雅、无广告干扰的沉浸式桌面听歌、专业空间声场与高保真音频管理体验。

<p>
  <a href="https://github.com/gubei2736">
    <img src="https://github.com/gubei2736.png" width="48" height="48" alt="gubei2736" style="border-radius: 50%;" />
  </a>
  <br />
  <sub><b>Author & Maintainer: <a href="https://github.com/gubei2736">gubei2736</a></b></sub>
</p>

[![Release](https://img.shields.io/badge/Release-v1.1.7-blue?style=flat-square)](https://github.com/gubei2736/Bili-Player/releases)
[![Maintainer](https://img.shields.io/badge/Maintainer-gubei2736-EA4AAA?style=flat-square&logo=github&logoColor=white)](https://github.com/gubei2736)
[![Platform](https://img.shields.io/badge/Platform-Windows-0078D6?style=flat-square&logo=windows&logoColor=white)](https://github.com/gubei2736/Bili-Player)
[![Tauri](https://img.shields.io/badge/Tauri-v2-24C8DB?style=flat-square&logo=tauri&logoColor=white)](https://v2.tauri.app/)
[![License](https://img.shields.io/badge/License-MIT-green?style=flat-square)](LICENSE)

</div>

---

## 应用截图

<details>
<summary>点击展开大图</summary>

<img width="1498" height="1000" alt="1" src="https://github.com/user-attachments/assets/ac126a0f-2890-4037-a38e-d6f30f1e9dd9" />
<img width="1499" height="996" alt="2" src="https://github.com/user-attachments/assets/a1bccf50-3974-4b15-8fb5-083437d634bd" />
<img width="1496" height="999" alt="3" src="https://github.com/user-attachments/assets/766cffd1-e15e-4949-8647-1843cb95448d" />
<img width="1501" height="994" alt="4" src="https://github.com/user-attachments/assets/be857ef7-7996-4381-b233-f3c953540572" />
<img width="1500" height="1000" alt="5" src="https://github.com/user-attachments/assets/7fa499bc-7e22-49af-82f4-8c07d2988bfb" />
<img width="1496" height="1000" alt="6" src="https://github.com/user-attachments/assets/2e9e555b-5ebb-4827-b0ae-831bf5ab4ce2" />

</details>

---

## 功能特性

### 搜索发现与 UP 主空间浏览
- **双模式搜索**：顶部搜索框支持「单曲/视频」与「UP 主」双模式切换，随模式动态切换提示词、实时搜索建议与分类历史记录。
- **UP 主空间主页**：支持 UP 主卡片浏览并直达空间主页，查看全部投稿视频/音频、合集（Seasons）及系列（Series），支持分 P 选集、单曲点播与整套合集一键播放。
- **多分 P 选集解析**：自动解析多 Part 视频章节列表，支持在选集弹窗中点播单集、播放/追加全部分 P，或直接针对任意单 P / 全部分 P 发起导出。

### 高保真音频引擎与专业 DSP 声场
- **账号同步与高规格音质**：支持二维码扫码登录，同步个人收藏夹与追更合集；支持 Hi-Res 无损（FLAC）、杜比全景声（Dolby Atmos）、320K AAC 等多档音质按物理码率（`bandwidth`）降序择优。
- **实时流规格展示**：播放底栏实时呈现当前音轨的标准档位与物理流带宽（例如 `320K · 256Kbps`、`Hi-Res · 1411Kbps`）。
- **双缓冲无缝切歌与后台抗卡顿**：内置双 `<audio>` 乒乓缓冲池配合队列下一曲与相邻分 P 预热，支持可调时长的交叉淡入淡出（Crossfade）；Windows 端豁免 EcoQoS 效率模式降频、禁用 WebView2 遮挡节流并采用 `playback` 大缓冲模式与闲置 DSP 支路物理断连，切换其他应用时播放依然稳定流畅。
- **EQ与DSP 听感引擎**：
  - **6 套氛围场景**：内置原汁原味、女声贴耳毒药、Livehouse 现场、黑胶胆机暖声、澎湃低音炮、深夜小音量等响 6 套等响度场景预设，一键切换不同听感风格；
  - **心理声学染色与真脉冲卷积混响**：支持虚拟重低音倍频激励、2x 过采样宽动态电子管偶次谐波暖声、M/S 中置人声润泽与齿音柔化，以及录音棚 / Livehouse / 音乐厅 / 深夜卧室 4 套差异化立体声脉冲卷积空间（严格 L2 能量归一化与恒功率干湿混合）；
  - **夜间动态等响度与 10 段参数化 EQ**：基于 Fletcher-Munson 曲线随音量自动补偿低频与空气感；10 段均衡器提供 7 种官方预设、自定义曲线保存与全频段微调；
  - **全景空间环绕处理器**：耳机模式支持 **HRTF 双耳定位**、**DTS Headphone:X 影院反射**、**HeSuVi 7.1 虚拟声场**及**恒功率无损 8D 动态环绕**（支持公转速度调节）；音箱模式支持 M/S 立体声拉宽与微交叉延迟；
  - **响度与防削波保护**：支持基于 EBU R128 标准的响度平衡（默认关闭以保留母带动态），全链路常驻高阈值透明防削波保护限制器。
- **高可用选流与容灾回退**：优先锁定 `upos-*.bilivideo.com` 等官方主干/镜像节点，主动避开不稳定第三方边缘 PCDN；代理层支持官方 CDN 302 安全公网边缘调度跟随、最多 3 路主备节点自动故障切换及失效稿件自动标记跳曲。
- **便捷播放控制**：支持 `0.5x ~ 2.0x` 倍速播放、定时关闭（倒计时或播完当前曲目自动退出）、断点续播以及带分 P 参数的一键浏览器直达原网页。

### 分层缓存控制与网络代理配置
- **本地音频缓存 500MB 自动 LRU 淘汰**：内置本地流媒体代理支持边播边存与 `Range` 分片拖动；`audio_cache` 目录硬性限制在 **500MB** 以内，命中缓存自动刷新访问热度，超额按 LRU 策略自动淘汰最旧文件，并在启动时清理残留 `.part` 临时文件。
- **WebView2 内核缓存硬限额**：内核网络缓存限制 **300MB**、媒体缓存限制 **150MB**，禁用后台无关 CRX 组件静默下载；设置页提供实时磁盘占用统计与一键清理。
- **灵活网络代理模式**：支持在设置中自由切换「系统代理 / 自定义代理 / 禁用代理直连」，代理通道异常时自动回退直连。

### 歌词系统
- **动态逐字与双语对照**：基于内置 SPL 歌词核心库，支持逐字音节精准染色与标准 LRC 滚动歌词，完整支持双语翻译与日韩语罗马音注音。
- **独立桌面悬浮歌词**：按需动态创建的无边框置顶窗口，支持 60FPS 本地毫秒级时间轴插值、鼠标事件穿透锁定（`Ctrl+Alt+L`）、通透轻阴影、字号调节与主控切歌。
- **沉浸式全屏歌词页**：支持大屏全屏歌词展示与 `F11` 窗口真全屏（`Esc` 退出），全端同步自定义高亮配色与拾色器。
- **双源匹配与微调**：内置 QQ 音乐与网易云音乐双源歌词智能搜索、候选切换及 `±0.1s` / `±0.5s` 时间轴偏移微调。

### 外部歌单、媒体库与高规格音频导出
- **外部歌单扫码同步与按需绑定**：
  - 支持扫码登录网易云音乐与 QQ 音乐账号，同步「我喜欢」、自建歌单与收藏歌单并支持随时刷新；
  - 点击未绑定曲目自动以 `曲名-歌手` 形式检索 B 站候选音源（支持指定分 P 绑定），选定后持久化记录映射，后续直接点击播放且随时可修改目标音源；
  - 支持在设置中按需开启「一键智能预绑定」（基于文本与时长打分批量匹配），并在歌单详情页提供虚拟滚动列表与封面缩略图懒加载，流畅承载千首级大歌单。
- **本地自建歌单与足迹统计**：支持创建独立歌单、自定义标题/简介/封面、原生拖拽排序与手动搜索替换音源；收听足迹记录每首歌曲累计播放次数并呈现近 3 个月日历热力矩阵。
- **外部歌单链接导入**：支持解析网易云音乐与 QQ 音乐歌单链接，结合文本相似度（LCS）与时长高斯分布打分自动匹配 B 站音源。
- **授权本地音乐播放**：支持扫描用户授权目录，基于 Rust `lofty` 解析音频文件内嵌标签元数据（标题、歌手、专辑、时长），直接播放本地 MP3、FLAC、WAV、M4A、OGG、AAC 等格式音频。
- **单曲 / 分 P 精准选集 / 批量高规格导出**：
  - 支持单曲导出及自建歌单、收藏夹、追更合集、外部歌单已绑定曲目与多分 P 视频的批量下载，支持在设置中自定义默认导出目录与 FFmpeg 路径；
  - 导出多分 P 视频时内置分 P 选择器（支持关键词与页码搜索），可精准导出任意 1P 或一键切换至多选批量下载；
  - 自动按账号最高权限流式分块下载封装（Hi-Res FLAC 原生封装 / 杜比全景声与 320K AAC `.m4a` 封装），自动内嵌高清封面、匹配对应分 P 的 LRC 歌词与专辑元数据，并支持备用 CDN 自动重试。

### 多窗口协同与系统集成
- **按需轻量多窗口**：桌面歌词与迷你播放器采用异步按需实例化与前端独立拆包加载，主窗口与迷你播放器严格单实例互斥运行。
- **外观与布局定制**：支持自定义全景壁纸（不透明度与模糊度调节）、UI 文字拾色器、经典 B 站装扮主题以及侧边栏导航项定制。
- **Windows 原生集成与更新提醒**：集成常驻系统托盘与原生圆角右键菜单、可自定义全局快捷键、窗口关闭行为配置（隐藏至托盘或退出）、Windows 注册表静默开机自启动，以及 GitHub Release 新版本自动检测。

---

## 技术栈与系统架构

| 层级 | 核心技术与组件 |
| :--- | :--- |
| **桌面框架** | [Tauri v2](https://v2.tauri.app/)（Rust 后端 + WebView2 容器） |
| **前端视图** | React 18、TypeScript、Vite、TailwindCSS、Framer Motion、Lucide Icons |
| **状态与存储** | Zustand、SQLite（`@tauri-apps/plugin-sql`）、`@tauri-apps/plugin-store` |
| **音频与 DSP** | Web Audio API（双缓冲引擎、6 套氛围场景、虚拟低音/胆机谐波/脉冲卷积混响、10 段 EQ、HRTF/DTS/HeSuVi/8D 声场） |
| **Rust 原生服务** | Axum + Tokio 本地流代理、Reqwest（rustls）、DPAPI 凭据加密、`lofty` 元数据解析、`mp4ameta` / FFmpeg 流式导出、全局快捷键、系统托盘、`rfd` 文件对话框 |
| **工程化与质量** | pnpm Monorepo、`tsc` 类型检查、`oxlint` / `oxfmt`、Jest / Node Test / `cargo test`、GitHub Actions CI |

### 核心音频流与代理链路

```text
Bilibili API (WBI 签名 / CDN 优选)
        │  首选官方主干 URL + 多路备用 URL
        ▼
桌面端播放引擎 (<audio> 双缓冲 + Web Audio DSP 管线)
        │  携带会话随机 Token 请求 127.0.0.1:<随机端口>/proxy
        ▼
Rust 本地流媒体代理 (stream_proxy.rs)
  ├── 会话 Token 恒定时间鉴权 & 受限 Origin CORS
  ├── 入口官方 CDN 域名白名单 + 302 公网防 SSRF 校验
  ├── 注入防盗链 Referer / 修正 fMP4 MIME / Range 分片转发
  └── 边播边存 audio_cache (500MB 硬上限 + LRU 自动淘汰)
```

---

## 项目结构 (Monorepo)

```text
Bili Player/
├── apps/
│   └── desktop/
│       ├── src/                  # React 前端应用（视图、弹窗、DSP 音频引擎、歌词/迷你/托盘独立窗口）
│       └── src-tauri/
│           ├── capabilities/     # Tauri v2 最小权限分层配置 (default / auxiliary)
│           └── src/              # Rust 后端（流媒体代理、原生 HTTP、流式导出、本地扫描、快捷键与窗口管理）
├── packages/
│   ├── shared-core/              # 跨端共享类型、B 站/网易云/QQ 协议客户端、WBI 签名、CDN 优选与状态库
│   └── splash/                   # SPL 逐字歌词与 LRC 歌词解析转换核心库
├── .github/workflows/ci.yml      # GitHub Actions 自动化校验流水线
├── package.json                  # 根工作区与统一脚本定义
├── pnpm-workspace.yaml           # pnpm Monorepo 工作区配置
└── README.md
```

---

## 本地开发与构建

### 环境要求
- **Node.js**：v20+（推荐 v22）与 **pnpm**（`packageManager` 指定 `pnpm@11.25.0`）
- **Rust**：Stable 工具链与 Windows MSVC / Windows SDK 编译环境
- **可选**：本地安装 `FFmpeg` 用于 Hi-Res FLAC 原生无损导出封装

### 常用命令

```bash
# 安装工作区依赖
pnpm install

# 启动桌面端开发模式
pnpm --filter desktop tauri dev

# 代码检查与单元测试
pnpm typecheck
pnpm lint
pnpm test
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml

# 构建 Windows Release 安装包 (NSIS / MSI)
pnpm --filter desktop tauri build
```

---

## 隐私与数据安全

Bili Player 遵循本地优先与最小权限原则设计：
- **无第三方数据收集**：未集成任何第三方统计、遥测或崩溃上报平台。
- **本地私密加密存储**：B 站、网易云音乐与 QQ 音乐账号登录凭证（Cookies）在 Windows 端通过原生 DPAPI 加密存储，歌单收藏、收听足迹与偏好配置均保存在本地 SQLite 数据库中；跨域重定向自动剥离敏感认证头。
- **多层边界隔离与防 SSRF**：
  - Tauri Capabilities 按主窗口与辅助窗口实施最小权限隔离，严格配置 CSP 策略；
  - 本地音频代理服务强制校验随机会话令牌及 CORS Origin，入口严格限定 B 站官方 CDN 域名，302 边缘重定向拦截一切回环、私网、CGNAT、链路本地及内网域名；
  - 本地音乐播放与音频缓存导出均受显式授权目录与路径规范化边界校验。

---

如果你喜欢这个项目，欢迎 Star 支持，也欢迎提交 Issue 交流与反馈。

## 感谢

本项目的设计与实现离不开开源社区，感谢：
- [BBPlayer](https://github.com/bbplayer-app/BBPlayer)
- [Bilibili](https://www.bilibili.com/)

---

## 开源许可证

本项目基于 [MIT License](LICENSE) 许可开源。
