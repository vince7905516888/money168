import { NextRequest, NextResponse } from "next/server";
import { actingUserId } from "@/lib/acting-user";
import { prisma } from "@/lib/prisma";
import { lookupStockName } from "@/lib/tw-stock-directory";
import { fetchAlertPrices } from "@/lib/price-alert-check";

const MAX_ALERTS = 100;

export async function GET(req: NextRequest) {
  const acting = await actingUserId(req);
  if ("response" in acting) return acting.response;
  const userId = acting.userId;
  const alerts = await prisma.priceAlert.findMany({ where: { userId: userId }, orderBy: { createdAt: "desc" } });
  return NextResponse.json(alerts);
}

export async function POST(req: NextRequest) {
  const acting = await actingUserId(req);
  if ("response" in acting) return acting.response;
  const userId = acting.userId;

  const body = await req.json().catch(() => ({}));
  const assetType = body.assetType === "USSTOCK" ? "USSTOCK" : "STOCK";
  const code = String(body.code ?? "").trim().toUpperCase();
  const price = Number(body.price);
  if (!/^[A-Z0-9.-]{1,12}$/.test(code)) return NextResponse.json({ error: "請填寫股票代碼" }, { status: 400 });
  if (!Number.isFinite(price) || price <= 0) return NextResponse.json({ error: "請填寫提醒價格" }, { status: 400 });
  if ((await prisma.priceAlert.count({ where: { userId: userId } })) >= MAX_ALERTS) {
    return NextResponse.json({ error: `提醒最多 ${MAX_ALERTS} 筆，請先刪除不用的` }, { status: 400 });
  }

  const [officialName, prices] = await Promise.all([
    assetType === "STOCK" ? lookupStockName(code).catch(() => null) : null,
    fetchAlertPrices([{ assetType, code }]).catch(() => new Map<string, number>()),
  ]);
  const lastPrice = prices.get(`${assetType}:${code}`) ?? null;
  // 查不到名稱也抓不到股價的代碼永遠不會觸發，直接擋下來
  if (!officialName && lastPrice == null) {
    return NextResponse.json({ error: `查不到 ${code} 的股價，請確認市場與代碼` }, { status: 400 });
  }

  const alert = await prisma.priceAlert.create({
    data: {
      userId: userId,
      assetType,
      code,
      name: officialName || String(body.name ?? "").trim().slice(0, 40) || null,
      direction: body.direction === "ABOVE" ? "ABOVE" : "BELOW",
      price,
      note: String(body.note ?? "").trim().slice(0, 200) || null,
      toGroup: body.toGroup !== false,
      lastPrice,
      lastCheckedAt: lastPrice == null ? null : new Date(),
    },
  });
  return NextResponse.json(alert, { status: 201 });
}
