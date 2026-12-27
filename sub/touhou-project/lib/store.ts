/** 东方人物库的本地存储、检索与增删改。 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Character, CharacterDb, CharacterOrigin, SyncMeta, SyncResult } from "./types.ts";

export const DB_FILE = "characters.json";
export const META_FILE = "meta.json";
export const DB_SOURCE = "THBWiki (thwiki.cc) 官方角色列表";
const MAX_TEXT = 8000;

export type CharacterSummary = {
  id: string;
  name: string;
  nameJa: string;
  nameEn: string[];
  aliases: string[];
  race: string;
  job: string;
  epithet: string;
  firstAppearance: string;
  origin: CharacterOrigin;
  hasAppearance: boolean;
  hasDrawPrompt: boolean;
  tags: string[];
};

export type CharacterInput = {
  id?: string;
  name?: string;
  nameJa?: string;
  nameEn?: string[] | string;
  aliases?: string[] | string;
  race?: string;
  job?: string;
  ability?: string;
  epithet?: string;
  intro?: string;
  officialNote?: string;
  appearance?: string;
  appearanceSource?: string;
  works?: string[] | string;
  firstAppearance?: string;
  category?: string;
  tags?: string[] | string;
  drawPrompt?: string;
  note?: string;
};

export type FindMatch = { character: Character; score: number };

/** 按外貌描述初筛出的识图候选（给千问4 二次核对用）。 */
export type IdentifyCandidate = {
  id: string;
  name: string;
  nameEn: string[];
  score: number;
  matched: string[];
  brief: string;
};

/** 文本里提到的东方角色（聊天/识图自动查库用）。 */
export type MentionMatch = {
  id: string;
  name: string;
  matched: string;
  race: string;
  job: string;
  epithet: string;
  ability: string;
  appearanceBrief: string;
  score: number;
};

/** 识图特征词表：把图片描述和角色外貌文本都拆成这些特征，按 IDF 打分初筛。 */
const IDENTIFY_FEATURES: { key: string; src: string }[] = [
  // 颜色
  { key: "红", src: "红|赤|朱|绯" },
  { key: "白", src: "白" },
  { key: "黑", src: "黑|墨|乌" },
  { key: "蓝", src: "蓝|靛" },
  { key: "绿", src: "绿|翠" },
  { key: "紫", src: "紫" },
  { key: "粉", src: "粉" },
  { key: "黄", src: "黄" },
  { key: "金", src: "金" },
  { key: "银", src: "银" },
  { key: "灰", src: "灰" },
  { key: "棕", src: "棕|褐|咖啡" },
  { key: "橙", src: "橙|橘" },
  { key: "青", src: "青" },
  { key: "彩", src: "彩|彩虹|七彩" },
  // 发型
  { key: "长发", src: "长发|及腰|过腰" },
  { key: "短发", src: "短发|齐脖|及肩|齐肩" },
  { key: "双马尾", src: "双马尾" },
  { key: "侧马尾", src: "侧马尾|单侧马尾" },
  { key: "马尾", src: "马尾" },
  { key: "麻花辫", src: "麻花辫|辫子|发辫" },
  { key: "卷发", src: "卷发|卷曲|波浪" },
  { key: "直发", src: "直发|长直" },
  { key: "刘海", src: "刘海" },
  { key: "发髻", src: "发髻|丸子头|包子头|盘发" },
  { key: "呆毛", src: "呆毛" },
  // 服装
  { key: "巫女服", src: "巫女服|巫女装|红白" },
  { key: "女仆装", src: "女仆装|女仆服|女仆" },
  { key: "和服", src: "和服|浴衣|交领|宽袖|振袖" },
  { key: "旗袍", src: "旗袍|唐装" },
  { key: "西装", src: "西装|西服|燕尾服" },
  { key: "连衣裙", src: "连衣裙|洋装|礼服|长裙|短裙|裙子|裙" },
  { key: "披风", src: "披风|斗篷" },
  { key: "围裙", src: "围裙" },
  { key: "水手服", src: "水手服|学生服|校服" },
  { key: "制服", src: "制服" },
  { key: "睡帽", src: "睡帽|睡衣" },
  { key: "靴子", src: "靴" },
  { key: "高跟鞋", src: "高跟鞋" },
  { key: "木屐", src: "木屐|草鞋" },
  { key: "袜子", src: "袜子|丝袜|长袜|短袜|足袋" },
  { key: "手套", src: "手套" },
  { key: "斗笠", src: "斗笠" },
  { key: "头巾", src: "头巾|面纱|披肩|兜帽" },
  { key: "泳装", src: "泳装|比基尼" },
  { key: "丧服", src: "丧服|白衣" },
  // 头饰与配饰
  { key: "蝴蝶结", src: "蝴蝶结|缎带|丝带|发带" },
  { key: "帽子", src: "帽子|巫师帽|魔女帽|圆顶帽|三角帽|草帽|贝雷帽|尖帽" },
  { key: "发卡", src: "发卡|发夹|发饰|头饰|头花|发箍|发圈" },
  { key: "领结", src: "领结|领巾|领带" },
  { key: "腕带", src: "腕带|护腕|手环" },
  { key: "褶边", src: "荷叶边|褶边|花边|蕾丝" },
  { key: "耳机", src: "耳机" },
  { key: "眼镜", src: "眼镜" },
  { key: "眼罩", src: "眼罩" },
  { key: "面具", src: "面具" },
  { key: "王冠", src: "王冠|皇冠" },
  { key: "角", src: "犄角|双角|独角|龙角|鬼角|头上有角|长了?角|一对角|角状" },
  { key: "翅膀", src: "翅膀|羽翼|双翼|单翼|恶魔翼|蝙蝠翼|天使翼" },
  { key: "尾巴", src: "尾巴|双尾|九尾|猫尾|狐尾|龙尾|尾鳍" },
  { key: "兽耳", src: "猫耳|狐耳|兽耳|兔耳|狗耳|狼耳|尖耳|精灵耳|耳朵|双耳" },
  { key: "第三只眼", src: "第三只眼|三只眼|眼球|球状物|球状体|球体|圆球|红球|蓝球|紫球|球.{0,12}(?:管|线)|管状|管子|血管|线缆" },
  // 种族 / 身份
  { key: "吸血鬼", src: "吸血鬼" },
  { key: "魔法使", src: "魔法使|魔女|女巫|魔法少女" },
  { key: "妖精", src: "妖精|精灵" },
  { key: "幽灵", src: "幽灵|亡灵|半灵|魂魄" },
  { key: "天狗", src: "天狗" },
  { key: "河童", src: "河童" },
  { key: "僵尸", src: "僵尸" },
  { key: "人偶", src: "人偶" },
  { key: "巫女", src: "巫女" },
  { key: "公主", src: "公主|姬" },
  { key: "修女", src: "修女" },
  { key: "忍者", src: "忍者" },
  { key: "武士", src: "武士|侍" },
  { key: "学生", src: "学生" },
  { key: "付丧神", src: "付丧神|妖怪" },
  { key: "兔", src: "兔子|月兔|兔" },
  { key: "狐", src: "狐" },
  { key: "猫", src: "猫" },
  { key: "蛇", src: "蛇" },
  { key: "鸟", src: "鸟|乌鸦|鸦" },
  { key: "龙", src: "龙" },
  { key: "鬼", src: "鬼" },
  { key: "天使", src: "天使" },
  { key: "恶魔", src: "恶魔|魔鬼" },
  { key: "机械", src: "机器人|机械|人造人" },
  // 道具 / 标志物
  { key: "伞", src: "伞" },
  { key: "扫帚", src: "扫帚" },
  { key: "书", src: "魔导书|魔法书|书本|书" },
  { key: "八卦炉", src: "八卦炉" },
  { key: "刀剑", src: "剑|刀|太刀" },
  { key: "枪", src: "长枪|长矛|枪" },
  { key: "弓", src: "弓" },
  { key: "镰刀", src: "镰刀" },
  { key: "葫芦", src: "葫芦" },
  { key: "酒", src: "酒壶|酒碗|酒" },
  { key: "扇子", src: "扇子|折扇|团扇" },
  { key: "笛子", src: "笛" },
  { key: "十字架", src: "十字架|十字" },
  { key: "蝙蝠", src: "蝙蝠" },
  { key: "符", src: "符咒|御札|符箓|符纸|护符|灵符|符卡|纸符|咒符" },
  { key: "阴阳玉", src: "阴阳玉" },
  { key: "心形", src: "心形|爱心|心型" },
  { key: "星星", src: "星星|星形|五角星" },
  { key: "骷髅", src: "骷髅" },
  { key: "齿轮", src: "齿轮" },
  { key: "绷带", src: "绷带" },
  { key: "锁链", src: "锁链" },
  { key: "药", src: "药瓶|药" },
  { key: "锅", src: "锅|勺子" },
];

export function norm(value: unknown): string {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[\s\u3000·・•\-_—–'’"“”()（）【】\[\]{}<>《》，。、,.;:：/\\]/g, "");
}

function clampText(value: unknown, max = MAX_TEXT): string {
  return String(value ?? "").replace(/\r\n/g, "\n").trim().slice(0, max);
}

export function toList(value: unknown, maxItems = 40): string[] {
  const raw = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/[，,、;；\n]/)
      : [];
  const out: string[] = [];
  for (const item of raw) {
    const s = String(item ?? "").trim().slice(0, 120);
    if (s && !out.includes(s)) out.push(s);
    if (out.length >= maxItems) break;
  }
  return out;
}

/** 把外貌正文截成适合放进提示词的长度，尽量在句号/换行处断开。 */
export function briefOf(text: string, max = 560): string {
  const t = String(text ?? "").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const at = Math.max(cut.lastIndexOf("。"), cut.lastIndexOf("\n"), cut.lastIndexOf("；"));
  return at > max * 0.5 ? cut.slice(0, at + 1).trim() : cut.trim();
}

function uniq(list: string[]): string[] {
  return [...new Set(list.filter(Boolean))];
}

function nowIso(): string {
  return new Date().toISOString();
}

export class CharacterStore {
  readonly dir: string;
  db: CharacterDb = { version: 1, source: DB_SOURCE, updatedAt: "", count: 0, characters: [] };
  meta: SyncMeta = {};
  private byId = new Map<string, Character>();
  private mentionCache: { size: number; terms: { term: string; ascii: boolean; base: number; hits: Character[] }[] } | null = null;

  /** 随包分发的种子数据（如 seed/characters.json）。运行时数据目录里没有数据库时，首次加载会复制过来。 */
  private readonly seedPath?: string;

  constructor(dir: string, seedPath?: string) {
    this.dir = dir;
    this.seedPath = seedPath;
  }

  private get dbPath(): string {
    return join(this.dir, DB_FILE);
  }
  private get metaPath(): string {
    return join(this.dir, META_FILE);
  }

  async load(): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    if (!existsSync(this.dbPath)) {
      if (this.seedPath && existsSync(this.seedPath)) {
        // 首次运行：把随包种子数据复制到运行时数据目录，之后用户增改都在 data/ 里进行。
        const seedRaw = await readFile(this.seedPath, "utf8");
        await this.writeAtomic(this.dbPath, seedRaw);
      } else {
        this.db = { version: 1, source: DB_SOURCE, updatedAt: nowIso(), count: 0, characters: [] };
        this.reindex();
        return;
      }
    }
    const raw = JSON.parse(await readFile(this.dbPath, "utf8")) as CharacterDb;
    const list = Array.isArray(raw?.characters) ? raw.characters : [];
    this.db = {
      version: raw?.version ?? 1,
      source: raw?.source ?? DB_SOURCE,
      updatedAt: raw?.updatedAt ?? nowIso(),
      count: list.length,
      characters: list.map((c) => this.fix(c)),
    };
    this.reindex();
    if (existsSync(this.metaPath)) {
      try {
        this.meta = JSON.parse(await readFile(this.metaPath, "utf8")) as SyncMeta;
      } catch {
        this.meta = {};
      }
    }
  }

  /** 补齐缺省字段，避免旧数据/手改数据导致下游报错。 */
  private fix(c: Partial<Character>): Character {
    const appearance = clampText(c.appearance);
    return {
      id: String(c.id ?? c.name ?? "").trim(),
      name: String(c.name ?? c.id ?? "").trim(),
      nameJa: String(c.nameJa ?? ""),
      nameEn: toList(c.nameEn),
      aliases: toList(c.aliases, 60),
      race: String(c.race ?? ""),
      job: String(c.job ?? ""),
      ability: String(c.ability ?? ""),
      epithet: String(c.epithet ?? ""),
      intro: String(c.intro ?? ""),
      officialNote: String(c.officialNote ?? ""),
      appearance,
      appearanceBrief: c.appearanceBrief ? String(c.appearanceBrief) : briefOf(appearance),
      appearanceSource: String(c.appearanceSource ?? (appearance ? "user" : "none")),
      works: toList(c.works),
      firstAppearance: String(c.firstAppearance ?? ""),
      category: String(c.category ?? ""),
      tags: toList(c.tags),
      drawPrompt: String(c.drawPrompt ?? ""),
      note: String(c.note ?? ""),
      origin: c.origin === "user" ? "user" : "thwiki",
      sourceUrl: String(c.sourceUrl ?? ""),
      wikiRevId: typeof c.wikiRevId === "number" ? c.wikiRevId : undefined,
      wikiUpdatedAt: String(c.wikiUpdatedAt ?? ""),
      createdAt: String(c.createdAt ?? ""),
      updatedAt: String(c.updatedAt ?? ""),
    };
  }

  private reindex(): void {
    this.byId = new Map(this.db.characters.map((c) => [c.id, c]));
    this.db.count = this.db.characters.length;
    this.mentionCache = null;
  }

  private async writeAtomic(file: string, content: string): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, content, "utf8");
    await rename(tmp, file);
  }

  async save(): Promise<void> {
    this.db.updatedAt = nowIso();
    this.db.count = this.db.characters.length;
    await this.writeAtomic(this.dbPath, JSON.stringify(this.db, null, 1));
  }

  async saveMeta(): Promise<void> {
    await this.writeAtomic(this.metaPath, JSON.stringify(this.meta, null, 1));
  }

  async setMeta(patch: Partial<SyncMeta>): Promise<void> {
    this.meta = { ...this.meta, ...patch };
    await this.saveMeta();
  }

  get(id: string): Character | undefined {
    return this.byId.get(id);
  }

  all(): Character[] {
    return this.db.characters;
  }

  summarize(c: Character): CharacterSummary {
    return {
      id: c.id,
      name: c.name,
      nameJa: c.nameJa ?? "",
      nameEn: c.nameEn ?? [],
      aliases: c.aliases ?? [],
      race: c.race ?? "",
      job: c.job ?? "",
      epithet: c.epithet ?? "",
      firstAppearance: c.firstAppearance ?? "",
      origin: c.origin,
      hasAppearance: Boolean(c.appearance),
      hasDrawPrompt: Boolean(c.drawPrompt),
      tags: c.tags ?? [],
    };
  }

  /**
   * 给一个候选打分：
   * - 标准名 / ID / 日文名 / 英文名 完全相等 → 100
   * - 别名完全相等 → 90
   * - 标准名以查询开头且后面紧跟分隔符（·、（ 等，如「爱丽丝」对「爱丽丝·玛格特洛依德」）→ 88
   * - 标准名普通前缀 → 82；别名前缀 → 78；英文名前缀 → 72
   * - 标准名包含查询（如「灵梦」对「博丽灵梦」）或查询里包含标准名（如「画个芙兰」）→ 62~64
   * - 别名包含 → 60；英文名包含（查询≥3 字符）→ 56
   */
  score(c: Character, query: string): number {
    const q = norm(query);
    if (!q) return 0;
    const qRaw = String(query).trim().toLowerCase().replace(/[\s\u3000]+/g, "");
    const FULL = 100, ALIAS = 90, SEP = 88, PREFIX = 82, ALIAS_PREFIX = 78, EN_PREFIX = 72, CONTAINS = 64, ALIAS_CONTAINS = 60;
    if (!qRaw) return 0;
    const rawNames = [c.id, c.name, c.nameJa ?? ""].map((x) => x.toLowerCase().replace(/[\s\u3000]+/g, "")).filter(Boolean);
    const canonical = [c.id, c.name, c.nameJa ?? ""].map(norm).filter(Boolean);
    const alias = (c.aliases ?? []).map(norm).filter(Boolean);
    const en = (c.nameEn ?? []).map((x) => x.toLowerCase().replace(/[\s\u3000]+/g, "")).filter(Boolean);
    let best = 0;

    for (const n of rawNames) {
      if (n === qRaw) return FULL;
      if (n.startsWith(qRaw)) {
        const nc = n.charAt(qRaw.length);
        best = Math.max(best, /[·・（(：:\-—]/.test(nc) ? SEP : PREFIX);
      }
    }
    for (const n of canonical) {
      if (n === q) return FULL;
      if (n.startsWith(qRaw)) continue;
      if (n.includes(q)) best = Math.max(best, CONTAINS);
      else if (q.includes(n)) best = Math.max(best, CONTAINS - 2);
    }
    for (const n of alias) {
      if (n === q) best = Math.max(best, ALIAS);
      else if (n.startsWith(qRaw)) best = Math.max(best, ALIAS_PREFIX);
      else if (n.includes(q) || q.includes(n)) best = Math.max(best, ALIAS_CONTAINS);
    }
    for (const n of en) {
      if (n === qRaw) return FULL;
      if (n.startsWith(qRaw)) best = Math.max(best, EN_PREFIX);
      else if (qRaw.length >= 3 && n.includes(qRaw)) best = Math.max(best, 56);
    }
    return best;
  }

  /**
   * 模糊搜索。歧义判定：没有唯一精确命中（100）时，
   * 有 2 个以上「>=88」的强命中（例如「爱丽丝」同时精确别名命中旧作爱丽丝、又前缀命中爱丽丝·玛格特洛依德）就算有歧义。
   */
  find(query: string, limit = 8): { query: string; matches: FindMatch[]; ambiguous: boolean } {
    const q = String(query ?? "").trim().slice(0, 80);
    const scored: FindMatch[] = [];
    for (const c of this.db.characters) {
      const s = this.score(c, q);
      if (s > 0) scored.push({ character: c, score: s });
    }
    scored.sort((a, b) => b.score - a.score || a.character.name.length - b.character.name.length || a.character.name.localeCompare(b.character.name, "zh"));
    const top = scored.slice(0, Math.max(1, Math.min(50, limit)));
    const topScore = top[0]?.score ?? 0;
    const ambiguous = topScore === 100
      ? top.filter((m) => m.score === 100).length > 1
      : top.filter((m) => m.score >= 88).length > 1;
    return { query: q, matches: top, ambiguous };
  }

  /** 按 ID / 标准名 / 别名 / 英文名精确找一个人物。 */
  resolveExact(key: string): Character | undefined {
    const raw = String(key ?? "").trim();
    if (!raw) return undefined;
    const direct = this.byId.get(raw) ?? this.db.characters.find((c) => c.name === raw);
    if (direct) return direct;
    const q = norm(raw);
    const ql = raw.toLowerCase();
    return this.db.characters.find(
      (c) =>
        norm(c.name) === q ||
        norm(c.id) === q ||
        (c.aliases ?? []).some((a) => norm(a) === q) ||
        (c.nameEn ?? []).some((e) => e.toLowerCase() === ql),
    );
  }

  /**
   * 解析目标人物（给工具用）：
   * 1. ID / 标准名 / 英文名完全相等 → 直接用；
   * 2. 否则走模糊搜索：有歧义或最高分 < 62 → 不猜，返回候选让调用方确认；
   * 3. 唯一高分命中 → 用它。
   */
  resolve(key: string): { character?: Character; candidates: FindMatch[]; ambiguous: boolean } {
    const raw = String(key ?? "").trim();
    const found = this.find(raw, 8);
    const direct = this.byId.get(raw) ?? this.db.characters.find((c) => c.name === raw || (c.nameEn ?? []).some((e) => e.toLowerCase() === raw.toLowerCase()));
    if (direct) return { character: direct, candidates: found.matches, ambiguous: false };
    const first = found.matches[0];
    if (!found.ambiguous && first && first.score >= 62) return { character: first.character, candidates: found.matches, ambiguous: false };
    return { character: undefined, candidates: found.matches, ambiguous: found.ambiguous };
  }

  list(filter: { q?: string; race?: string; origin?: string; tag?: string; work?: string; offset?: number; limit?: number } = {}) {
    const offset = Math.max(0, Math.trunc(Number(filter.offset) || 0));
    const limit = Math.min(200, Math.max(1, Math.trunc(Number(filter.limit) || 60)));
    const race = String(filter.race ?? "").trim();
    const origin = String(filter.origin ?? "").trim();
    const tag = String(filter.tag ?? "").trim();
    const work = String(filter.work ?? "").trim();
    let pool = this.db.characters;
    if (race) pool = pool.filter((c) => (c.race ?? "") === race);
    if (origin) pool = pool.filter((c) => c.origin === origin);
    if (tag) pool = pool.filter((c) => (c.tags ?? []).includes(tag));
    if (work) pool = pool.filter((c) => (c.works ?? []).includes(work) || c.firstAppearance === work);
    const q = String(filter.q ?? "").trim();
    let ordered: Character[];
    if (q) {
      const scored = pool.map((c) => ({ c, s: this.score(c, q) })).filter((x) => x.s > 0);
      scored.sort((a, b) => b.s - a.s || a.c.name.localeCompare(b.c.name, "zh"));
      ordered = scored.map((x) => x.c);
    } else {
      ordered = [...pool].sort((a, b) => a.name.localeCompare(b.name, "zh"));
    }
    return { total: ordered.length, offset, limit, items: ordered.slice(offset, offset + limit).map((c) => this.summarize(c)) };
  }

  /**
   * 按外貌描述初筛东方角色：从描述里提取特征（发色/发型/服装/配饰/种族/道具），
   * 按 IDF 对每位人物的外貌文本打分，返回最像的若干候选（给识图模型二次核对）。
   */
  identify(text: string, limit = 6): { query: string; candidates: IdentifyCandidate[] } {
    const query = String(text ?? "").trim().slice(0, 4000);
    const chars = this.db.characters;
    const N = chars.length || 1;
    if (!query || !chars.length) return { query, candidates: [] };

    const defs = IDENTIFY_FEATURES.map((f) => ({ key: f.key, re: new RegExp(f.src) }));
    const descHits = defs.filter((f) => f.re.test(query)).map((f) => f.key);
    const descSet = new Set(descHits);

    // 每位人物的检索文本（外貌为主，辅以能力/种族/别名/标签）。
    const corpus = new Map<string, string>();
    for (const c of chars) {
      corpus.set(
        c.id,
        [c.appearance, c.ability, c.race, c.job, (c.aliases ?? []).join(" "), (c.tags ?? []).join(" ")].filter(Boolean).join(" "),
      );
    }
    // IDF：越少见的特征权重越高。
    const weight = new Map<string, number>();
    for (const f of defs) {
      let df = 0;
      for (const c of chars) if (f.re.test(corpus.get(c.id) ?? "")) df++;
      weight.set(f.key, Math.log(1 + N / (df + 1)));
    }

    const qLower = query.toLowerCase();
    const scored: { c: Character; score: number; matched: string[] }[] = [];
    for (const c of chars) {
      const body = corpus.get(c.id) ?? "";
      const matched: string[] = [];
      let score = 0;
      for (const f of defs) {
        if (!descSet.has(f.key)) continue;
        if (f.re.test(body)) {
          score += weight.get(f.key) ?? 1;
          matched.push(f.key);
        }
      }
      // 描述里直接出现了角色名 / 别名 / 英文名：强提示。
      const names = [c.id, c.name, ...(c.aliases ?? []), ...(c.nameEn ?? [])]
        .map((x) => String(x || "").trim().toLowerCase())
        .filter((x) => x.length >= 2);
      if (names.some((nm) => qLower.includes(nm))) {
        score += 14;
        matched.push("名字");
      }
      if (score > 0) scored.push({ c, score, matched });
    }
    scored.sort((a, b) => b.score - a.score || b.matched.length - a.matched.length || a.c.name.localeCompare(b.c.name, "zh"));
    const candidates: IdentifyCandidate[] = scored.slice(0, Math.max(1, Math.min(12, limit))).map((x) => ({
      id: x.c.id,
      name: x.c.name,
      nameEn: x.c.nameEn ?? [],
      score: Math.round(x.score * 100) / 100,
      matched: x.matched,
      brief: (x.c.appearanceBrief || x.c.appearance || "").replace(/\s+/g, " ").slice(0, 300),
    }));
    return { query, candidates };
  }

  /** 从一段聊天文本里找出提到的东方角色（标准名、别名、英文名、常见简称），供聊天自动附参考。 */
  private buildMentionCache() {
    const chars = this.db.characters.filter((c) => c.name && !/[（(]/.test(c.name) && !/旧作/.test(c.name));
    const map = new Map<string, { base: number; chars: Set<Character>; ascii: boolean }>();
    const add = (term: string, c: Character, base: number, ascii = false) => {
      const raw = String(term ?? "").trim();
      if (!raw) return;
      const isAscii = ascii || /^[\x20-\x7e]+$/.test(raw);
      const t = isAscii ? raw.toLowerCase() : raw;
      if (isAscii ? t.length < 4 : Array.from(t).length < 2) return;
      let row = map.get(t);
      if (!row) map.set(t, row = { base, chars: new Set(), ascii: isAscii });
      row.base = Math.max(row.base, base);
      row.chars.add(c);
    };
    const addNameParts = (name: string, c: Character) => {
      const clean = name.replace(/[（(].*?[）)]/g, "").trim();
      add(clean, c, 100);
      const parts = clean.split(/[·・•\s]+/).filter(Boolean);
      if (parts.length > 1) {
        for (const part of parts) {
          add(part, c, 55);
          const chars = Array.from(part);
          if (chars.length >= 3) { add(chars.slice(0, 2).join(""), c, 30); add(chars.slice(-2).join(""), c, 30); }
          if (chars.length >= 4) { add(chars.slice(0, 3).join(""), c, 34); add(chars.slice(-3).join(""), c, 34); }
        }
      } else {
        const chars = Array.from(clean);
        if (chars.length >= 3) { add(chars.slice(0, 2).join(""), c, 30); add(chars.slice(-2).join(""), c, 34); }
        if (chars.length >= 4) { add(chars.slice(0, 3).join(""), c, 32); add(chars.slice(-3).join(""), c, 36); }
      }
    };
    for (const c of chars) {
      addNameParts(c.name, c);
      for (const alias of c.aliases ?? []) add(alias, c, 62);
      for (const en of c.nameEn ?? []) {
        add(en, c, 60, true);
        for (const word of String(en).split(/[\s\-]+/)) add(word, c, 48, true);
      }
    }
    const terms: { term: string; ascii: boolean; base: number; hits: Character[] }[] = [];
    for (const [term, row] of map) {
      // 同一个词对应多个角色时，除完整标准名外一律当成歧义词不用，避免附错人。
      if (row.chars.size > 1 && row.base < 100) continue;
      terms.push({ term, ascii: row.ascii, base: row.base, hits: [...row.chars] });
    }
    terms.sort((a, b) => b.term.length - a.term.length || b.base - a.base);
    return { size: this.db.characters.length, terms };
  }

  mentions(text: string, limit = 3): MentionMatch[] {
    const raw = String(text ?? "").slice(0, 8000);
    if (!raw) return [];
    if (!this.mentionCache || this.mentionCache.size !== this.db.characters.length) this.mentionCache = this.buildMentionCache();
    const lower = raw.toLowerCase();
    const best = new Map<string, { c: Character; term: string; score: number; at: number }>();
    for (const row of this.mentionCache.terms) {
      const hay = row.ascii ? lower : raw;
      let from = 0;
      let foundAt = -1;
      while (from <= hay.length) {
        const at = hay.indexOf(row.term, from);
        if (at < 0) break;
        if (row.ascii) {
          const before = at > 0 ? hay[at - 1] : "";
          const after = hay[at + row.term.length] ?? "";
          if (/[a-z0-9]/.test(before) || /[a-z0-9]/.test(after)) { from = at + 1; continue; }
        }
        foundAt = at;
        break;
      }
      if (foundAt < 0) continue;
      const score = row.base + row.term.length * 4;
      for (const c of row.hits) {
        const prev = best.get(c.id);
        if (!prev || score > prev.score || (score === prev.score && foundAt < prev.at))
          best.set(c.id, { c, term: row.term, score, at: foundAt });
      }
    }
    return [...best.values()]
      .sort((a, b) => b.score - a.score || a.at - b.at || a.c.name.localeCompare(b.c.name, "zh"))
      .slice(0, Math.max(1, Math.min(6, limit)))
      .map(({ c, term, score }) => ({
        id: c.id,
        name: c.name,
        matched: term,
        race: c.race ?? "",
        job: c.job ?? "",
        epithet: c.epithet ?? "",
        ability: c.ability ?? "",
        appearanceBrief: c.appearanceBrief || briefOf(c.appearance || ""),
        score: Math.round(score * 10) / 10,
      }));
  }

  stats() {
    const races: Record<string, number> = {};
    const works: Record<string, number> = {};
    let wiki = 0, user = 0, withAppearance = 0, withDrawPrompt = 0;
    for (const c of this.db.characters) {
      if (c.origin === "user") user++;
      else wiki++;
      if (c.appearance) withAppearance++;
      if (c.drawPrompt) withDrawPrompt++;
      const r = c.race || "未标注";
      races[r] = (races[r] ?? 0) + 1;
      for (const w of c.works ?? []) works[w] = (works[w] ?? 0) + 1;
    }
    return {
      total: this.db.characters.length,
      wiki,
      user,
      withAppearance,
      withDrawPrompt,
      races: Object.entries(races).sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count })),
      works: Object.entries(works).sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count })),
      updatedAt: this.db.updatedAt,
      source: this.db.source,
      lastSync: this.meta.lastSync ?? null,
      importedAt: this.meta.importedAt ?? "",
    };
  }

  /** 新建或更新人物；原样返回保存后的条目。 */
  create(input: CharacterInput, origin: CharacterOrigin = "user"): Character {
    const name = clampText(input.name, 80);
    if (!name) throw new Error("缺少人物名字（name）。");
    const id = clampText(input.id, 80) || name;
    if (this.byId.has(id)) throw new Error(`人物「${id}」已存在；要修改请用编辑（touhou_edit）。`);
    const dup = this.db.characters.find((c) => c.name === name && c.origin === origin);
    if (dup) throw new Error(`人物「${name}」已存在（ID：${dup.id}）；要修改请用编辑（touhou_edit）。`);
    const now = nowIso();
    const appearance = clampText(input.appearance);
    const entry = this.fix({
      ...this.cleanInput(input),
      id,
      name,
      appearance,
      appearanceBrief: briefOf(appearance),
      appearanceSource: appearance ? input.appearanceSource || "user" : "none",
      origin,
      createdAt: now,
      updatedAt: now,
    });
    this.db.characters.push(entry);
    this.reindex();
    return entry;
  }

  /** 修改已有条目。传了的字段覆盖，未传的保持原样；别名/标签可用 appendAliases/appendTags 追加。 */
  update(id: string, patch: CharacterInput & { appendAliases?: string[] | string; appendTags?: string[] | string }): Character {
    const c = this.byId.get(id);
    if (!c) throw new Error(`找不到人物「${id}」。`);
    const cleaned = this.cleanInput(patch) as Partial<Character>;
    const before = { ...c };
    Object.assign(c, cleaned);
    if (patch.appendAliases !== undefined) c.aliases = uniq([...(c.aliases ?? []), ...toList(patch.appendAliases)]);
    if (patch.appendTags !== undefined) c.tags = uniq([...(c.tags ?? []), ...toList(patch.appendTags)]);
    if (patch.appearance !== undefined) {
      c.appearance = clampText(patch.appearance);
      c.appearanceBrief = briefOf(c.appearance);
      c.appearanceSource = c.appearance ? (patch.appearanceSource || "user") : "none";
    }
    // 名字被清空时回滚，避免出现无名条目
    if (!c.name) c.name = before.name;
    c.updatedAt = nowIso();
    this.reindex();
    return c;
  }

  remove(id: string): boolean {
    const i = this.db.characters.findIndex((c) => c.id === id);
    if (i < 0) return false;
    this.db.characters.splice(i, 1);
    this.reindex();
    return true;
  }

  /** 同步时写入一条来自 THBWiki 的条目：更新 wiki 字段，保留用户字段（别名/标签并集，drawPrompt/note 保留）。 */
  applyWiki(entry: Character): { created: boolean } {
    const old = this.byId.get(entry.id);
    const now = nowIso();
    if (!old) {
      this.db.characters.push({ ...entry, createdAt: now, updatedAt: now });
      this.reindex();
      return { created: true };
    }
    const keepAliases = old.aliases ?? [];
    const keepTags = old.tags ?? [];
    const keep = {
      aliases: uniq([...(entry.aliases ?? []), ...keepAliases]),
      tags: uniq([...(entry.tags ?? []), ...keepTags]),
      drawPrompt: old.drawPrompt ?? "",
      note: old.note ?? "",
      createdAt: old.createdAt || now,
    };
    Object.assign(old, entry, keep, { origin: old.origin === "user" ? "user" : "thwiki", updatedAt: now });
    this.reindex();
    return { created: false };
  }

  async recordSync(result: SyncResult): Promise<void> {
    await this.setMeta({ lastSync: result });
  }

  private cleanInput(input: CharacterInput): Partial<Character> {
    const out: Partial<Character> = {};
    const str = (key: keyof CharacterInput, max = 200) => {
      if (input[key] !== undefined && input[key] !== null) (out as Record<string, unknown>)[key] = clampText(input[key], key === "ability" ? 600 : max);
    };
    str("name", 80);
    str("nameJa", 120);
    str("race", 80);
    str("job", 80);
    str("ability", 600);
    str("epithet", 120);
    str("intro", 400);
    str("officialNote", 120);
    str("firstAppearance", 80);
    str("category", 40);
    str("note", 2000);
    str("drawPrompt", 4000);
    str("sourceUrl", 300);
    if (input.nameEn !== undefined) out.nameEn = toList(input.nameEn, 12);
    if (input.aliases !== undefined) out.aliases = toList(input.aliases, 60);
    if (input.tags !== undefined) out.tags = toList(input.tags, 30);
    if (input.works !== undefined) out.works = toList(input.works, 40);
    return out;
  }
}
