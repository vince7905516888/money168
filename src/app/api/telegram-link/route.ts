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
    prisma.telegramLink.findUnique({ where: { userId: session.user.id }, select: { chatId: true } }),
  ]);
  return NextResponse.json({ configured: !!setting, linked: !!link?.chatId });
}

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: "未登入" }, { status: 401 });
  const { action } = await req.json().catch(() => ({ action: undefined }));

  if (action === "start") {
    const started = await startTelegramLink(session.user.id);
    if (!started) return NextResponse.json({ error: "後台還沒設定 Telegram 機器人" }, { status: 400 });
    return NextResponse.json(started);
  }
  if (action === "confirm") {
    const linked = await confirmTelegramLink(session.user.id);
    if (!linked.ok) return NextResponse.json({ error: linked.error }, { status: 400 });
    const sent = await sendTelegram(session.user.id, `MoneyFlow 已連結成功，之後到價會在這裡通知你。\n\n${await buildBatchSummary(session.user.id)}`);
    if (!sent.ok) return NextResponse.json({ error: sent.error }, { status: 502 });
    return NextResponse.json({ ok: true });
  }
  if (action === "test") {
    const sent = await sendTelegram(session.user.id, "這是 MoneyFlow 的測試通知，收到代表設定正確。");
    if (!sent.ok) return NextResponse.json({ error: sent.error }, { status: 502 });
    return NextResponse.json({ ok: true });
  }
  if (action === "summary") {
    const sent = await sendTelegram(session.user.id, await buildBatchSummary(session.user.id));
    if (!sent.ok) return NextResponse.json({ error: sent.error }, { status: 502 });
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: "不支援的操作" }, { status: 400 });
}

export async function DELETE() {
  const session = await auth();
  if (!session) return NextResponse.json({ error: "未登入" }, { status: 401 });
  await prisma.telegramLink.deleteMany({ where: { userId: session.user.id } });
  return NextResponse.json({ ok: true });
}
