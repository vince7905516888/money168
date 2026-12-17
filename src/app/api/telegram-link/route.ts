import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { confirmTelegramLink, sendTelegram, startTelegramLink } from "@/lib/telegram";
import { buildBatchSummary } from "@/lib/batch-summary";

export async function GET() {
  const session = await auth();
  if (!session) return NextResponse.json({ error: "未登入" }, { status: 401 });
  const [setting, link] = await Promise.all([
    prisma.telegramSetting.findFirst({ select: { id: true } }),
    prisma.telegramLink.findUnique({ where: { userId: session.user.id }, select: { chatId: true, groupChatId: true, groupTitle: true, highlightsPrivate: true, highlightsGroup: true } }),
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
  const session = await auth();
  if (!session) return NextResponse.json({ error: "未登入" }, { status: 401 });
  const { action } = await req.json().catch(() => ({ action: undefined }));

  if (action === "start") {
    const started = await startTelegramLink(session.user.id, "private");
    if (!started) return NextResponse.json({ error: "後台還沒設定 Telegram 機器人" }, { status: 400 });
    return NextResponse.json(started);
  }
  if (action === "confirm") {
    const linked = await confirmTelegramLink(session.user.id, "private");
    if (!linked.ok) return NextResponse.json({ error: linked.error }, { status: 400 });
    return NextResponse.json({ ok: true });
  }
  if (action === "test") {
    const sent = await sendTelegram(session.user.id, "這是 MoneyFlow 的測試通知，收到代表設定正確。");
    if (!sent.ok) return NextResponse.json({ error: sent.error }, { status: 502 });
    return NextResponse.json({ ok: true });
  }
  if (action === "groupStart") {
    const started = await startTelegramLink(session.user.id, "group");
    if (!started) return NextResponse.json({ error: "後台還沒設定 Telegram 機器人" }, { status: 400 });
    return NextResponse.json(started);
  }
  if (action === "groupConfirm" || action === "groupTest") {
    if (action === "groupConfirm") {
      const linked = await confirmTelegramLink(session.user.id, "group");
      if (!linked.ok) return NextResponse.json({ error: linked.error }, { status: 400 });
    }
    if (action === "groupTest") {
      const sent = await sendTelegram(session.user.id, "這是 MoneyFlow 的群組測試通知。", "group");
      if (!sent.ok) return NextResponse.json({ error: sent.error }, { status: 502 });
    }
    const link = await prisma.telegramLink.findUnique({ where: { userId: session.user.id }, select: { groupTitle: true } });
    return NextResponse.json({ ok: true, group: link?.groupTitle || "群組" });
  }
  if (action === "summary") {
    const sent = await sendTelegram(session.user.id, await buildBatchSummary(session.user.id));
    if (!sent.ok) return NextResponse.json({ error: sent.error }, { status: 502 });
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: "不支援的操作" }, { status: 400 });
}

// 股市要點要同步到哪裡
export async function PATCH(req: NextRequest) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: "未登入" }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const data: { highlightsPrivate?: boolean; highlightsGroup?: boolean } = {};
  if (typeof body.highlightsPrivate === "boolean") data.highlightsPrivate = body.highlightsPrivate;
  if (typeof body.highlightsGroup === "boolean") data.highlightsGroup = body.highlightsGroup;
  const { count } = await prisma.telegramLink.updateMany({ where: { userId: session.user.id }, data });
  if (count === 0) return NextResponse.json({ error: "請先連結 Telegram" }, { status: 400 });
  return NextResponse.json({ ok: true });
}

// ?target=group 只取消群組，否則只取消私人對話，兩邊互不影響
export async function DELETE(req: NextRequest) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: "未登入" }, { status: 401 });
  await prisma.telegramLink.updateMany({
    where: { userId: session.user.id },
    data: req.nextUrl.searchParams.get("target") === "group"
      ? { groupChatId: null, groupTitle: null, groupCode: null }
      : { chatId: null, code: null },
  });
  return NextResponse.json({ ok: true });
}
