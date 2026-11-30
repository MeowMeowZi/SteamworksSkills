# Steamworks Skills

在 Codex 和 Claude Code 中操作已登录的 Steamworks 官方后台。技能按游戏项目绑定 App ID，支持商店文案和图片、本地化应用名称、支持语言、内容调查和清单核对。保存后重新打开目标 App 逐项回读。

## 安装

下载或克隆仓库后，将所用版本的整个 `steamworks` 文件夹复制到对应的技能目录。使用个人目录后，可在不同项目调用同一技能。

| 客户端 | 仓库目录 | 个人安装目录 | 项目内安装目录 | 调用 |
| --- | --- | --- | --- | --- |
| Codex | [codex/steamworks](codex/steamworks) | `~/.agents/skills/steamworks` | `.agents/skills/steamworks` | `$steamworks` |
| Claude Code | [claude/steamworks](claude/steamworks) | `~/.claude/skills/steamworks` | `.claude/skills/steamworks` | `/steamworks` |

已有同名技能时，更新原安装目录中的文件。两版都需要可访问 Steamworks 的已登录浏览器，登录及验证由用户在 Valve 官方页面完成。Claude Code 可用 `claude --chrome` 连接 Claude in Chrome 扩展，前提条件见官方文档。[Codex 技能目录](https://learn.chatgpt.com/docs/build-skills#where-codex-loads-local-skills) · [Claude Code 技能](https://code.claude.com/docs/en/skills#choose-where-skills-load) · [Claude Code 浏览器集成](https://code.claude.com/docs/en/chrome)

## 绑定游戏项目

在游戏项目根目录创建 `steamworks.json`，把示例数字换成实际 App ID。Codex 和 Claude Code 可以读同一份配置。

```json
{
  "apps": {
    "game": { "appid": 1234560, "label": "正式版" },
    "demo": { "appid": 1234570, "label": "试玩版", "parent": "game" }
  },
  "contentDir": "Steamworks"
}
```

`contentDir` 可以省略。使用本地素材时，相对路径从游戏项目根目录计算。该目录下的 `apps/<别名>/store` 用于商店文案，`apps/<别名>/assets` 用于图片和视频。已有 `.codex/steamworks.json` 或 `.claude/steamworks.json` 也可使用。项目中有多份配置时，指定本次使用的文件。

仅核对或修改一个明确的 App ID 时，可直接在请求中给出数字。用于核对项目绑定的可选脚本需要 Node.js，并支持 `--config` 选择配置、重复使用 `--app` 选择 App。

## 示例

```text
$steamworks 核对本项目 Demo 的构建清单，只读
/steamworks 把本项目 Demo 的日语简介保存到商店草稿，保存后回读
```

同步默认保存草稿。发布、送审、删除或上线构建需要对应的明确请求。实际操作按 App、页面、字段、语言和素材核对范围，并逐项确认保存结果。

两个安装目录中的 App 解析器和 [原生后台参考](codex/steamworks/references/native-steamworks.md) 用于同一工作流程。修改这些共享文件时，在两版中同步更新。
