<div align="center">

<img src="apps/desktop/public/icon.png" alt="Bili Player Logo" width="80" />

# Bili Player

一款基于 **Tauri v2 + React 18 + Rust** 构建的轻量级本地优先 Bilibili PC 桌面音乐播放器。  
基于 Bilibili 音视频生态，提供简洁、优雅、无广告干扰的沉浸式桌面听歌与高保真音频管理体验。

<p>
  <a href="https://github.com/gubei2736">
    <img src="https://github.com/gubei2736.png" width="48" height="48" alt="gubei2736" style="border-radius: 50%;" />
  </a>
  <br />
  <sub><b>Author & Maintainer: <a href="https://github.com/gubei2736">gubei2736</a></b></sub>
</p>

[![Release](https://img.shields.io/badge/Release-v1.1.5-blue?style=flat-square)](https://github.com/gubei2736/Bili-Player/releases)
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
- **双模式搜索切换**：顶部搜索框支持「单曲/视频」与「UP 主」双模式切换，随模式动态切换提示词、实时搜索建议与分类历史记录。
- **UP 主空间主页**：支持 UP 主网格卡片浏览，点击即可直达 UP 主空间，浏览全部投稿视频与音频、合集（Seasons）及系列（Series），支持分 P 选集、单曲点播与整套合集一键播放。
- **多分 P 选集解析**：完整支持多 Part 视频解析，提供分集列表弹窗，支持单独点播或整组加入播放队列。

### 高保真音频播放与声场处理
- **账号与音质档位**：支持二维码扫码登录，自动同步账号个人收藏夹与追更合集；支持 Hi-Res 无损（FLAC）、杜比全景声（Dolby Atmos）、320K AAC 等多档音质按物理码率（`bandwidth`）降序择优。
- **实时物理带宽展示**：播放底栏实时呈现当前音轨的官方标准档位与物理流带宽（例如 `320K · 256Kbps`、`Hi-Res · 1411Kbps`）。
- **官方 CDN 优选与故障回退**：选流器优先锁定 `upos-*.bilivideo.com` 等官方主干/镜像节点，主动避开不稳定第三方 PCDN；本地流媒体代理层与导出模块支持备用官方 CDN 自动回退，保障拉流稳定性。
- **全景空间环绕与均衡器**：内置多段均衡器、全景空间环绕音效（集成 HRTF / DTS / HeSuVi 多声学架构及音箱立体声声场拉宽）与恒功率无损 8D 环绕声场。
- **丰富播放控制**：支持 `0.5x ~ 2.0x` 倍速播放、定时关闭（支持 15/30/45/60 分钟倒计时或播完当前曲目退出）、EBU R128 响度平衡（默认关闭以保留母带原始动态）、断点续播、带分 P 参数一键浏览器直达原网页以及 60FPS 平滑进度条。

### 分层缓存控制与自动 LRU 淘汰
- **音频离线缓存硬上限**：本地流媒体音频缓存（`audio_cache`）严格限制在 **500MB** 以内，边播边存、命中缓存刷新访问热度、超额自动按 LRU 策略淘汰最久未播放文件，并在启动时清理残留临时文件。
- **内核缓存硬限制**：WebView2 内核网络缓存限制为 **300MB**、内核媒体缓存限制为 **150MB**，超额自动 LRU 淘汰，并拦截无关 CRX 组件静默下载。
- **可视化缓存管理**：偏好设置中心实时统计并展示本地缓存占用体积，支持一键彻底清理。

### 歌词系统
- **动态逐字与双语对照**：支持 SPL 逐字音节精准染色渲染与标准 LRC 滚动歌词，完整支持翻译与日韩语罗马音注音。
- **全端高亮自定义**：支持通过经典预设色块或拾色器自由设置歌词高亮颜色，全屏沉浸歌词与桌面悬浮歌词即时同步。
- **独立桌面悬浮歌词**：提供无边框桌面歌词窗口，支持鼠标事件穿透锁定（`Ctrl+Alt+L`）、通透轻阴影渲染、字号调节与全屏避让。
- **沉浸式全屏歌词页**：支持大屏全屏歌词模式，并支持 `F11` 一键切换窗口真全屏（`Esc` 退出恢复）。
- **双源匹配与时间轴微调**：内置 QQ 音乐与网易云音乐双音源智能搜索与候选切换，支持 `±0.1s` / `±0.5s` 步进微调时间轴偏移量。

### 个人媒体库、本地音乐与高规格导出
- **本地自建歌单**：支持创建纯本地歌单，支持自定义标题、简介与封面预览、原生态拖拽排序以及手动搜索替换音源。
- **外部歌单导入与收听足迹**：支持解析网易云音乐与 QQ 音乐歌单链接并结合时长与分区策略自动匹配 B 站音源；收听足迹支持单曲累计总播放次数徽标与近 3 个月日历热力矩阵。
- **授权本地音乐播放**：支持扫描用户授权的本地音乐目录，直接播放 MP3、FLAC、WAV、M4A、OGG、AAC 等格式音频。
- **高规格音频导出与批量下载**：支持单曲及自建歌单/收藏夹/追更合集批量导出；自动匹配当前账号最高可用规格（Hi-Res FLAC 原生流封装、杜比全景声 / 320K AAC `.m4a` 封装），自动内嵌高清封面与 LRC 歌词标签，并在未命中缓存下载时支持备用 CDN 自动重试。

### 视觉主题、迷你播放器与系统集成
- **双窗体互斥切换**：主播放器与迷你播放器严格单实例互斥运行，迷你窗口内置播放队列抽屉与同源 60FPS 进度条。
- **外观与布局定制**：支持自定义全景背景壁纸（调节不透明度与模糊度）、UI 文字拾色器、经典 B 站装扮主题以及侧边栏导航入口定制。
- **Windows 系统集成**：集成常驻系统托盘与原生右键菜单、自定义全局快捷键、以及基于 Windows 注册表的静默开机自启动。

---

## 技术栈与架构

- **桌面运行时**：[Tauri v2](https://v2.tauri.app/)（Rust 后端 + WebView2 容器）
- **前端视图**：React 18 + TypeScript + Vite + TailwindCSS + Framer Motion
- **图标库**：Lucide Icons
- **本地数据库**：SQLite（通过 `@tauri-apps/plugin-sql` 驱动）
- **状态管理**：Zustand
- **原生与流媒体服务**：Rust 本地流媒体转发代理（Axum + Reqwest）、音频导出封装与标签写入（`mp4ameta` / FFmpeg）、本地文件授权扫描、全局快捷键、原生系统托盘与系统默认浏览器直达

---

## 项目结构 (Monorepo)

```text
Bili Player/
├── apps/
│   └── desktop/           # PC 桌面端应用 (Tauri v2 + React 18 + Rust)
├── packages/
│   ├── shared-core/       # 跨端共享核心类型、B 站 API 客户端、WBI 签名、CDN 优选与状态库
│   └── splash/            # SPL 逐字歌词与 LRC 歌词解析转换核心库
├── package.json           # 根目录工作区与校验脚本定义
├── pnpm-workspace.yaml    # pnpm monorepo 配置
└── README.md
```

---

## 隐私与数据安全

Bili Player 遵循本地优先与最小权限原则设计：
- **无第三方数据收集**：未集成任何第三方统计、遥测或崩溃分析平台。
- **本地私密存储**：账号登录凭证（Cookies）、收藏夹数据、播放记录与设置配置均存储于用户本地设备与本地 SQLite 数据库中。
- **本地代理鉴权与域名白名单**：内置本地音频转发服务强制校验随机会话令牌及 CORS Origin，并仅放行合法的 B 站音频 CDN 域名（拦截内网/回环与非标协议请求）；本地音乐读取严格限定在用户显式授权的目录范围内。

---

如果你喜欢这个项目，欢迎 Star 支持，也欢迎提交 Issue 交流与反馈。

## 感谢

本项目的设计与实现离不开开源社区，感谢：
- [BBPlayer](https://github.com/bbplayer-app/BBPlayer)
- [Bilibili](https://www.bilibili.com/)

---

## 开源许可证

本项目基于 [MIT License](LICENSE) 许可开源。
