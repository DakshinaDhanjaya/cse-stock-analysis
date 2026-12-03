import crypto from 'crypto';
import { listAnnouncementsBySymbol, upsertAnnouncementsBulk } from '../db/announcements.js';
import type { AnnouncementCategory, AnnouncementRecord } from '../types.js';
import { classifyAnnouncementsWithGemini } from './ai.js';
import { getFinancialAnnouncementsRaw } from './cseClient.js';
import { canonicalizeSymbol } from './symbols.js';

function heuristicCategory(title: string): AnnouncementCategory {
  const lower = title.toLowerCase();
  if (lower.includes('going concern') || lower.includes('qualified opinion') || lower.includes('emphasis of matter')) {
    return 'going_concern';
  }
  if (lower.includes('profit warning') || lower.includes('loss warning')) {
    return 'profit_warning';
  }
  if (lower.includes('rights issue')) {
    return 'rights_issue';
  }
  if (lower.includes('dividend')) {
    return 'dividend';
  }
  if (lower.includes('merger') || lower.includes('acquisition') || lower.includes('amalgamation')) {
    return 'mergers_acquisition';
  }
  return 'neutral';
}

export async function syncAndClassifyAnnouncements(symbol: string): Promise<AnnouncementRecord[]> {
  const cleanSymbol = canonicalizeSymbol(symbol);
  let raw: any;
  try {
    raw = await getFinancialAnnouncementsRaw(cleanSymbol);
  } catch {
    return listAnnouncementsBySymbol(cleanSymbol);
  }

  const items: any[] = Array.isArray(raw?.reqFinancialFilings)
    ? raw.reqFinancialFilings
    : Array.isArray(raw)
      ? raw
      : [];

  if (items.length === 0) {
    return listAnnouncementsBySymbol(cleanSymbol);
  }

  const existing = await listAnnouncementsBySymbol(cleanSymbol);
  const existingMap = new Map(existing.map((a) => [a.id, a]));

  const normalized = items.slice(0, 15).map((a: any) => {
    const title = String(a?.heading || a?.title || a?.subject || 'Filing').trim();
    const publishedAt = String(a?.broadcastDate || a?.date || new Date().toISOString().slice(0, 10));
    const hash = crypto
      .createHash('sha1')
      .update(`${cleanSymbol}:${publishedAt}:${title}`)
      .digest('hex');
    return {
      id: hash,
      symbol: cleanSymbol,
      published_at: publishedAt,
      title,
      raw_json: JSON.stringify(a),
    };
  });

  const needsClassification = normalized.filter((n) => !existingMap.has(n.id));
  const aiCategories = await classifyAnnouncementsWithGemini(
    needsClassification.map((n) => ({ id: n.id, title: n.title }))
  );

  const records: AnnouncementRecord[] = normalized.map((n) => ({
    ...n,
    category:
      aiCategories.get(n.id) ??
      existingMap.get(n.id)?.category ??
      heuristicCategory(n.title),
  }));

  await upsertAnnouncementsBulk(records);
  return listAnnouncementsBySymbol(cleanSymbol);
}
