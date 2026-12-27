/** 东方人物库的数据结构定义。 */

export type CharacterOrigin = "thwiki" | "user";

export interface Character {
  /** 唯一 ID。THBWiki 同步的人物用词条名（如「博丽灵梦」），自建人物默认用名字。 */
  id: string;
  name: string;
  nameJa?: string;
  /** 英文名，可能有多个拼写，第一个最常用。 */
  nameEn?: string[];
  aliases: string[];
  race?: string;
  job?: string;
  ability?: string;
  /** 称号 / 一句话身份，来自 THBWiki 角色列表数据页。 */
  epithet?: string;
  /** 一句话简介，来自词条消歧义描述。 */
  intro?: string;
  /** 如「官方角色，新作」「旧作角色」。 */
  officialNote?: string;
  /** 外貌特征全文（已清洗 wiki 标记）。 */
  appearance: string;
  /** 外貌特征节选（约 560 字以内），给画图提示用。 */
  appearanceBrief: string;
  /** 外貌文本来源：外貌特征 / 角色介绍 / 简介 / none / user。 */
  appearanceSource: string;
  /** 官方作品里登场的作品列表。 */
  works: string[];
  firstAppearance?: string;
  category?: string;
  tags: string[];
  /** 画图提示词（英文 tag 风格），用户或 AI 可补充；同步不覆盖。 */
  drawPrompt?: string;
  note?: string;
  origin: CharacterOrigin;
  sourceUrl?: string;
  wikiRevId?: number;
  wikiUpdatedAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface CharacterDb {
  version: number;
  source: string;
  updatedAt: string;
  count: number;
  characters: Character[];
}

export interface SyncResult {
  at: string;
  total: number;
  updated: number;
  added: number;
  skipped: number;
  failed: { title: string; error: string }[];
  durationMs: number;
}

export interface SyncMeta {
  lastSync?: SyncResult;
  /** 首次导入（打包数据）的时间。 */
  importedAt?: string;
  /** 首次导入的来源说明。 */
  importedFrom?: string;
}
