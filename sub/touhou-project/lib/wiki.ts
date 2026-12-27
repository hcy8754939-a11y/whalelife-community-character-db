/** 从 THBWiki（thwiki.cc）抓取并解析东方角色资料，供人物库首次导入与增量同步使用。 */
import type { Character } from "./types.ts";
import { briefOf, CharacterStore } from "./store.ts";

const API = "https://thwiki.cc/api.php";
const UA = "TouhouCharDB/1.1 (WhaleLife character-db/touhou-project plugin)";
const LIST_PAGE = "官方角色列表/角色数据";
const MAX_APPEARANCE = 4000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function api(params: Record<string, string>, signal?: AbortSignal, timeoutMs = 25000): Promise<any> {
  const url = new URL(API);
  for (const [k, v] of Object.entries({ format: "json", formatversion: "2", ...params })) url.searchParams.set(k, v);
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const timeout = AbortSignal.timeout(timeoutMs);
      const res = await fetch(url, {
        headers: { "User-Agent": UA, Accept: "application/json" },
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (!res.ok) throw new Error(`THBWiki HTTP ${res.status}`);
      const json = (await res.json()) as any;
      if (json?.error) throw new Error(`THBWiki API 错误：${json.error.info ?? json.error.code ?? "未知"}`);
      return json;
    } catch (error) {
      lastError = error;
      if (signal?.aborted) throw error;
      if (attempt < 2) await sleep(1200 * (attempt + 1));
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

/* ────────────────────────── 列表数据页 ────────────────────────── */

export type ListRow = { section: string; page: string; alias: string; category: string; tag: string; intro: string };

export async function fetchListRows(signal?: AbortSignal): Promise<ListRow[]> {
  const json = await api({ action: "parse", page: LIST_PAGE, prop: "wikitext" }, signal);
  const text: string = json?.parse?.wikitext ?? "";
  if (!text) throw new Error("THBWiki 返回的角色列表数据为空。");
  const rows: ListRow[] = [];
  let section = "";
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("<!--")) continue;
    const heading = /^(=+)\s*(.*?)\s*\1$/.exec(t);
    if (heading) {
      section = heading[2];
      continue;
    }
    const parts = t.split(",");
    const page = (parts[0] ?? "").trim();
    if (!page) continue;
    rows.push({
      section,
      page,
      alias: (parts[7] ?? "").trim(),
      category: (parts[8] ?? "").trim(),
      tag: (parts[9] ?? "").trim(),
      intro: (parts[10] ?? "").trim(),
    });
  }
  return rows;
}

async function expandTemplates(names: string[], signal?: AbortSignal): Promise<Record<string, string>> {
  if (!names.length) return {};
  const text = names.map((n) => n + "\n").join("");
  const json = await api({ action: "expandtemplates", text, prop: "wikitext" }, signal);
  const lines = String(json?.expandtemplates?.wikitext ?? "")
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  const map: Record<string, string> = {};
  if (lines.length === names.length) names.forEach((n, i) => (map[n] = lines[i]));
  return map;
}

export type ListMeta = {
  title: string;
  works: string[];
  aliases: string[];
  tags: string[];
  intro: string[];
  category: string;
};

/** 解析列表数据：展开模板名 → 去重合并 → 查重定向，得到「实际词条名 → 元数据」。 */
export async function resolveList(rows: ListRow[], signal?: AbortSignal): Promise<Map<string, ListMeta>> {
  const rawNames = [...new Set(rows.map((r) => r.page).filter((p) => p.includes("{{")))];
  const tpl = await expandTemplates(rawNames, signal);
  const resolve = (p: string): string => {
    let s = p;
    for (let i = 0; i < 4 && s.includes("{{"); i++) s = s.replace(/\{\{([^{}]+)\}\}/g, (_, k: string) => tpl["{{" + k.trim() + "}}"] ?? k.trim());
    return s.replace(/\s+/g, "");
  };

  const byTitle = new Map<string, ListMeta>();
  for (const r of rows) {
    const title = resolve(r.page);
    if (!title) continue;
    let meta = byTitle.get(title);
    if (!meta) {
      meta = { title, works: [], aliases: [], tags: [], intro: [], category: "" };
      byTitle.set(title, meta);
    }
    if (r.section && !meta.works.includes(r.section)) meta.works.push(r.section);
    for (const a of (r.alias || "").split(/[，,、]/).map((s) => s.trim()).filter(Boolean)) if (!meta.aliases.includes(a)) meta.aliases.push(a);
    if (r.tag && !meta.tags.includes(r.tag)) meta.tags.push(r.tag);
    if (r.intro && !meta.intro.includes(r.intro)) meta.intro.push(r.intro);
    if (!meta.category && r.category) meta.category = r.category;
  }

  // 查重定向（因幡天为 → 因幡帝 等）
  const titles = [...byTitle.keys()];
  const redirects: Record<string, string> = {};
  for (let i = 0; i < titles.length; i += 40) {
    const json = await api({ action: "query", titles: titles.slice(i, i + 40).join("|"), redirects: "1" }, signal);
    for (const n of json?.query?.normalized ?? []) redirects[n.from] = n.to;
    for (const r of json?.query?.redirects ?? []) redirects[r.from] = r.to;
  }
  const out = new Map<string, ListMeta>();
  for (const [title, meta] of byTitle) {
    const actual = redirects[title] ?? title;
    // 「蓬莱人形#封面角色」这类小节锚点不是独立词条，归到所属页面
    if (actual.includes("#")) continue;
    if (out.has(actual)) {
      const old = out.get(actual)!;
      old.works = [...new Set([...old.works, ...meta.works])];
      old.aliases = [...new Set([...old.aliases, ...meta.aliases])];
      old.tags = [...new Set([...old.tags, ...meta.tags])];
      old.intro = [...new Set([...old.intro, ...meta.intro])];
    } else {
      out.set(actual, { ...meta, title: actual });
    }
  }
  return out;
}

/* ────────────────────────── 修订号与页面 ────────────────────────── */

export async function fetchRevids(titles: string[], signal?: AbortSignal): Promise<Map<string, { revid: number; time: string }>> {
  const out = new Map<string, { revid: number; time: string }>();
  for (let i = 0; i < titles.length; i += 40) {
    const batch = titles.slice(i, i + 40);
    const json = await api({ action: "query", prop: "revisions", rvprop: "ids|timestamp", rvslots: "main", titles: batch.join("|"), redirects: "1" }, signal);
    const byTitle = new Map<string, { revid: number; time: string }>();
    for (const p of json?.query?.pages ?? []) {
      const r = p?.revisions?.[0];
      if (r) byTitle.set(p.title, { revid: r.revid, time: r.timestamp });
    }
    const alias: Record<string, string> = {};
    for (const n of json?.query?.normalized ?? []) alias[n.from] = n.to;
    for (const r of json?.query?.redirects ?? []) alias[r.from] = r.to;
    for (const t of batch) {
      const actual = alias[t] ?? t;
      const hit = byTitle.get(actual) ?? byTitle.get(t);
      if (hit) out.set(actual, hit);
    }
    if (i + 40 < titles.length) await sleep(250);
  }
  return out;
}

export async function fetchPageHtml(title: string, signal?: AbortSignal): Promise<{ title: string; html: string; revid?: number }> {
  const json = await api({ action: "parse", page: title, prop: "text", disablelimitreport: "1", redirects: "1" }, signal);
  return { title: json?.parse?.title ?? title, html: String(json?.parse?.text ?? ""), revid: json?.parse?.revid };
}

/* ────────────────────────── HTML 清洗与解析 ────────────────────────── */

const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–", hellip: "…",
  ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’", middot: "·", times: "×", copy: "©",
};

export function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&([a-z]+);/gi, (m, n: string) => NAMED[n.toLowerCase()] ?? m);
}

/** HTML → 纯文本：去掉注音、引用上标、编辑链接、灰色来源括注。 */
export function stripHtml(html: string): string {
  let s = String(html)
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<rt[\s\S]*?<\/rt>/gi, "")
    .replace(/<rp[\s\S]*?<\/rp>/gi, "")
    .replace(/<sup[^>]*>[\s\S]*?<\/sup>/gi, "")
    .replace(/<span[^>]*class="[^"]*mw-editsection[^"]*"[^>]*>[\s\S]*?<\/span>\s*(?=<|$)/gi, "")
    .replace(/<span[^>]*style="[^"]*color:\s*#808080[^"]*"[^>]*>[\s\S]*?<\/span>/gi, "");
  s = s.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n");
  s = s.replace(/<[^>]+>/g, "");
  s = decodeEntities(s);
  s = s.replace(/\[\s*编辑\s*\]/g, "");
  return s;
}

export function tidyText(text: string, dropUnpunctuatedShortLines = false): string {
  let s = String(text).replace(/\u00a0/g, " ").replace(/[ \t]+/g, " ");
  s = s.replace(/ ?\n ?/g, "\n").replace(/\n{2,}/g, "\n");
  const lines = s.split("\n").map((l) => l.trim()).filter((l, i, a) => l && l !== a[i - 1]);
  const kept = dropUnpunctuatedShortLines ? lines.filter((l) => !(l.length <= 14 && !/[，。；：、]/.test(l))) : lines;
  return kept.join("\n").trim();
}

/** 删除指定 class 的 div/figure/table 块（按标签嵌套深度配对）。 */
export function dropBlocks(html: string, classPattern: string): string {
  let out = html;
  const re = new RegExp(`<(div|figure|table)\\b[^>]*class="[^"]*(?:${classPattern})[^"]*"[^>]*>`, "i");
  for (let guard = 0; guard < 500; guard++) {
    const m = re.exec(out);
    if (!m) break;
    const tag = m[1].toLowerCase();
    const start = m.index;
    const token = new RegExp(`<\\/?${tag}\\b[^>]*>`, "gi");
    token.lastIndex = start;
    let depth = 0;
    let end = -1;
    let t: RegExpExecArray | null;
    while ((t = token.exec(out))) {
      if (t[0][1] === "/") depth--;
      else depth++;
      if (depth === 0) {
        end = t.index + t[0].length;
        break;
      }
    }
    if (end < 0) break;
    out = out.slice(0, start) + out.slice(end);
  }
  return out;
}

/** 取标题为 title 的章节正文：从该标题的 </hN> 到下一个同级或更高级标题之前。 */
export function sectionHtml(html: string, title: string): string | null {
  const key = `<span class="mw-headline" id="${title}"`;
  const spanAt = html.indexOf(key);
  if (spanAt < 0) return null;
  const hAt = html.lastIndexOf("<h", spanAt);
  if (hAt < 0) return null;
  const hm = /^<h([2-5])\b/.exec(html.slice(hAt, hAt + 6));
  if (!hm) return null;
  const level = Number(hm[1]);
  const closeAt = html.indexOf(`</h${level}>`, spanAt);
  if (closeAt < 0) return null;
  const rest = html.slice(closeAt + 4);
  const next = new RegExp(`<h([1-${level}])\\b`).exec(rest);
  return next ? rest.slice(0, next.index) : rest;
}

/** 解析信息框表格（table.wikitable）的「字段 → 值」。 */
export function parseInfobox(html: string): Record<string, string> {
  const i = html.indexOf('<table class="wikitable"');
  if (i < 0) return {};
  const j = html.indexOf("</table>", i);
  if (j < 0) return {};
  const table = html.slice(i, j);
  const fields: Record<string, string> = {};
  for (const tr of table.split(/<tr[^>]*>/i).slice(1)) {
    const cells = [...tr.matchAll(/<t([dh])[^>]*>([\s\S]*?)<\/t\1>/gi)].map((x) => x[2]);
    if (cells.length < 2) continue;
    const key = tidyText(stripHtml(cells[0])).replace(/\s+/g, "");
    const value = tidyText(stripHtml(cells[1]));
    if (key && value && !(key in fields)) fields[key] = value;
  }
  return fields;
}

/* ────────────────────────── 页面 → 人物条目 ────────────────────────── */

export type ParsedCharacter = Omit<Character, "origin" | "createdAt" | "updatedAt" | "drawPrompt" | "note" | "tags" | "aliases"> & {
  aliases: string[];
  tags: string[];
};

export function parseCharacterPage(html: string, meta: ListMeta, revid?: number, revTime?: string): ParsedCharacter {
  const fields = parseInfobox(html);
  const rawName = (fields["人物名"] || meta.title).replace(/([\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/g, "$1");
  const title = meta.title;
  const name = title !== rawName && /（[^（）]+）$/.test(title) ? title : rawName;
  const nameJa = (fields["日文名"] || "").replace(/([^\x00-\x7f])\s+(?=[^\x00-\x7f])/g, "$1");
  const nameEn = (fields["英文名"] || "")
    .split(/[，,、;；]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const other = [fields["其他译名"], fields["别名"], fields["日文别名"], fields["英文别名"]].filter(Boolean).join("，");

  const aliases: string[] = [];
  const pushAlias = (a: string) => {
    const s = String(a ?? "").trim();
    if (s && s !== name && !aliases.includes(s)) aliases.push(s);
  };
  for (const a of meta.aliases) pushAlias(a);
  if (rawName !== name) pushAlias(rawName);
  for (const a of other.split(/[，,、;；\/]/)) pushAlias(a);
  for (const a of nameEn) pushAlias(a);

  let officialNote = "";
  let intro = "";
  const dm = /<div class="disambig-description"[^>]*>([\s\S]*?)<\/div>/.exec(html);
  if (dm) {
    const t = tidyText(stripHtml(dm[1])).replace(/\s+/g, " ");
    const k = t.indexOf(" - ");
    if (k > 0) {
      officialNote = t.slice(0, k).replace(name, "").trim();
      intro = t.slice(k + 3).trim();
    } else intro = t;
  }

  // 角色介绍首段：「首次登场于 X」「初登场作品为 X」
  let firstFromIntro = "";
  const introBody = sectionHtml(html, "角色介绍");
  if (introBody) {
    const pm = /<p>([\s\S]*?)<\/p>/.exec(introBody);
    if (pm) {
      const t = tidyText(stripHtml(pm[1])).replace(/\n/g, "");
      const fm = /(?:首次登场|初登场)(?:作品)?(?:于|为|是)\s*([^\s，。；、]+)/.exec(t);
      if (fm) firstFromIntro = fm[1];
    }
  }

  // 外貌特征
  let appearance = "";
  let appearanceSource = "none";
  const appearanceBody = sectionHtml(html, "外貌特征");
  if (appearanceBody) {
    let body = dropBlocks(appearanceBody, "gallery|thumb|noprint|navbox|toc|ambox|mbox");
    body = body.replace(/<figure[\s\S]*?<\/figure>/gi, "");
    body = stripHtml(body);
    const t = tidyText(body, true);
    if (t.length >= 20) {
      appearance = t.slice(0, MAX_APPEARANCE);
      appearanceSource = "外貌特征";
    }
  }
  if (!appearance && introBody) {
    const pm = /<p>([\s\S]*?)<\/p>/.exec(introBody);
    if (pm) {
      const t = tidyText(stripHtml(pm[1])).replace(/\n/g, "");
      if (t.length >= 20) {
        appearance = t.slice(0, 1200);
        appearanceSource = "角色介绍";
      }
    }
  }
  if (!appearance && intro && intro.length >= 12 && !/^(旧作|新作)?官方角色$|^官方专辑$/.test(intro)) {
    appearance = intro;
    appearanceSource = "简介";
  }

  const ability = (fields["能力"] || "").replace(/\n+/g, "；").replace(/；?（[^（）]*）\s*$/, "").trim();
  const works = [...meta.works];
  const firstAppearance = firstFromIntro || works.find((w) => w !== "主角二人组") || works[0] || "";

  return {
    id: title,
    name,
    nameJa,
    nameEn,
    aliases,
    race: (fields["种族"] || "").replace(/\s*\n+\s*/g, "、"),
    job: fields["职业"] || "",
    ability,
    epithet: meta.intro[0] ?? "",
    intro,
    officialNote,
    appearance,
    appearanceBrief: briefOf(appearance),
    appearanceSource,
    works,
    firstAppearance,
    category: meta.category,
    tags: [...meta.tags],
    sourceUrl: "https://thwiki.cc/" + encodeURIComponent(title),
    wikiRevId: revid,
    wikiUpdatedAt: revTime ?? "",
  };
}

/* ────────────────────────── 同步 ────────────────────────── */

export type SyncProgress = {
  running: boolean;
  phase: "idle" | "list" | "pages" | "save" | "done" | "error";
  done: number;
  total: number;
  title: string;
  message: string;
  updated: number;
  added: number;
  skipped: number;
  failed: { title: string; error: string }[];
  startedAt: string;
  finishedAt: string;
};

export function emptyProgress(): SyncProgress {
  return { running: false, phase: "idle", done: 0, total: 0, title: "", message: "", updated: 0, added: 0, skipped: 0, failed: [], startedAt: "", finishedAt: "" };
}

/** 从 THBWiki 增量同步：列表数据页 → 修订号比对 → 只抓变更条目 → 写库。用户字段（drawPrompt/note/别名/标签）不丢。 */
export async function syncFromWiki(
  store: CharacterStore,
  options: { force?: boolean; signal?: AbortSignal; onProgress?: (p: SyncProgress) => void; delayMs?: number } = {},
): Promise<SyncProgress> {
  const { force = false, signal, onProgress, delayMs = 220 } = options;
  const started = Date.now();
  const p: SyncProgress = { ...emptyProgress(), running: true, phase: "list", startedAt: new Date(started).toISOString(), message: "读取 THBWiki 官方角色列表…" };
  const report = () => onProgress?.({ ...p, failed: [...p.failed] });
  report();

  try {
    const rows = await fetchListRows(signal);
    const metaMap = await resolveList(rows, signal);
    const titles = [...metaMap.keys()];
    p.total = titles.length;
    p.message = `列表共 ${titles.length} 位角色，比对修订号…`;
    report();

    p.phase = "pages";
    const revids = await fetchRevids(titles, signal);

    let sinceSave = 0;
    for (let i = 0; i < titles.length; i++) {
      if (signal?.aborted) throw new Error("同步已取消");
      const title = titles[i];
      const meta = metaMap.get(title)!;
      const existing = store.get(title);
      const remote = revids.get(title);
      p.done = i + 1;
      p.title = title;
      if (!force && existing?.wikiRevId && remote?.revid === existing.wikiRevId) {
        p.skipped++;
        continue;
      }
      try {
        const page = await fetchPageHtml(title, signal);
        const parsed = parseCharacterPage(page.html, meta, page.revid ?? remote?.revid, remote?.time);
        // 「蓬莱人形」这类音乐专辑在 THBWiki 列表里但并不是人物，跳过不收
        if (/^官方专辑$/.test(parsed.intro) || /^官方专辑$/.test(parsed.officialNote)) {
          p.skipped++;
          continue;
        }
        const { created } = store.applyWiki({
          ...parsed,
          id: page.title || title,
          tags: parsed.tags,
          drawPrompt: "",
          note: "",
          origin: "thwiki",
          createdAt: "",
          updatedAt: "",
        });
        if (created) p.added++;
        else p.updated++;
        sinceSave++;
        if (sinceSave >= 12) {
          sinceSave = 0;
          p.phase = "save";
          await store.save();
          p.phase = "pages";
        }
      } catch (error) {
        if (signal?.aborted) throw error;
        p.failed.push({ title, error: error instanceof Error ? error.message : String(error) });
      }
      p.message = `已处理 ${p.done}/${p.total}：${title}`;
      report();
      if (delayMs) await sleep(delayMs);
    }

    p.phase = "save";
    p.message = "写入人物库…";
    report();
    await store.save();
    p.running = false;
    p.phase = "done";
    p.finishedAt = new Date().toISOString();
    p.message = `同步完成：新增 ${p.added}、更新 ${p.updated}、跳过 ${p.skipped}、失败 ${p.failed.length}`;
    await store.recordSync({
      at: p.finishedAt,
      total: p.total,
      updated: p.updated,
      added: p.added,
      skipped: p.skipped,
      failed: p.failed,
      durationMs: Date.now() - started,
    });
    report();
    return p;
  } catch (error) {
    p.running = false;
    p.phase = "error";
    p.finishedAt = new Date().toISOString();
    p.message = "同步失败：" + (error instanceof Error ? error.message : String(error));
    report();
    throw error;
  }
}
