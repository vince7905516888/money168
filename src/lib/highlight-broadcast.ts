import { prisma } from "@/lib/prisma";
import { getVisiblePageKeys } from "@/lib/permissions";
import { sendTelegram } from "@/lib/telegram";
import { pushLine } from "@/lib/line";
import { toLineBrief } from "@/lib/line-brief";

// 影片重點是 markdown 寫法，轉成 Telegram HTML：**粗體** 照樣粗體，其他符號整理掉
export function toTelegramHtml(markdown: string): string {
  return markdown
    .replace(/\r\n/g, "\n")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/^\s*-{3,}\s*$/gm, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^(\s*)[*-]\s+/gm, "$1・")
    .replace(/\*\*([^*\n]+?)\*\*/g, "<b>$1</b>")
    .replace(/\*\*/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function formatHighlight(h: { date: Date; title: string | null; content: string; url: string | null }): string {
  const day = h.date.toISOString().slice(5, 10).replace("-", "/");
  return [`**股市要點｜${day}${h.title ? ` ${h.title}` : ""}**`, h.content, h.url].filter(Boolean).join("\n\n");
}

const canSeeHighlights = async (user: { id: string; role: string; isActive: boolean }) =>
  user.isActive && (await getVisiblePageKeys(user.id, user.role)).includes("market.stock-highlights");

async function broadcastLine(markdown: string, digest: boolean): Promise<void> {
  const wanted = digest ? ["DIGEST", "ALL"] : ["ALL"];
  const links = await prisma.lineLink.findMany({
    where: { OR: [{ lineUserId: { not: null }, highlightsPrivate: { in: wanted } }, { groupId: { not: null }, highlightsGroup: { in: wanted } }] },
    include: { user: { select: { id: true, role: true, isActive: true } } },
  });
  const domain = process.env.RAILWAY_PUBLIC_DOMAIN;
  const brief = toLineBrief(markdown, domain ? `https://${domain}/market/stock-highlights` : undefined);
  const sent = new Set<string>(); // 同一個群組或同一個 LINE 帳號只推一次
  for (const link of links) {
    if (!(await canSeeHighlights(link.user))) continue;
    const targets = [
      ...(link.lineUserId && wanted.includes(link.highlightsPrivate) ? [link.lineUserId] : []),
      ...(link.groupId && wanted.includes(link.highlightsGroup) ? [link.groupId] : []),
    ];
    for (const to of targets) {
      if (sent.has(to)) continue;
      sent.add(to);
      const res = await pushLine(to, brief);
      if (!res.ok) console.error("[highlight] LINE 推送失敗:", res.error);
    }
  }
}

// 把新增的股市要點傳給有開啟同步的會員；看不到「股市要點」頁的會員不傳。text 是 markdown 寫法。
// digest 表示這則是每晚的分析師總整理：LINE 推送要計費，預設只推總整理
export async function broadcastHighlight(markdown: string, opts: { digest?: boolean } = {}): Promise<void> {
  await broadcastLine(markdown, !!opts.digest).catch((e) => console.error("[highlight] LINE 推送失敗:", e));
  const text = toTelegramHtml(markdown);
  const links = await prisma.telegramLink.findMany({
    where: { OR: [{ chatId: { not: null }, highlightsPrivate: true }, { groupChatId: { not: null }, highlightsGroup: true }] },
    include: { user: { select: { role: true, isActive: true } } },
  });
  const sentGroups = new Set<string>(); // 多位會員連到同一個群組時只傳一次
  for (const link of links) {
    if (!link.user.isActive) continue;
    const pages = await getVisiblePageKeys(link.userId, link.user.role);
    if (!pages.includes("market.stock-highlights")) continue;
    if (link.chatId && link.highlightsPrivate) {
      const res = await sendTelegram(link.userId, text, "private", true);
      if (!res.ok) console.error("[highlight] 私人對話傳送失敗:", res.error);
    }
    if (link.groupChatId && link.highlightsGroup && !sentGroups.has(link.groupChatId)) {
      sentGroups.add(link.groupChatId);
      const res = await sendTelegram(link.userId, text, "group", true);
      if (!res.ok) console.error("[highlight] 群組傳送失敗:", res.error);
    }
  }
}
