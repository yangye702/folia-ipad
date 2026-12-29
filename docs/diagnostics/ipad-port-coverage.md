# Folia iPad 移植清单

## 来源与边界

- 开发分支 `feat/ipad-lyrics-visual-touch-v1`，Draft PR #3。起点 `4dc2ccf3d06de7a8f3c420782996d11cb66fa542`。本地分支 `work`。
- 由本仓库 README 的发布与许可链接、package.json 和 Git 历史确认原项目 [chthollyphile/folia-major](https://github.com/chthollyphile/folia-major)。与原 main、前次审查 `ced47852` 的共同祖先均为 `875aaf0d51381b84021e406b85215b287248b057`，本分支基于 0.7.20 时代源码。
- 采用可复查的稳定版 [v0.8.6](https://github.com/chthollyphile/folia-major/tree/770fe5c925249bd1ae43b91cf067cfd819c777ed)，本次盘点时上游 main 为 `dee99ca420944f16d0f54c6a318ccfe04f7654ce`。三方 LICENSE 的 Git 对象均为 `be3f7b28e564e7dd05eaf59d64adba1a4065ac0e`，GNU AGPL v3。保留原作者、许可和第三方声明，使用公开源码和获许可资源，不引入音乐。
- 上游相对共同祖先有 4,057 个路径差异（关闭重命名识别），含桌面打包、音源重构、数据库升级、歌单迁移。逐项接入，避免改动原站点数据、替换线上服务或降级现有 iPad 交互。

## 逐项验收入口

沿用[资料库](phase1-web-library.md)、[视觉与设置](phase1-web-visual.md)、[导航与集成](phase1-web-navigation.md)的原版逐项清单，以下记录复核范围、新版差异与验收门槛。先前已修正的[设置导航](web-navigation-regression.md)和[整批文件复用](ipad-files-reimport.md)从既有检查点接续。

| 范围 | 现状与验收门槛 |
|---|---|
| Files、USB、OPFS、IndexedDB | 既有整批匹配。补部分重选、混选、缺失副本恢复、重开后播放，确保不误认同名文件 |
| 目录重扫、艺术家、专辑、实体与封面 | 保留目录与手工整理；断盘重扫必须保留索引及歌单 |
| 本地歌单、收藏与队列 | 保留 M3U/M3U8 和现有 ID。新版另有 Folia JSON 导入导出、跨来源歌单，核对兼容范围 |
| 播放器、进度、切歌、循环、均衡、过渡 | 保留既有 Web 音频图和触屏入口；回归队列、播放恢复和媒体控制 |
| 字幕、歌词、翻译与偏移 | 保留内嵌及配套歌词、手工编辑和时序；检查 Files 对原版 FIA 的处理 |
| 视觉与设置 | 14 种歌词视觉、6 种背景、11 类设置。新版增加 Hanabi、Machi、Metaphor、Miro、Nebbia、Tune，需接入渲染、设置、命令、保存与恢复 |
| 首页、搜索、快捷命令、触控 | 保留 Grid、Bravais、导航、设备触摸目标；核对新版速记簿、历史、队列管理 |
| PWA、离线、锁屏与后台 | 生产构建隔离检查，真实 USB、系统音量、后台时长、锁屏与安全区需设备 |
| 在线搜索、音源、账户、匹配 | 保留当前服务入口和既有暂停的 P0。新版音源架构不同；账号、服务、网络和凭证条件单列，不用模拟结果承诺真实音源 |
| Navidrome、Sync、Now Playing、舞台、OBS、AI | 原 Web 配置和视图保留，实际服务需授权后端。不上新服务或付费资源 |
| 系统窗口、桌面模组、原生转码、Discord、硬件、模型 | 上游依赖 Electron/本地服务，不在 Safari 注入本机桥或下载模型 |

## 可恢复检查点

1. Files 按歌曲比对和修复。见[使用及边界](../ipad-local-music.md)。只读诊断页在同源下区分私有目录、外部目录、文件大小与指纹状态，避免将元数据可查当成可播放。
2. `npm run test:unit -- test/unit/local/ test/unit/services/localMusicService.test.ts test/unit/services/localPlaylist --maxWorkers=2` 通过 5 文件 75 项，包括空盘和子目录不可读保护。Chromium `test/ui/ipadLocalFiles.spec.ts` 两项通过，刷新后两首可播放，隔离环境删除单份测试副本后 URL 获取失败，重选后文件字节长度、原 ID 和歌单引用恢复。未观察用户设备，无法认定拔盘故障根因。下一项为视觉和本地歌单兼容。

3. 从 v0.8.6 移植上述六种视觉、画质控制和配置，保留原 14 种及 6 背景。复用上游程序、MIT 雨滴图和 OFL Fusion Pixel 子集（见 `public/licenses/tune`），帮助页加开发分支源码入口。手写使用本机字体骨架估算，未启用额外笔顺数据下载。实时节拍用现有 Web Audio 频段估算，默认关闭，不含模型分轨。Folia v1 JSON 在三套资料库共用预览与导出，本地引用规则见使用说明，M3U 保留。
4. 视觉/配置/命令第一轮 164 文件，1,820 项通过，1 项跳过，20 项失败。修正估算歌词与显式时标的区别、配置和顺序预期，独立复验原失败文件加歌单及歌词单测，3 文件 57 项、8 文件 113 项均通过。首次集成构建生成 251 项预缓存。首次类型检查另发现 TTML 的可选 words，已改为可选链，等待全项目复检。20:19 UTC 隔离 Chromium 820×1180 实测六种模式画布挂载，五张静态截图已检查；町景截图待复测。下一项为歌单浏览器交互和速记簿。
