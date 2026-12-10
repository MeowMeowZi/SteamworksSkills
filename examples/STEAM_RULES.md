# Steamworks 项目规则模板（STEAM_RULES.md）

> 将本文件复制到游戏项目的 `<contentDir>/STEAM_RULES.md`（默认即 `Steamworks/STEAM_RULES.md`），并替换为项目的真实信息。AI 在准备本地素材或操作 Steamworks 后台前会优先读取本文件。

## 1. App 范围与命名规则

- **所属机构（Partner）**：`Example Studio Ltd.`（PartnerID `123456`），多组织账号操作后台时先核对右上角当前机构。

| 别名 | App ID | 产品定位 | 本地化应用名称规则 | 是否共用主包商店素材 |
| --- | --- | --- | --- | --- |
| `game` | `1234560` | 正式版 | 使用正式品牌译名 | 否（主目录） |
| `demo` | `1234570` | 试玩版 | `<正式名称> Demo`（按各语言习惯调整） | 仅共用未定制部分，独立填写对应 `demo` 目录 |

## 2. 商店文案语言与地区回退

- 默认回退语言：`english`
- 目标支持语言：`schinese`、`tchinese`、`english`、`japanese`
- 未单独提供 `tchinese` 文案时，明确标注「待补齐」，**不要**未经确认直接用简体文案覆盖繁体栏位。

## 3. 游戏内支持语言（界面 / 字幕 / 完全音频）

| Steam 语言 | 界面 | 字幕 | 完全音频 | 验证依据（构建分支 / 测试记录） |
| --- | --- | --- | --- | --- |
| 简体中文 | 是 | 是 | 否 | 待填写对应构建版本号与实测记录 |
| 繁体中文 | 是 | 是 | 否 | 待填写 |
| 英语 | 是 | 是 | 否 | 待填写 |
| 日语 | 待验收 | 待验收 | 否 | 暂缺实机验收，维持后台现状 |

## 4. 本地目录与文件约定

```text
Steamworks/
├── STEAM_RULES.md
└── apps/
    ├── game/
    │   ├── store/     # 各语言标题、简介、关于此游戏 BBCode 与替代文本
    │   ├── assets/    # 商店宣传图、库资产、正文图片变体（按语言或用途命名）
    │   └── build/     # 可选的手写 VDF 与构建输出（output/ 建议加入 .gitignore）
    └── demo/
        ├── store/
        ├── assets/
        └── build/
```

## 5. 内容调查与 AI 披露默认口径

- Demo 内容调查默认沿用基础游戏已发布回答，**还是**独立提交，请在此明确说明。
- 若涉及生成式人工智能披露（商店页面描述），按已核实的实际使用情况填写；未变更时保留现有调查回答。

## 6. SteamPipe 构建与分支规则

- `game` Depot 清单与产物目录：`1234561`（Windows x64）→ `Builds/Steam/Win64`；默认排除 `*.pdb`、`*.ilk` 及引擎临时调试目录。
- `demo` Depot 清单与产物目录：`1234571`（Demo Windows x64）→ `Builds/Demo`。
- 脚本自动推送上限：`staging` / `playtest` 等测试分支；**严禁**脚本直接推送 `default` 分支，正式上线必须在确认后通过 Steamworks 后台手动切换或独立授权。
- 推荐上传时 `--desc` 附带日期与短 Commit SHA（例如 `Demo build 2026-12-10 (abc1234)`），若包含未提交改动需在交付报告中显式披露。
- 本机需单独解压官方 Steamworks SDK（如 `steamworks_sdk_165.zip`）并在 `~/.steamworks-skills/local.json` 或环境变量指定，**不要**将 `steamcmd.exe` 或密码写入项目仓库。

## 7. 交付与发布前必查清单

- 写入操作默认仅**保存草稿**；需要「发布商店更改 / 发布 Steamworks 设置 / 提交审核 / 上传或上线构建」时必须单次明确指令。
- 每次写入后必须重开目标 App 编辑页逐项回读，并刷新检查「您的商店状态」与「您的构建」（`#BuildChecklist`）必需项；构建上传后需同步核对 `/apps/builds/<appid>` 中的 `BuildID` 与分支绑定。
