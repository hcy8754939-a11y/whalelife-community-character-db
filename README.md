# 人物库（character-db）

WhaleLife 插件：人物资料库总插件，负责收纳各作品的人物子库并统一提供两个聊天行为开关。当前内置子插件 **东方Project**（`character-db/touhou-project`，原独立插件「东方人物库」`touhou-db`）。

- 版本：0.1.1
- 依赖：`web`、`tools`；可选：`search-engine`（用于「查不到再联网搜索」）
- 子插件：`touhou-project`（东方Project 人物资料库，177 位角色，支持 THBWiki 同步）
- 仓库：<https://github.com/hcy8754939-a11y/whalelife-community-character-db>

## 两个开关

在控制台「插件 → 人物库 → 设置」里（`/plugins/character-db/settings`），点一下立即保存生效，不用重启：

| 开关 | 配置键 | 默认 | 开启时 | 关闭时 |
| --- | --- | --- | --- | --- |
| 聊天时优先查人物库 | `chatFirst` | 开 | 注册 `character_lookup` 工具（聊天、接话、评价角色、认人、玩梗、画图前都先查库；本地查到直接回答，库里没收录才自动联网搜索）；并且消息里提到东方角色时，自动在本轮附上【东方人物库参考】简要设定（任何渠道都生效，不写入聊天历史） | 不注册 `character_lookup`，也不自动附参考，聊天中不再优先查库（画图/识图等专用工具照常可用） |
| 允许 AI 新增人物 | `allowAiAdd` | 开 | 注册 `touhou_add`，AI 可把新人物写进东方Project资料库（标记为 `user` 自建，同步不覆盖） | 不注册 `touhou_add`，AI 不能新增人物；页面手动添加不受影响 |

开关保存在 `plugins/character-db/data/config.json`（运行时生成，不入库）：

```json
{ "chatFirst": true, "allowAiAdd": true }
```

## 工作方式

- 父插件 `apply` 时读取配置，通过 `ctx.provide("characters", { version, config, subscribe, searchAvailable })` 把开关提供给子插件；保存时先写盘再通知所有订阅者。
- 子插件「东方Project」启动时读取 `characters.config()` 决定注册哪些工具，并通过 `characters.subscribe()` 跟随开关变化即时注册 / 注销 `character_lookup` 与 `touhou_add`。
- `character_lookup` 由子插件实现（它持有本地人物库）：调用子插件 `lib/store.ts` 的 `resolve / mentions` 查本地库；本地未收录时通过可选服务 `search-engine` 的 `search()` 联网搜索，返回统一结果。该工具以临时工具注册（联网结果只留不含原文的回执）。
- 子插件同时注册 WhaleLife 的「当轮上下文注入」接口（`ctx.sessions.registerContextProvider`，宿主没有该接口时自动跳过）：`chatFirst` 开启时，任何渠道的消息只要按角色名/外号匹配到东方角色，就在本轮请求里附上【东方人物库参考】（最多 2 位、≤1000 字）。这段资料不写入聊天历史、不调模型，同一轮里已带参考时不会重复附。以前需要 QQ 插件自己拼这段参考，现在随本插件走，其他渠道和其他 AI 也能用。
- 为了兼容 QQ 插件（识图初筛等），父插件在自身进程里加载一份东方Project数据的只读副本（复用子插件的 `lib/store.ts`，每 5 秒检查 `data/characters.json` 是否更新；数据目录尚未生成时用随包的 `seed/characters.json` 初始化），对外提供原来的 `touhou` 服务（`find / identify / mentions / get / list / stats`）。子插件负责增删改与 THBWiki 同步。

## 建议的人设规则（可选）

插件本身已经做了两层保障，**不改人设也能用**：

1. `chatFirst` 开启时全局注册 `character_lookup`，工具描述里写明「不只是画画：日常聊天、群聊接话、评价角色、认人识图、玩梗写设定，只要出现东方角色就先查库」；
2. 消息里出现东方角色时，自动附上【东方人物库参考】。

但如果使用的模型不太遵守工具说明、经常凭印象编设定，可以把下面这段加进人格文件（例如 `memory/personas/<人格>.md`）作为额外提醒：

```text
【东方角色·随时查库】不只是画画：日常聊天、群聊接话、回答问题、评价角色、认人识图、玩梗写设定，只要出现东方Project角色（标准名、简称、外号，如灵梦、博丽、红白、早苗、魔理沙、芙兰、蕾米、⑨、小五、大小姐、二小姐……），都先查东方人物库再开口：消息后面附了【东方人物库参考】就直接用里面的设定；没附或要更全就调 character_lookup（或 touhou_find / touhou_get）查清楚。不要凭印象编设定、把角色认错或混成一团，也不要只在画画时才查库；回答里不要提“人物库”或“参考”。对方让你评价、辨认一个东方角色时，按库里的一设来评价，别认成别的角色。
```

这段只是文字建议，插件不会自动修改任何人的人格文件。若没装 `search-engine` 插件，`character_lookup` 本地查不到时不会联网，`touhou_find / touhou_get` 只查本地库。

## 服务接口

```ts
// 父插件提供：开关服务
ctx.provide("characters", {
  version: string,
  config(): { chatFirst: boolean; allowAiAdd: boolean },
  subscribe(listener: (next) => unknown): () => void,
  searchAvailable(): boolean,
});

// 父插件提供：兼容原东方人物库的只读查询服务（数据来自子插件 data/characters.json 的只读副本，无运行时数据时用 seed/characters.json）
ctx.provide("touhou", {
  version: string,
  find(query, limit?),
  identify(text, limit?),
  mentions(text, limit?),
  get(key),
  list(filter?),
  stats(),
});
```

## 页面与接口

- 父插件设置页：`/plugins/character-db/`、`/plugins/character-db/settings`（控制台「人物库」设置入口）
  - `GET  /plugins/character-db/api/state` → `{ ok, version, revision, config, defaults, searchEngine, library }`
  - `POST /plugins/character-db/api/config` → `{ chatFirst?, allowAiAdd?, revision? }`，保存并即时生效；`revision` 过期返回 409 与最新配置
- 子插件页面：`/plugins/character-db/touhou-project/`（人物搜索、详情、增删改、同步 THBWiki，详见子插件 README）

控制台里父插件设置了 `console.groupChildren: true`，所以「人物库」与子插件「东方Project」在插件卡片与设置页里显示为一个插件家族（父设置页 + 子插件页签）。

## 文件

```
plugins/character-db/
  plugin.yaml
  index.ts              入口：开关配置、设置页/API、characters 与 touhou 服务
  views/page.html       设置页（两个开关 + 子库状态，单文件内联样式与脚本）
  data/config.json      运行时配置（不入库）
  sub/touhou-project/   东方Project 子插件（原 touhou-db，见其 README）
  README.md
  LICENSE / LICENSE-ADDITIONAL / NOTICE.md
```

## 安装与更新

- 社区插件（从 GitHub 仓库安装）或手动放到 WhaleLife 的 `plugins/character-db/`（含 `sub/touhou-project/`）。
- 新插件目录只在 WhaleLife 启动时扫描，装好后需要重启一次 WhaleLife。
- 从旧版独立插件 `plugins/touhou-db/` 迁移过来时：先**备份**旧目录里的 `data/characters.json`（自建人物都在里面，官方人物可重新同步），在控制台**停用**旧插件后再删除 `touhou-db` 目录，避免两个插件同时提供 `touhou` 服务冲突。
- 想保留自建人物：把备份的 `characters.json` 在首次启动「人物库」前放到 `plugins/character-db/sub/touhou-project/data/characters.json`（装好后也可在新页面里手动补录）；不要覆盖随包的 `seed/characters.json`。

## 更新记录

- **0.1.1**：聊天优先查库新增「自动附【东方人物库参考】」——由子插件通过 `registerContextProvider` 对所有渠道生效（不再依赖 QQ 插件自行拼接）；`character_lookup` 说明扩展为「不只是画画」；README 增加建议的人设规则与旧版迁移备份提示；设置页「允许 AI 新增人物」关闭说明去掉具体页面名。
- **0.1.0**：人物库总插件上线，原「东方人物库」更名为「东方Project」并作为子插件加载；初始人物数据改用随包 `seed/characters.json`（打包器会过滤 `data/`）。

## 许可

AGPL-3.0-only，附加条款见 `LICENSE-ADDITIONAL`，来源声明见 `NOTICE.md`。
