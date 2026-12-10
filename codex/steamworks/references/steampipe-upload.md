# SteamPipe 游戏版本构建上传手册

本手册规范在 Antigravity、Claude Code 和 Codex 中通过本机 `steamcmd` 执行 SteamPipe 构建预演（Preview）、安全上传（Upload）及后台回读（`#BuildChecklist`）的标准流程。[SteamPipe 官方文档](https://partner.steamgames.com/doc/sdk/upload)

---

## 1. 获取与定位本机 Steamworks SDK（不入库）

为遵守 Valve 分发协议与保持技能仓库轻量，**禁止**将 `steamcmd.exe`、`.so`/`.dylib` 或 `steamworks_sdk_*.zip` 提交到技能仓库或游戏项目 Git 中。

1. 从 Steamworks 后台或本机已有压缩包（例如 `steamworks_sdk_165.zip`）将其解压到**非 Git 管理的本机目录**（如 `C:\Tools\steamworks_sdk` 或 `~/steamworks_sdk`）。
2. `scripts/steampipe-build.mjs` 按以下 **5 级优先级** 自动定位 `steamcmd`：
   1. 命令行 `--steamcmd <路径>`（可传可执行文件，也可传 `steamworks_sdk` / `sdk` / `ContentBuilder` 目录，脚本会按系统与架构自动识别 `builder/steamcmd.exe`、`builder_linux/steamcmd.sh`、`builder_linuxarm64/steamcmd.sh` 或 `builder_osx/steamcmd.sh`）。
   2. 环境变量：`STEAMCMD_PATH`（指向可执行文件）或 `STEAMWORKS_SDK_DIR`（指向 SDK 目录）。
   3. 本机用户配置 `~/.steamworks-skills/local.json`（仅允许 `steamcmdPath`、`steamworksSdkDir`、`buildAccount` 三个字段）。
   4. 常见默认路径（如 `C:\steamcmd\steamcmd.exe`、`C:\Tools\steamworks_sdk`、`~/steamworks_sdk`、`~/Downloads/steamworks_sdk*`、`/usr/games/steamcmd`）。
   5. 系统 `PATH` 中的 `steamcmd`。

### 本机配置文件示例（`~/.steamworks-skills/local.json`）

```json
{
  "steamworksSdkDir": "C:\\Tools\\steamworks_sdk",
  "buildAccount": "my_studio_build_bot"
}
```

> **安全约束**：`local.json`、`steamworks.json` 与 VDF 中严禁出现 `password`、`secret`、`token`、`steamGuard` 等敏感字段；脚本检测到后将直接拦截退出。

---

## 2. 构建账号与零明文密码策略

1. **建议使用独立 Build Account**：在 Steamworks 机构权限中创建专门的构建上传账号，仅授予「Upload App Builds to Steam」及对应测试分支权限（勿轻易使用拥有完整财务/发布权限的主管理员账号）。[Steamworks 构建账号建议](https://partner.steamgames.com/doc/sdk/upload#build_account)
2. **首次登录与缓存会话**：脚本只解析**账号名**（`--user` > `STEAM_BUILD_USER` > `apps.<alias>.build.account` > `~/.steamworks-skills/local.json`），绝不接收 `--password` 参数。
3. 当本机 `steamcmd` 尚未缓存该账号会话、或 Steam Guard 令牌过期时，脚本会立即退出并输出本地终端交互命令。请用户在自己的交互式终端执行一次登录并完成 Steam Guard 验证：

```powershell
# Windows 示例（首次交互登录，完成后退出即可缓存会话）
"C:\Tools\steamworks_sdk\sdk\tools\ContentBuilder\builder\steamcmd.exe" +login <你的构建账号> +quit
```

---

## 3. 配置模式与 `.gitignore` 建议

支持在 `steamworks.json` 的 `apps.<alias>.build` 中采用**双模式**配置：

### 模式 A：JSON 驱动自动生成 VDF（推荐）

适合绝大多数 Unity、Unreal、Godot 及自研引擎项目。示例（单包或多平台多 Depot）：

```json
{
  "apps": {
    "game": {
      "appid": 1234560,
      "label": "正式版",
      "build": {
        "contentRoot": "Builds/Steam",
        "buildOutput": "Steamworks/apps/game/build/output",
        "branch": "staging",
        "exclusions": ["*.pdb", "*.ilk", "*_BurstDebugInformation_DoNotShip/*", "*_BackUpThisFolder_ButDontShipItWithYourGame/*"],
        "depots": {
          "1234561": {
            "label": "Windows x64",
            "localPath": "Win64/*",
            "depotPath": ".",
            "recursive": true
          },
          "1234562": {
            "label": "macOS Universal",
            "localPath": "macOS/*",
            "depotPath": ".",
            "recursive": true
          }
        }
      }
    }
  },
  "contentDir": "Steamworks"
}
```

### 模式 B：引用已有手写 VDF

若项目已维护含复杂 `InstallScript`、`FileProperties` 或多段 `FileMapping` 的官方 VDF，只需声明 `"vdf"`（或命令行传 `--vdf`）：

```json
"build": {
  "vdf": "Steamworks/apps/game/build/app_build_1234560.vdf"
}
```

> **仓库忽略提示**：请在游戏项目 `.gitignore` 中忽略 `buildOutput` 目录（例如 `Steamworks/apps/*/build/output/`、`.scratch/steamworks/` 与 `.steamworks-build/`），避免把生成的临时 VDF、构建日志和 SteamPipe 分块缓存提交进 Git。
>
> **分块缓存保留建议**：`buildOutput` 目录中生成的 SteamPipe 分块缓存用于加速后续增量上传，日常出包**建议保留**（只放在 `.gitignore` 目录中即可），无需每次上传完清空；只有一次性临时手写验证目录才需在验收后清理。

### 模式 C：多人协作 + 动态构建目录（推荐用于带哈希/时间戳的构建脚本）

当引擎打包脚本每次输出到新目录（如 `Builds/Editions/Demo/<hash>`）或团队成员各自维护本机 Steamworks 账号时，**建议在入库的 `steamworks.json` 中固化 `depots`、`buildOutput`（指向 `.gitignore` 路径）与 `exclusions`，故意省略 `account` 与 `contentRoot`**：

- `account` 自动读取各成员本机的 `~/.steamworks-skills/local.json`（或 `--user`）；
- `contentRoot` 在每次执行 `preview` / `upload` 时通过 `--content-root "<本次产物目录>"` 显式传入，防止误传旧包；
- `doctor` 检测到此模式时会提示「未固定 contentRoot，运行时需传 `--content-root`」。

---

## 4. 标准五步上传工作流

AI 在操作或协助用户上传构建时，必须严格按顺序执行：

1. **确认 App 与项目配置**（`resolve-apps.mjs`）：
   ```powershell
   node "<技能目录>/scripts/resolve-apps.mjs" --project "<项目根目录>" --app game
   ```
   若配置中已声明 `partner`（`id` / `name`），记录预期所属机构供后续网页回读核对。
2. **纯只读环境体检**（`steampipe-build.mjs doctor`）：
   ```powershell
   node "<技能目录>/scripts/steampipe-build.mjs" doctor --project "<项目根目录>" --app game
   # 若采用动态构建目录，可传入本次产物目录顺带执行文件统计与调试残留预检：
   node "<技能目录>/scripts/steampipe-build.mjs" doctor --project "<项目根目录>" --app game --content-root "<产物目录>"
   ```
   核对 `steamcmd` 路径、账号名、Depot ID、`contentRoot` 是否存在且非空，以及是否存在未被 `exclusions` 覆盖的 `*.pdb`、`*.ilk` 或 `*_DoNotShip` / `*_BackUpThisFolder_ButDontShipItWithYourGame` 残留。
3. **安全预演校验**（`steampipe-build.mjs preview`）：
   ```powershell
   # 先生成并检查 VDF，不调用 steamcmd 可加 --no-exec；默认超时 120 秒，可用 --timeout 覆盖（0 表示不限时）
   node "<技能目录>/scripts/steampipe-build.mjs" preview --project "<项目根目录>" --app game --desc "v0.9.1 RC1 (abc1234)"
   ```
   - 建议先核对当前 Git 工作区状态；若构建包含未提交修改，必须在最终交付报告中显式披露。推荐 `--desc` 附带日期与短 Commit SHA（例如 `Demo build 2026-12-10 (60da10bd)`）以便后续在后台溯源。
   - `preview` 强制生成 `"Preview" "1"` 并剥离任何 `"SetLive"` 字段（手写 VDF 也会派生安全副本并将路径绝对化，绝不改动原手写 VDF）。
   - 若提示未登录或 Steam Guard 过期，暂停并请用户在本地终端完成交互登录缓存后再重跑 `preview`。
4. **向用户确认高风险参数（二次确认门禁）**：
   列出 **目标 App ID / 机构 / 构建账号 / Depot ID 清单 / 内容目录 / 构建描述 / 是否 SetLive 及具体分支（严禁 `default`）**，等待用户明确授权「确认上传构建」。
5. **执行真实上传**（`steampipe-build.mjs upload --execute`）：
   ```powershell
   # 仅上传构建（推荐；默认超时 1800 秒，大包可加 --timeout 3600 或 --timeout 0）
   node "<技能目录>/scripts/steampipe-build.mjs" upload --project "<项目根目录>" --app game --desc "v0.9.1 RC1 (abc1234)" --execute

   # 或上传后直接推送到非 default 测试分支（例如 staging / beta）
   node "<技能目录>/scripts/steampipe-build.mjs" upload --project "<项目根目录>" --app game --desc "v0.9.1 RC1 (abc1234)" --set-live staging --execute

   # 若已在配置中设定 build.branch（如 staging），也可用 --use-configured-branch 显式复用：
   node "<技能目录>/scripts/steampipe-build.mjs" upload --project "<项目根目录>" --app game --desc "v0.9.1 RC1 (abc1234)" --use-configured-branch --execute
   ```

> **硬性安全红线**：
> - 未传 `--execute` 时 `upload` 拒绝执行。
> - `--set-live default`（忽略大小写）一律在脚本层拦截；面向玩家的 `default` 分支上线必须在 Steamworks 网页后台手动切换或走独立高危确认流程。
> - `--use-configured-branch` 与 `--set-live` 不可同时使用，且配置中的 `build.branch` 同样严禁设为 `default`。
> - 若手写 VDF 本身已写死非 `default` 的 `"SetLive"`，需额外显式传入 `--allow-vdf-setlive`。

### CLI 与网页后台操作边界

| 能力 | 纯 CLI 是否支持 | 说明 |
| --- | --- | --- |
| 引擎打包 / 产物构建 | 支持 | 调用项目打包脚本并确认输出目录 |
| SteamPipe 体检 / 预演 / 上传 | 支持 | `steampipe-build.mjs doctor / preview / upload --execute` |
| 推送到非 `default` 测试分支 | 支持 | 使用 `--set-live <分支名>` 或 `--use-configured-branch`（注意 Steamworks 后台需先为 `default` 分支绑定过一次生成版本） |
| 安装目录 / 启动选项 | 仅网页后台 | `/apps/config/<appid>`，属一次性配置，发布后日常出包通常无需再改 |
| 上线 `default` / 发布设置 / 审核 / 商店页 | 仅网页后台 | 受 Valve 接口与技能安全边界限制，必须在网页端确认操作 |

---

## 5. 上传后网页后台回读验收

命令行看到 `BuildID <数字>` 并退出码为 `0` 后，按 [原生后台手册](native-steamworks.md) 的浏览器连接规范执行回读：

1. 打开 `https://partner.steamgames.com/apps/builds/<appid>`，核对：
   - 页面是否出现刚刚上传的新 `BuildID` 及对应描述（`Desc`）。
   - 各个 `Depot` 的文件大小/更新状态是否符合预期。
   - 测试分支（如 `staging`）是否确实绑定到该新 `BuildID`，同时确认 `default` 分支未受影响。
2. 打开 `https://partner.steamgames.com/apps/landing/<appid>`，刷新检查「您的构建」/「您的试用版生成版本」（`#BuildChecklist`）所有必需项状态。

### 构建交付汇报格式

| App | AppID | BuildID | Depots | 磁盘 / 下载大小 | Manifest GID | 构建说明（`Desc`） | Git Commit | 目标分支 | 后台 `/apps/builds` 回读 | `#BuildChecklist` 状态 | 结论 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `<alias>` | `<appid>` | `<buildid>` | `<depot ids>` | `<disk / download>` | `<gid>` | `<desc>` | `<sha / 含未提交修改>` | `<未上线 / beta分支>` | `<已核对一致 / 待查看>` | `<已完成 / 缺项说明>` | `上传并回读完成 / 预演通过待确认` |

> **体积显示注记**：本机工具统计的文件体积通常为二进制换算的 **MiB**（1024 进制），而 Steamworks 后台 `/apps/builds` 显示的磁盘大小多为十进制 **MB**（1000 进制），两者存在约 4.86% 的换算差异（例如 `163.04 MiB ≈ 171.0 MB`），属正常现象。

---

## 6. 常见报错排查

| 报错特征 | 原因 | 处理方式 |
| --- | --- | --- |
| `未在本机找到 steamcmd` | 未解压 SDK 或路径不在 5 级定位范围 | 解压 `steamworks_sdk_*.zip` 到非 Git 目录，设置 `STEAMWORKS_SDK_DIR` 或 `~/.steamworks-skills/local.json` |
| `Cached credentials not found` / `Steam Guard` / `FAILED login` | 本机未缓存该 Build Account 会话或令牌过期 | 在用户本地终端执行 `"<steamcmd>" +login <账号> +quit` 完成交互登录与令牌验证 |
| `Access Denied` / `Fail: 15` | 当前构建账号缺少该 App 或 Depot 上传权限 | 到 Steamworks「用户与权限」检查该 Build Account 的 App/Depot 权限 |
| `Failed to find content root` | 手写 VDF 使用了相对 `builder/` 的旧路径且基路径不对 | 检查 `contentRoot` 是否存在且相对项目根目录（或原 VDF 目录）正确 |
| `安全拦截：禁止设置为 default` | 尝试通过脚本自动推送 `default` 分支 | 改为测试分支名（如 `staging` / `playtest`），或上传后由人工在网页后台操作 `default` 上线 |
| `ETIMEDOUT` / `ISteamDirectory/GetCMListForConnect` 超时 | 网络/代理受阻或后台非交互子进程连 CM 超时 | 检查代理与网络，大包传 `--timeout 3600`（或 `0`），或复制输出中的 `manualCommand` 在本机桌面终端直接执行 |
