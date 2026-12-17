import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

// 後台「個股到價提醒」的會員清單：有提醒或有連結的排前面
export async function GET() {
  const session = await auth();
  if (!session || session.user.role !== "ADMIN" || !session.user.isSuperAdmin) return NextResponse.json({ error: "無權限" }, { status: 403 });
  const users = await prisma.user.findMany({
    where: { role: { not: "ADMIN" }, isActive: true },
    select: {
      id: true,
      name: true,
      email: true,
      _count: { select: { priceAlerts: true } },
      telegramLink: { select: { chatId: true, groupChatId: true } },
      lineLink: { select: { lineUserId: true, groupId: true } },
    },
  });
  const rows = users.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    alerts: u._count.priceAlerts,
    linked: !!(u.telegramLink?.chatId || u.telegramLink?.groupChatId || u.lineLink?.lineUserId || u.lineLink?.groupId),
  }));
  rows.sort((a, b) => b.alerts - a.alerts || Number(b.linked) - Number(a.linked) || a.name.localeCompare(b.name));
  return NextResponse.json(rows);
}
