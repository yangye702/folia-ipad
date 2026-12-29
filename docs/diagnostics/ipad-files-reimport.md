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
