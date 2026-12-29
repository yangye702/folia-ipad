# iPad 文件导入与重复选择

本地工作分支 `work`，起点与 Draft PR #3 的 `feat/ipad-lyrics-visual-touch-v1` 一致，提交 `197ab3d2a3e3811e19412fac6c139f90b2d836ae`。只用隔离测试数据。用户报告的拔盘后不能播放、插回仍要重导，尚未在真实设备定位。

## 检查点 1 · 基线代码核查

- `src/services/localFilesImport.ts` 在没有目录选择器时接收文件多选结果，按批次建 `folia-file-imports/Files-<UUID>`。写入使用 `src/utils/writeOpfsFile.ts` 的可写流或 Worker 分块写入，原流程在写入完成后不比对源文件大小和读回结果。
- `src/services/localMusicService.ts` 扫描该私有目录。`localLibraryImportCatalog.ts` 与 `repositories/localSongRepository.ts` 将路径、大小、歌曲资料等写入 IndexedDB，去掉文件句柄。目录句柄、快照、封面另存。索引和封面存在不能证明音频仍可读。
- `songAudioSource.ts` 通过 `getAudioFromLocalSong` 优先按私有路径重开音频，再尝试内存句柄和目录恢复。没有证据证明用户当时使用的是外部句柄。原生目录选择器路线通过 `isSameEntry` 识别原目录，新选 Files 每次先建 UUID，无法靠这个检查避免重复副本。
- `buildSnapshotTree` 遇到不可读的目录或文件会跳过。`collectImportDiffPlan` 将缺少的路径当作删除，最终会调用 `dbDeleteLocalSong`。私有副本重扫时需要保护旧索引。
- `localPlaylistFileService.ts` 只把 M3U/M3U8 路径匹配到已有的唯一歌曲，不能凭歌单取得外接盘读取权限。保留当前副本模式，不引入外部引用或迁移。

下一步用合成文件验证写后读回、重扫保护和重复选择，保留外部目录行为。

## 检查点 2 · 写入、回读与重扫保护

- 基线新增 7 个回归用例全部失败。模拟空源、写后短文件、读回异常时旧代码仍返回目录。重扫读失败时日志出现 `1 removed audio files`，缩短的副本被当作变更保存。空文件和截短文件仍能经播放路径生成 URL。另有 2 例确认配额不足和不可读都会提示浏览器不支持。
- 新导入拒绝零字节音频，关闭写入器后比对大小并试读末字节。该检查能发现短写和部分读错误，不能证明整曲可解码。失败沿用本批次临时目录清理逻辑。首页区分配额与不可读提示。
- 重扫对 Files 私有根已有歌曲先校验路径和大小，异常时在修改索引、快照前退出。播放、恢复和音频字节读取共用大小校验，回退句柄也须通过。
- `npm run test:unit -- test/unit/local/localFilesImport.test.ts test/unit/services/localMusicService.test.ts test/unit/library/core/libraryHomeActions.test.ts`：修复后 74/74 通过。
- 隔离 Chromium 在基线导入两首合成 MP3、歌词和封面，清除测试目录句柄并刷新，逆序重选相同文件后，实测 OPFS 出现两个不同的 UUID 目录。下一步在写入前核对完整批次，验证无重复写入，并检查同名不同内容仍独立导入。

## 检查点 3 · 重复选择与回归

- 只对 Files 多选入口生效。选择文件后在已有的曲库写入队列中先按根目录、歌曲数、路径和大小筛选，再检查目录内全部文件名及内容。按 1 MiB 分块比对，选择顺序不影响结果。命中即返回既有曲目，不重写索引、音频、歌词或封面。仍需读源盘，耗时取决于文件大小和设备速度。
- 缺失、无法核对、同名等长但内容有异、配套文件有变、部分重叠时仍按新批次导入。不删除旧副本，不以文件名或大小猜测旧歌曲身份。未改变普通外部目录的导入策略、已有歌单格式或数据库结构。
- 定向 Vitest 16 个文件、204/204 通过，含跨 1 MiB 边界的内容差异、歌词与封面差异、不完整索引、损坏副本、目录重扫、播放恢复、歌单和封面。运行时使用 `--maxWorkers=1 --testTimeout=15000`。
- `npm run test:ui -- --project=e2e test/ui/ipadLocalFiles.spec.ts --workers=1` 通过 2/2。隔离 Chromium 实际使用 OPFS 和 IndexedDB。Worker 写入路径在刷新、移除测试句柄后两首歌曲音频时钟前进、切歌和歌词显示通过。可写流路径逆序重选后只保留原目录，歌曲 ID、时长、封面标识、歌词和歌单引用保持一致。
- `npm run typecheck` 和 `npm run build` 通过，PWA 预缓存 203 项，生成 OPFS Worker，API 编译产物无 Git 差异。保留既有分包提示。隔离本地构建在 1180×820 触控 Chromium 挂载成功，页面、SW、曲库模块和写入 Worker 均返回 HTTP 200，页面异常 0。下一步核对开发分支推送及原 Preview 的实际状态。

## 设备验收边界

1. 在原 Safari 网址或原主屏幕应用内，用两首测试歌曲及配套文件导入一次。等扫描完成，加进测试歌单，记录曲目数。
2. 拔盘后刷新或重开同一入口，手动播放、切歌并检查歌词和封面。失败时先保留曲库，记录浏览器或主屏幕模式和错误提示。原站点的 `/ipad-storage-check.html` 可抽查索引和 OPFS 文件大小，无法证明整首可解码。
3. 插回后逆序选择完整的同一批文件，检查歌曲数量不增加、歌单仍可播放。锁屏续播需另在设备上确认。

云端没有访问真实 iPad、外接盘或用户曲库。未证实拔盘故障原因。若副本确实丢失，仅靠旧索引和歌单无法验证替换音频的身份。不自动覆盖；外部引用或按曲修复需要单独评估授权与文件身份校验。
