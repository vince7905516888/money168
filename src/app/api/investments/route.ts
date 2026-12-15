import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { logMemberActivity } from "@/lib/activity-log";

export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: "未登入" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const type = searchParams.get("type");

  const where: Record<string, unknown> = { userId: session.user.id };
  if (type) where.type = type;

  const investments = await prisma.investment.findMany({
    where,
    orderBy: { createdAt: "desc" },
  });

  return NextResponse.json(investments);
}

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: "未登入" }, { status: 401 });

  const { type, name, code, amount, quantity, note, transactionId, price, broker, bankName, currency, exchangeRate, action, date, discount, fee, tax, forexAccount, incomeSource, forexTransfer, compound, depositGroupId } = await req.json();

  // 外匯活存⇄定存轉帳：一次建立兩筆（轉出帳戶記負、轉入帳戶記正），同幣別總額不變，
  // 其他頁面依 quantity 加總外幣餘額時也不受影響；兩筆共用 transferGroupId，刪除／編輯時一起處理
  if (type === "FOREX" && (forexTransfer === "TO_TIME" || forexTransfer === "FROM_TIME")) {
    const qty = Math.abs(parseFloat(quantity));
    if (!currency || !qty) {
      return NextResponse.json({ error: "請填寫幣別與外幣金額" }, { status: 400 });
    }
    const groupId = crypto.randomUUID();
    const label = forexTransfer === "TO_TIME" ? "轉入定存" : "定存到期轉回";
    const [from, to] = forexTransfer === "TO_TIME" ? ["DEMAND", "TIME"] : ["TIME", "DEMAND"];
    const base = {
      type: "FOREX" as const,
      name: label,
      amount: 0,
      bankName: bankName || null,
      currency,
      date: date ? new Date(date) : undefined,
      note: note || null,
      transferGroupId: groupId,
      // 複利滾存只對「轉入定存」有意義
      compound: forexTransfer === "TO_TIME" ? compound === true : null,
      userId: session.user.id,
    };
    const created = await prisma.$transaction([
      prisma.investment.create({ data: { ...base, quantity: -qty, forexAccount: from } }),
      prisma.investment.create({ data: { ...base, quantity: qty, forexAccount: to } }),
    ]);
    await logMemberActivity(
      session.user.id,
      "CREATE_INVESTMENT",
      "investment.forex",
      `新增${label}記錄 ${currency} ${qty}`
    );
    return NextResponse.json(created, { status: 201 });
  }

  if (!type || amount === undefined || amount === null || amount === "") {
    return NextResponse.json({ error: "請填寫必要欄位" }, { status: 400 });
  }

  const investment = await prisma.investment.create({
    data: {
      type,
      name: name || null,
      code: code || null,
      amount: parseFloat(amount),
      quantity: quantity !== undefined && quantity !== null && quantity !== "" ? parseFloat(quantity) : null,
      price: price ? parseFloat(price) : null,
      broker: broker || null,
      bankName: bankName || null,
      currency: currency || null,
      exchangeRate: exchangeRate !== undefined && exchangeRate !== null && exchangeRate !== "" ? parseFloat(exchangeRate) : null,
      action: action === "SELL" ? "SELL" : "BUY",
      date: date ? new Date(date) : undefined,
      discount: discount !== undefined && discount !== null && discount !== "" ? parseFloat(discount) : null,
      fee: fee !== undefined && fee !== null && fee !== "" ? parseFloat(fee) : null,
      tax: tax !== undefined && tax !== null && tax !== "" ? parseFloat(tax) : null,
      note: note || null,
      transactionId: transactionId || null,
      forexAccount: forexAccount === "TIME" || forexAccount === "DEMAND" ? forexAccount : null,
      incomeSource: incomeSource === "TIME_DEPOSIT" || incomeSource === "DEMAND" || incomeSource === "FUND" ? incomeSource : null,
      depositGroupId: typeof depositGroupId === "string" && depositGroupId ? depositGroupId : null,
      userId: session.user.id,
    },
  });

  await logMemberActivity(
    session.user.id,
    "CREATE_INVESTMENT",
    `investment.${investment.type.toLowerCase()}`,
    `新增${investment.action === "SELL" ? "賣出" : "買進"}記錄「${investment.name || investment.code || investment.type}」${investment.amount}`
  );

  return NextResponse.json(investment, { status: 201 });
}
