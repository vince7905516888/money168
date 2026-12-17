import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getStockDirectory } from "@/lib/tw-stock-directory";
import { collectAnalystStocks } from "@/lib/analyst-stocks";

const DAYS = 7;

// 分析師推薦名單：最近 7 天影片重點提到的股票
export async function GET() {
  const session = await auth();
  if (!session) return NextResponse.json({ error: "未登入" }, { status: 401 });

  const today = new Date(new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" }));
  const since = new Date(today.getTime() - (DAYS - 1) * 24 * 60 * 60 * 1000);
  const [highlights, directory] = await Promise.all([
    prisma.videoHighlight.findMany({ where: { date: { gte: since }, digestDay: null }, orderBy: [{ date: "desc" }, { createdAt: "desc" }] }),
    getStockDirectory().catch(() => []),
  ]);
  return NextResponse.json({ days: DAYS, stocks: collectAnalystStocks(highlights, directory) });
}
