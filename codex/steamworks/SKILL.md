---
name: steamworks
description: 为指定项目和 App 准备、核对或更新 Steamworks 商店草稿与应用设置，并支持通过 SteamPipe（steamcmd）执行游戏版本构建体检、Preview 预演与安全上传。用于用户给出 App ID、提及上传游戏构建或在项目中配置 Steamworks 后的操作。
---

# Steamworks

在已登录的浏览器中直接操作 Steamworks 官方后台。本地素材与玩法声明以项目的 `AGENTS.md`、`STEAM_RULES.md`、现有交付文件和用户确认的构建为依据。

## 确定项目和 App

从项目根目录读取 `steamworks.json`，也支持 `.agents/steamworks.json`、`.codex/steamworks.json` 和 `.claude/steamworks.json`。发现多份配置时按用户指定文件执行，脚本可用 `--config` 选择。用户要求配置时，在指定项目创建或更新其配置，使用用户提供或从 Steamworks 核实的 App ID。以下数字是占位值。

```json
{
  "partner": { "id": 123456, "name": "Example Studio Ltd." },
  "apps": {
    "game": { "appid": 1234560, "label": "正式版" },
    "demo": { "appid": 1234570, "label": "试玩版", "parent": "game" }
  },
  "contentDir": "Steamworks"
}
```

从技能目录运行以下命令核对目标。`--app` 可重复，接受配置别名或数字 App ID。没有配置时，明确给出的数字 App ID 也可解析。省略 `--app` 只盘点项目配置中的 App。

```text
node scripts/resolve-apps.mjs --project "<项目根目录>" --app game --app demo
```

`label` 用于沟通，`parent` 为可选的关联 App 别名。`contentDir` 可选，相对路径以项目根目录为基准。使用本地资料时，在该目录读取 `STEAM_RULES.md`，然后按 `apps/<别名>/store` 找文案，按 `apps/<别名>/assets` 找图片和视频。只凭 App ID 操作后台时可省略资料目录。

含义不清的「本体」「试玩版」用项目配置或后台关系定位。`parent` 供识别关系，只有项目规则明确共用的本地资料才从关联 App 取用。

## 执行与验收

1. **准备本地资料**时处理用户指定的文件，报告预览和待确认项。**核对**时仅访问后台读取状态。**同步、添加或修改后台**时，按明确的 App、页面、字段、语言和资产保存草稿。送审、发布、构建上传、分支上线和删除各需对应的明确要求。
2. 在已登录的浏览器打开 `partner.steamgames.com` 的任务对应页面，核对 App ID、产品和机构。该浏览器需要登录或验证时，请用户在 Valve 的官方页面完成。
3. 写入前读取当前值并列出实际差异。已一致的值直接记为已核对。任务是补空白时，保留和报告已有的不同值。若任务要求覆盖，范围按用户指定内容收敛到对应字段。保存前核对提交目标属于当前 App。
4. 保存后重新打开该 App 的原编辑页，逐项比较草稿与目标值。响应超时或结果不明时先回读，再决定是否补交剩余项。草稿、发布状态和清单分别按实际看到的结果报告。用户或项目规则需要清单时，在保存前后核对对应 App 的必需项。

后台操作按任务读 [原生 Steamworks 操作参考](references/native-steamworks.md)，其中记录商店文本、语言声明、应用名称、正文图片、内容调查和清单的验收位置。使用 Codex 的电脑操作能力时，按当前环境的电脑操作文档进行。

## 构建上传（SteamPipe）

涉及游戏版本构建预演或上传时，先阅读 [SteamPipe 构建上传手册](references/steampipe-upload.md)，并从技能目录使用 `node scripts/steampipe-build.mjs`：

1. **只读体检**：运行 `doctor --project "<项目根目录>"` 核对本机 `steamcmd` 定位（不入库 SDK 二进制）、账号名与 `contentRoot`。
2. **安全预演**：运行 `preview`（强制 `Preview "1"` 并剥离 `SetLive`，可加 `--no-exec` 仅生成 VDF）。如提示未登录或需 Steam Guard，请用户在本地终端完成交互登录缓存凭据，严禁传密码参数。
3. **确认后上传**：获得用户对 App ID、Depot、内容目录与目标分支的明确授权后，再执行 `upload --execute`（严禁 `--set-live default`）。
4. **后台回读**：提取 `BuildID` 后在浏览器打开 `partner.steamgames.com/apps/builds/<appid>` 与 `#BuildChecklist` 回读核对。
