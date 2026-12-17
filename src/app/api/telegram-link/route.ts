import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { confirmTelegramLink, sendTelegram, startTelegramLink } from "@/lib/telegram";

const BATCHES = ["batch1", "batch2", "batch3", "batch4", "batch5", "batch6", "batch7", "batch8", "batch9", "batch10"] as const;

// 以前寄信沒送達的加碼價也會被記成已通知，所以連結成功時先把目前已到價的整理成一則補發
async function reachedBatchSummary(userId: string): Promise<string> {
  const entries = await prisma.investmentStrategyEntry.findMany({
    where: { userId, currentPrice: { not: null }, stockCode: { not: null } },
    orderBy: { order: "asc" },
  });
  const lines = entries.flatMap((e) => {
    const reached = BATCHES.flatMap((f, i) => (e[f] != null && e.currentPrice! <= e[f]! ? [`第${i + 1}次 ${e[f]}`] : []));
    return reached.length > 0 ? [`${e.stockName || e.stockCode}（${e.stockCode}）現價 ${e.currentPrice}：${reached.join("、")}`] : [];
  });
  return lines.length > 0 ? `\n\n目前已到加碼價的有：\n${lines.join("\n")}` : "";
}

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
    const sent = await sendTelegram(session.user.id, `MoneyFlow 已連結成功，之後到價會在這裡通知你。${await reachedBatchSummary(session.user.id)}`);
    if (!sent.ok) return NextResponse.json({ error: sent.error }, { status: 502 });
    return NextResponse.json({ ok: true });
  }
  if (action === "test") {
    const sent = await sendTelegram(session.user.id, "這是 MoneyFlow 的測試通知，收到代表設定正確。");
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
