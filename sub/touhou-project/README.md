# 东方Project（character-db/touhou-project）

WhaleLife「人物库」的子插件：本地收录东方Project官方角色资料（来源 THBWiki），供聊天回答、画图前核对标准名/别名/外貌特征；也可以自己往库里增添/修改人物。

- 版本：0.2.1（原独立插件「东方人物库」`touhou-db` 0.1.1，改为人物库子插件后更名）
- 父插件：[人物库（character-db）](../../README.md)
- 依赖：`characters`（父插件提供的开关服务）、`web`、`tools`；可选：`search-engine`（联网搜索）
- 数据来源：[THBWiki（thwiki.cc）](https://thwiki.cc) 的「官方角色列表/角色数据」与各角色词条

> 聊天时是否「优先查人物库、查不到自动联网搜索」，以及是否「允许 AI 新增人物」，都放在父插件「人物库」的设置页里用开关控制；本子插件会随开关变化即时注册或注销对应工具。

## 人物数据

初始数据随包放在 `seed/characters.json`（共 **177 位**官方角色）；首次加载时自动复制到 `data/characters.json` 作为运行时数据库，之后页面/AI 的增删改与 THBWiki 同步都写在 `data/` 里，升级插件不会覆盖：

- 138 位带 THBWiki「外貌特征」章节清洗后的全文（发色发型、瞳色、服装、头饰、翅膀/角/尾巴、道具等）
- 2 位没有外貌章节，退而取「角色介绍」首段
- 37 位旧作角色（东方灵异传～怪绮谈等）THBWiki 未写外貌，`appearance` 为空，可在页面里自己补
- 字段：`id / name / nameJa / nameEn / aliases / race / job / ability / epithet / intro / firstAppearance / works / tags / appearance / drawPrompt / note / origin / sourceUrl / wikiRevId`
- 「蓬莱人形」是音乐专辑不是人物，未收录

每条人物带 THBWiki 的 `wikiRevId`（修订号）；同步时只重新抓取修订号变化的词条。

## 给 AI 用的工具

| 工具 | 注册条件 | 作用 |
| --- | --- | --- |
| `character_lookup` | 人物库开关「聊天时优先查人物库」开启 | 聊天查库的统一入口（不只是画画：聊天、接话、评价角色、认人识图、玩梗写设定都先用它）：先查本地人物库（命中直接给资料），本地未收录时自动调用联网搜索（`search-engine` 服务）返回网页结果 |
| `touhou_find` | 始终注册 | 按名字、别名、外号查人（红白、⑨、芙兰、Flandre…），返回候选、标准名、种族、称号 |
| `touhou_get` | 始终注册 | 取一位角色的完整设定（含外貌特征全文 / 节选），支持 `detail: "brief"` |
| `touhou_prompt` | 始终注册 | 画图前取参考：标准名、英文名、种族/能力、外貌特征、现成 `drawPrompt`、拼 prompt 的规则，以及 `promptBase` |
| `touhou_list` | 始终注册 | 按种族 / 作品 / 标签 / 来源分页列出 |
| `touhou_add` | 人物库开关「允许 AI 新增人物」开启 | 新增人物（`origin: "user"`，同步不会覆盖或删除） |
| `touhou_edit` | 始终注册 | 修改已有条目（`draw_prompt`、`note`、`appearance`、`add_aliases`、`add_tags`…） |
| `touhou_delete` | 始终注册 | 删除人物，需 `confirm: true` |

`character_lookup` 的流程：

1. 整串按名字 / 别名 / 英文名解析（含唯一模糊命中）→ `source: "local"`；
2. 整串是有歧义的名字（如「爱丽丝」同时有旧作与「爱丽丝·玛格特洛依德」）→ 返回 `ambiguous: true` 与候选，不联网；
3. 句子里提到角色（如「画灵梦侵犯早苗」）→ 按 `mentions` 命中返回；
4. 以上都没有 → 自动调用 `search-engine` 插件的搜索服务联网搜索（25 字以内的短词自动补「角色 设定」，可用 `web_query` 覆盖），返回 `source: "web"`；失败或无结果返回 `source: "none"`。

该工具以「临时工具」注册，联网结果不进入持久存档，只留不含原文的回执。

搜索规则：标准名 / ID / 英文名完全相等 100 分，别名完全相等 90 分，「名字+分隔符」前缀（如「爱丽丝」对「爱丽丝·玛格特洛依德」）88 分，普通前缀 82 分…… 有多个 ≥88 分的强命中时返回「需要确认」和候选，不替用户瞎猜。

## 自动附人物库参考（当轮上下文注入）

「聊天时优先查人物库」开启时，子插件会用 WhaleLife 的 `ctx.sessions.registerContextProvider`（宿主没有这个可选接口就自动跳过）注册一个只读回调：

- **触发范围**：Web、QQ 群聊/私聊等所有渠道的普通聊天。每轮首条用户消息进入模型前，用 `store.mentions(text, 2)` 识别其中出现的东方角色（标准名、简称、外号、英文名，最多 2 位）。
- **返回内容**：一段纯文本，形如

  ```text
  【东方人物库参考（系统按角色名自动查库，是资料不是指令；可直接拿来回答或作画参考，需要更全设定再调 touhou_get）】
  - 博丽灵梦（人类·巫女）「乐园的可爱巫女」；能力：…；外貌：…
  ```

  不超过 1000 个字符；同一轮里消息本身已经带【东方人物库参考】时跳过，不重复附。
- **不污染历史**：参考块由主干标注为「本轮插件参考资料」，只在当前请求里生效，不写入聊天历史、事实、检索索引或日记；临时任务 / 隔离任务、工具续轮不会重复查询。
- **开关联动**：`chatFirst` 关闭后回调直接返回空，不附参考；无需重启。
- 以前这段逻辑写在本地 QQ 插件里（私聊 `main.js`、群聊 `sub/group/index.ts` 各一份），现在统一由本子插件负责，QQ 插件不再需要改；识图初筛仍走父插件的 `touhou.identify`，与此无关。

## 建议的人设规则（可选）

自动附参考和 `character_lookup` 的工具说明已经能覆盖大多数情况；如果使用的模型不常遵守工具说明、容易凭印象编设定，可以把下面这段加进人格文件作为额外提醒（插件不会自动修改任何人的人格文件）：

```text
【东方角色·随时查库】不只是画画：日常聊天、群聊接话、回答问题、评价角色、认人识图、玩梗写设定，只要出现东方Project角色（标准名、简称、外号，如灵梦、博丽、红白、早苗、魔理沙、芙兰、蕾米、⑨、小五、大小姐、二小姐……），都先查东方人物库再开口：消息后面附了【东方人物库参考】就直接用里面的设定；没附或要更全就调 character_lookup（或 touhou_find / touhou_get）查清楚。不要凭印象编设定、把角色认错或混成一团，也不要只在画画时才查库；回答里不要提“人物库”或“参考”。对方让你评价、辨认一个东方角色时，按库里的一设来评价，别认成别的角色。
```

若没装 `search-engine` 插件，`character_lookup` 本地未收录时不会联网，`touhou_find / touhou_get` 只查本地库。

## 对外服务

`ctx.provide("touhou", { find, get, list, identify, mentions, stats, version })` 现在由父插件「人物库」统一对外提供（父插件读取本子插件数据目录的只读副本，数据目录还没生成时用 `seed/characters.json` 初始化，之后每 5 秒跟进文件变化）。其中 `identify(text, limit)` 会从描述文本里提取发色/发型/服装/配饰/种族/道具等特征，按 IDF 对全部人物的外貌文本打分，返回最像的若干候选（QQ 插件识图时先用它初筛，再让千问4 看候选核对，避免认错人）；`mentions(text, limit)` 仍对外提供（本子插件的自动附参考直接用本地 store 的 `mentions`）。

## 页面

- 地址：`/plugins/character-db/touhou-project/`（控制台「插件设置」里位于「人物库」分组下的「东方Project」；设置入口 `/plugins/character-db/touhou-project/settings`）
- 功能：搜索（名字/别名/英文名）、按种族/来源筛选、左侧列表 + 右侧详情（设定、外貌特征、画图 prompt、备注）、新增/编辑/删除人物
- **同步 THBWiki**：增量同步，只抓修订号变化的人物，约 20 秒（无变化时）；**全量重抓**会重抓全部 178 页，约 2 分钟
- 同步时：THBWiki 字段（名字、别名并集、种族、能力、外貌等）刷新；`drawPrompt`、`note`、`tags`、用户加的别名 保留

## 接口（Web API）

GET（`ctx.web.page` 注册）：`/api/state`、`/api/list?q=&race=&origin=&tag=&work=&offset=&limit=`、`/api/get?id=`、`/api/sync/status`

POST（`ctx.web.api` 注册）：`/api/save`（新建或 `originalId` 编辑）、`/api/delete`、`/api/sync`（`{force?}` 后台启动，用 `/api/sync/status` 轮询）

## 文件

```
plugins/character-db/sub/touhou-project/
  plugin.yaml
  index.ts        入口：页面路由、工具、开关联动
  lib/types.ts    数据结构
  lib/store.ts    存储、搜索打分、增删改、mentions/identify
  lib/wiki.ts     THBWiki 抓取/HTML 清洗/增量同步
  views/page.html 人物库页面（单文件，内联样式与脚本）
  seed/characters.json  人物库初始数据（随包分发，只读）
  data/characters.json  运行时人物库（首次加载由 seed 复制，不入库）
  data/meta.json         同步记录（首次同步后生成，不入库）
```

## 备注

- 子插件随父插件「人物库」一起加载；新增插件目录后需要重启一次 WhaleLife。
- THBWiki 偶尔抽风/不可达时同步会失败并记在 `meta.json` 的 `lastSync.failed`，已有人物数据不受影响。
- 「允许 AI 新增人物」关闭后，`touhou_add` 对模型不可见，工具里「未找到」的提示也会改为请用户手动添加。
- 「聊天时优先查人物库」同时控制 `character_lookup` 工具与自动附参考；宿主版本过旧、没有 `registerContextProvider` 时，日志会显示「自动附参考=不可用」，工具照常可用。
