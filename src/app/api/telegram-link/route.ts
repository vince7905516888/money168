import { NextRequest, NextResponse } from "next/server";
import { actingUserId } from "@/lib/acting-user";
import { prisma } from "@/lib/prisma";
import { confirmTelegramLink, sendTelegram, startTelegramLink } from "@/lib/telegram";
import { buildBatchSummary } from "@/lib/batch-summary";

export async function GET(req: NextRequest) {
  const acting = await actingUserId(req);
  if ("response" in acting) return acting.response;
  const userId = acting.userId;
  const [setting, link] = await Promise.all([
    prisma.telegramSetting.findFirst({ select: { id: true } }),
    prisma.telegramLink.findUnique({ where: { userId: userId }, select: { chatId: true, groupChatId: true, groupTitle: true, highlightsPrivate: true, highlightsGroup: true } }),
  ]);
  return NextResponse.json({
    configured: !!setting,
    linked: !!link?.chatId,
    group: link?.groupChatId ? link.groupTitle || "群組" : null,
    highlightsPrivate: link?.highlightsPrivate ?? true,
    highlightsGroup: link?.highlightsGroup ?? false,
  });
}

export async function POST(req: NextRequest) {
  const acting = await actingUserId(req);
  if ("response" in acting) return acting.response;
  const userId = acting.userId;
  const { action } = await req.json().catch(() => ({ action: undefined }));

  if (action === "start") {
    const started = await startTelegramLink(userId, "private");
    if (!started) return NextResponse.json({ error: "後台還沒設定 Telegram 機器人" }, { status: 400 });
    return NextResponse.json(started);
  }
  if (action === "confirm") {
    const linked = await confirmTelegramLink(userId, "private");
    if (!linked.ok) return NextResponse.json({ error: linked.error }, { status: 400 });
    return NextResponse.json({ ok: true });
  }
  if (action === "test") {
    const sent = await sendTelegram(userId, "這是 MoneyFlow 的測試通知，收到代表設定正確。");
    if (!sent.ok) return NextResponse.json({ error: sent.error }, { status: 502 });
    return NextResponse.json({ ok: true });
  }
  if (action === "groupStart") {
    const started = await startTelegramLink(userId, "group");
    if (!started) return NextResponse.json({ error: "後台還沒設定 Telegram 機器人" }, { status: 400 });
    return NextResponse.json(started);
  }
  if (action === "groupConfirm" || action === "groupTest") {
    if (action === "groupConfirm") {
      const linked = await confirmTelegramLink(userId, "group");
      if (!linked.ok) return NextResponse.json({ error: linked.error }, { status: 400 });
    }
    if (action === "groupTest") {
      const sent = await sendTelegram(userId, "這是 MoneyFlow 的群組測試通知。", "group");
      if (!sent.ok) return NextResponse.json({ error: sent.error }, { status: 502 });
    }
    const link = await prisma.telegramLink.findUnique({ where: { userId: userId }, select: { groupTitle: true } });
    return NextResponse.json({ ok: true, group: link?.groupTitle || "群組" });
  }
  if (action === "summary") {
    const sent = await sendTelegram(userId, await buildBatchSummary(userId));
    if (!sent.ok) return NextResponse.json({ error: sent.error }, { status: 502 });
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: "不支援的操作" }, { status: 400 });
}

// 股市要點要同步到哪裡
export async function PATCH(req: NextRequest) {
  const acting = await actingUserId(req);
  if ("response" in acting) return acting.response;
  const userId = acting.userId;
  const body = await req.json().catch(() => ({}));
  const data: { highlightsPrivate?: boolean; highlightsGroup?: boolean } = {};
  if (typeof body.highlightsPrivate === "boolean") data.highlightsPrivate = body.highlightsPrivate;
  if (typeof body.highlightsGroup === "boolean") data.highlightsGroup = body.highlightsGroup;
  const { count } = await prisma.telegramLink.updateMany({ where: { userId: userId }, data });
  if (count === 0) return NextResponse.json({ error: "請先連結 Telegram" }, { status: 400 });
  return NextResponse.json({ ok: true });
}

// ?target=group 只取消群組，否則只取消私人對話，兩邊互不影響
export async function DELETE(req: NextRequest) {
  const acting = await actingUserId(req);
  if ("response" in acting) return acting.response;
  const userId = acting.userId;
  await prisma.telegramLink.updateMany({
    where: { userId: userId },
    data: req.nextUrl.searchParams.get("target") === "group"
      ? { groupChatId: null, groupTitle: null, groupCode: null }
      : { chatId: null, code: null },
  });
  return NextResponse.json({ ok: true });
}
