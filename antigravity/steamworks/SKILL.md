---
name: steamworks
description: >-
  为指定游戏项目和 App 准备、核对或更新 Steamworks（partner.steamgames.com）商店草稿与应用设置，
  包括本地化文案、商店图片、应用名称、支持语言、内容调查、审核清单，以及通过 SteamPipe（steamcmd）
  执行构建环境体检、VDF 预演（Preview）与游戏版本上传。当用户给出 App ID、提及 Steamworks 后台
  或上传游戏构建/SteamPipe（含正式版与 Demo）或项目已配置 steamworks.json 时使用。
---

# Steamworks

在 Antigravity 中操作已登录的 Steamworks 官方后台（`partner.steamgames.com`）。本地资料与玩法声明以项目的 `GEMINI.md`、`AGENTS.md`、资料目录的 `STEAM_RULES.md`、现有交付文件和用户确认的构建为依据。

## 确定项目与 App

新配置建议放在项目根目录的 `steamworks.json` 或 `.agents/steamworks.json`，已有的 `.codex/steamworks.json` 与 `.claude/steamworks.json` 同样支持。配置记录 `apps`（每个别名对应已核实的整数 `appid`，可附 `label`、关联主包的 `parent` 和机构 `partner`）、可选的顶层默认 `partner`（`{ "id": <PartnerID>, "name": "<机构名>" }`）以及可选的 `contentDir`。只在用户要求配置时创建或更新配置文件。

使用随技能附带的解析器 [resolve-apps.mjs](scripts/resolve-apps.mjs) 确认目标。执行前先基于已加载的当前 `SKILL.md` 所在目录定位 `scripts/resolve-apps.mjs` 的绝对路径，并将当前工作区（游戏项目）根目录传给 `--project`（不要依赖第三方客户端专用环境变量）。

```powershell
# Windows PowerShell / 跨平台通用写法（将路径替换为实际的技能目录与项目根目录）
node "<技能目录>/scripts/resolve-apps.mjs" --project "<项目根目录>" --app game --app demo
```

- `--app` 可重复传入配置别名或数字 App ID；省略 `--app` 时只盘点配置；无配置文件时也可直接传数字 App ID。
- 项目中存在多份配置时，先与用户确认本次使用的文件，再传 `--config "<配置文件路径>"`。
- 使用本地资料时，先读输出中的 `rulesFile`（即 `<contentDir>/STEAM_RULES.md`），再按 `storeDir` 和 `assetsDir` 分别定位文案和素材。只有项目规则明确共用的本地资料才从 `parent` 关联 App 取用。

## 连接 Steamworks 后台

采用**混合优先**的浏览器连接策略：

1. **默认使用内置 `browser` subagent**：无需外部插件即可操作已登录的 Steamworks 后台。委派任何浏览器操作（尤其是登录态复用与商店图片上传）前，**必须先阅读** [Antigravity 浏览器与上传手册](references/antigravity-browser.md)。
2. **支持切换外部浏览器 MCP**：若用户已安装并连接 Chrome DevTools 等外部浏览器 MCP，且明确要求使用本机日常浏览器会话，可切换至对应 MCP 工具执行，但仍必须遵守相同的 App ID / 机构核对、差异确认和重载回读纪律。
3. **无可用浏览器时的降级**：按任务范围完成本地文案、图片核查与 `resolve-apps.mjs` 校验，并明确列出仍待后台核对或提交的项目。

> 登录账号、Steam Guard 二次验证与人机验证一律由用户在 Valve 官方页面完成；凭据仅留在浏览器会话中，禁止绕过或试探未授权端口。

## 执行与验收

1. **严格区分操作范围**：准备本地资料只处理用户指定文件；核对任务仅只读访问；同步/修改后台默认仅保存草稿。**发布商店更改、发布 Steamworks 设置、提交审核、发布内容调查/标签、上传或上线构建、删除资产或语言条目**这 6 类高风险操作，必须获得用户的明确独立授权。
2. **查阅原生操作规范**：操作后台控件前按任务阅读 [原生 Steamworks 操作参考](references/native-steamworks.md)。进入目标页面后，先核对页面显示的 App ID、产品名称、当前机构及权限，再读取或修改控件。
3. **先读现值、列差异再保存**：写入前读取后台当前值并列出差异；已一致的值直接记为已核对；补空白时保留并报告已有不同值；保存前再次核对当前 App 与提交范围。
4. **保存后重新打开原编辑页回读**：保存后重新打开同一 App 的原编辑页逐项比对目标值与实际值（BBCode 与富文本以重新加载后的保存结果为准）。响应超时或状态不明时先回读，再决定是否补交尚缺项目。完成后按 [native-steamworks.md](references/native-steamworks.md) 中的标准表格格式汇报差异、回读结果与清单缺失项。

## 构建上传（SteamPipe）

涉及游戏版本构建预演或上传时，**必须先阅读** [SteamPipe 构建上传手册](references/steampipe-upload.md)，并按「先体检、再预演、二次确认后再上传、最后后台回读」流程使用 [steampipe-build.mjs](scripts/steampipe-build.mjs)：

1. **环境体检（只读）**：运行 `doctor` 核对本机 `steamcmd` 定位（仓库不打包 SDK 二进制）、构建账号与 `contentRoot`。
2. **安全预演（默认强制 Preview）**：运行 `preview`（强制 `Preview "1"` 且剥离 `SetLive`；加 `--no-exec` 可仅生成并审查 VDF）。若提示未登录或需要 Steam Guard，引导用户在本地终端执行一次交互登录缓存凭据，**严禁接收或写入任何密码/令牌**。
3. **二次确认后真实上传**：向用户确认 App ID、机构、Depot、内容目录、构建说明与是否推送测试分支后，再执行 `upload --execute`。脚本严格拦截 `--set-live default`，仅允许推送到非 `default` 测试分支。
4. **后台回读验收**：上传获取 `BuildID` 后，通过浏览器打开 `https://partner.steamgames.com/apps/builds/<appid>` 与 `#BuildChecklist` 核对构建、Depot 与分支状态并按标准表格汇报。
