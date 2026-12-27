/*! 人物库 · WhaleLife 插件
 *  人物库总插件：统一收纳各作品的人物资料子库（当前内置子插件「东方Project」），
 *  并提供两个开关：
 *    - chatFirst：聊天时让 AI 先查本地人物库，库里没有收录再自动联网搜索；
 *    - allowAiAdd：是否允许 AI 把新人物写进人物库。
 *  开关保存在本插件 data/config.json，通过服务 characters 提供给子插件读取与订阅。
 *  同时在父插件进程里加载一份只读的东方Project人物数据，提供兼容的 touhou 服务
 *  （QQ 群聊/私聊的角色参考与识图初筛依赖它；子插件负责增改与同步，父插件定时跟进文件变化）。
 */
import type { Context, PluginHandler } from "whalelife";
import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CharacterStore } from "./sub/touhou-project/lib/store.ts";

const VERSION = "0.1.0";
const BASE = "/plugins/character-db";
const here = dirname(fileURLToPath(import.meta.url));
const pageFile = join(here, "views", "page.html");
const touhouDataDir = join(here, "sub", "touhou-project", "data");
const touhouDbFile = join(touhouDataDir, "characters.json");
const touhouSeedFile = join(here, "sub", "touhou-project", "seed", "characters.json");

export type CharactersConfig = {
  /** 聊天时 AI 优先查人物库；库里没有收录时自动联网搜索。 */
  chatFirst: boolean;
  /** 允许 AI 通过工具向人物库新增人物（页面手动添加不受此开关限制）。 */
  allowAiAdd: boolean;
};

const DEFAULTS: CharactersConfig = { chatFirst: true, allowAiAdd: true };

const pickBool = (value: unknown, fallback: boolean): boolean => (typeof value === "boolean" ? value : fallback);

function parseConfig(raw: unknown): CharactersConfig {
  const input = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    chatFirst: pickBool(input.chatFirst, DEFAULTS.chatFirst),
    allowAiAdd: pickBool(input.allowAiAdd, DEFAULTS.allowAiAdd),
  };
}

export async function apply(ctx: Context): Promise<void> {
  let config: CharactersConfig = parseConfig(await ctx.config.read());
  let revision = 1;
  const listeners = new Set<(next: CharactersConfig) => unknown>();

  // 可选：联网搜索服务（search-engine 插件）。没有它时聊天查库仍可用，只是查不到时无法自动联网。
  let searchService: any;
  if (typeof (ctx as any).optional === "function") {
    (ctx as any).optional("search-engine", (binding: any) => {
      searchService = binding?.service;
    });
  } else {
    try {
      searchService = ctx.get("search-engine", false);
    } catch {
      searchService = undefined;
    }
  }

  const snapshot = (): CharactersConfig => ({ ...config });

  /* ───────────────────────── 东方Project 人物数据（只读副本，供 touhou 服务使用） ───────────────────────── */

  let touhou = new CharacterStore(touhouDataDir, touhouSeedFile);
  let touhouMtime = -1;
  const refreshTouhou = async () => {
    try {
      let mtime = -1;
      try {
        mtime = (await stat(touhouDbFile)).mtimeMs;
      } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") throw error;
      }
      if (mtime === -1) {
        // 运行时数据还没生成（子插件尚未首次加载）：用随包种子数据初始化。
        if (!existsSync(touhouSeedFile)) return;
        const fresh = new CharacterStore(touhouDataDir, touhouSeedFile);
        await fresh.load();
        touhou = fresh;
        touhouMtime = (await stat(touhouDbFile)).mtimeMs;
        return;
      }
      if (mtime === touhouMtime) return;
      const fresh = new CharacterStore(touhouDataDir, touhouSeedFile);
      await fresh.load();
      touhou = fresh;
      touhouMtime = mtime;
    } catch (error) {
      ctx.logger.warn("人物库读取东方Project数据失败", { error: error instanceof Error ? error.message : String(error) });
    }
  };
  await refreshTouhou();
  const touhouTimer = setInterval(() => {
    void refreshTouhou();
  }, 5000);
  (touhouTimer as any).unref?.();
  ctx.effect(() => () => clearInterval(touhouTimer));

  const publicState = () => ({
    ok: true,
    version: VERSION,
    revision,
    config: snapshot(),
    defaults: { ...DEFAULTS },
    searchEngine: Boolean(searchService),
    library: {
      id: "character-db/touhou-project",
      name: "东方Project",
      base: `${BASE}/touhou-project`,
    },
  });

  const notify = () => {
    for (const listener of [...listeners]) {
      try {
        const result: any = listener(snapshot());
        if (result && typeof result.then === "function") {
          result.catch((error: unknown) => {
            ctx.logger.warn("人物库开关通知子插件失败", { error: error instanceof Error ? error.message : String(error) });
          });
        }
      } catch (error) {
        ctx.logger.warn("人物库开关通知子插件失败", { error: error instanceof Error ? error.message : String(error) });
      }
    }
  };

  /* ───────────────────────── 对外服务（给子插件读开关 / 订阅变化） ───────────────────────── */

  ctx.provide("characters", {
    version: VERSION,
    /** 当前开关快照（只读拷贝）。 */
    config: () => snapshot(),
    /** 订阅开关变化；返回取消订阅的函数。 */
    subscribe: (listener: (next: CharactersConfig) => unknown) => {
      if (typeof listener !== "function") return () => {};
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** 当前是否有可用的联网搜索服务。 */
    searchAvailable: () => Boolean(searchService),
  });

  // 兼容原有 touhou 服务：QQ 群聊/私聊在消息里识别到东方角色时附带参考、识图时先做人物库初筛。
  // 数据来自磁盘的只读副本（refreshTouhou 每 5 秒跟进子插件的增改与同步）。
  ctx.provide("touhou", {
    version: VERSION,
    find: (query: string, limit?: number) => touhou.find(query, limit ?? 6),
    identify: (text: string, limit?: number) => touhou.identify(text, limit ?? 6),
    mentions: (text: string, limit?: number) => touhou.mentions(text, limit ?? 3),
    get: (key: string) => touhou.resolve(key).character,
    list: (filter?: Parameters<CharacterStore["list"]>[0]) => touhou.list(filter ?? {}),
    stats: () => touhou.stats(),
  });

  /* ───────────────────────── Web 工具 ───────────────────────── */

  const json = (res: any, status: number, value: unknown) => {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.end(JSON.stringify(value));
  };

  const readJson = async (req: any, limit = 64 * 1024): Promise<any> => {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit) throw new Error("请求体过大");
      chunks.push(Buffer.from(chunk));
    }
    const text = Buffer.concat(chunks).toString("utf8").trim();
    if (!text) return {};
    try {
      return JSON.parse(text);
    } catch {
      throw new Error("请求体不是合法 JSON");
    }
  };

  const wrap =
    (handler: PluginHandler): PluginHandler =>
    async (req, res, context) => {
      try {
        await handler(req, res, context);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!res.headersSent) json(res, 400, { ok: false, error: message });
        else res.end();
      }
    };

  /* ───────────────────────── Web 页面 ───────────────────────── */

  const servePage: PluginHandler = async (_req, res) => {
    const html = await readFile(pageFile, "utf8");
    res.statusCode = 200;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.end(html);
  };
  ctx.web.page(`${BASE}/`, servePage);
  ctx.web.page(`${BASE}/settings`, servePage, { title: "人物库", settings: true, navigation: true });

  /* ───────────────────────── Web API ───────────────────────── */

  ctx.web.page(
    `${BASE}/api/state`,
    wrap(async (_req, res) => {
      json(res, 200, publicState());
    }),
  );

  ctx.web.api(
    `${BASE}/api/config`,
    wrap(async (req, res) => {
      const body = await readJson(req);
      if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("请求体格式不正确。");
      const patch: Partial<CharactersConfig> = {};
      if (body.chatFirst !== undefined) {
        if (typeof body.chatFirst !== "boolean") throw new Error("chatFirst 必须是布尔值。");
        patch.chatFirst = body.chatFirst;
      }
      if (body.allowAiAdd !== undefined) {
        if (typeof body.allowAiAdd !== "boolean") throw new Error("allowAiAdd 必须是布尔值。");
        patch.allowAiAdd = body.allowAiAdd;
      }
      if (body.revision !== undefined && Number(body.revision) !== revision) {
        // 另一个页面刚保存过：返回最新状态，让页面上的开关跟上。
        json(res, 409, { ok: false, error: "设置已在别处被修改，已刷新为最新值。", revision, config: snapshot() });
        return;
      }
      if (Object.keys(patch).length) {
        const next = parseConfig({ ...config, ...patch });
        await ctx.config.save("config.json", next);
        config = next;
        revision += 1;
        ctx.logger.info("人物库开关已更新", { chatFirst: config.chatFirst, allowAiAdd: config.allowAiAdd });
        notify();
      }
      json(res, 200, publicState());
    }),
  );

  ctx.logger.info(`人物库已就绪：东方Project 数据 ${touhou.all().length} 位，聊天优先查库=${config.chatFirst ? "开" : "关"}，允许 AI 新增人物=${config.allowAiAdd ? "开" : "关"}，联网搜索=${searchService ? "可用" : "不可用"}。`);
}
