import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

// 決定這次操作是替哪位會員做：一般情況是登入的本人；網址帶 ?userId= 時是後台代會員操作，
// 只有最高權限管理員可以，用在後台「個股到價提醒」管理會員的提醒與 Telegram／LINE 連結。
export async function actingUserId(req: NextRequest): Promise<{ userId: string } | { response: NextResponse }> {
  const session = await auth();
  if (!session) return { response: NextResponse.json({ error: "未登入" }, { status: 401 }) };
  const asUser = req.nextUrl.searchParams.get("userId");
  if (!asUser || asUser === session.user.id) return { userId: session.user.id };
  if (session.user.role !== "ADMIN" || !session.user.isSuperAdmin) {
    return { response: NextResponse.json({ error: "無權限" }, { status: 403 }) };
  }
  const user = await prisma.user.findUnique({ where: { id: asUser }, select: { id: true } });
  if (!user) return { response: NextResponse.json({ error: "找不到這位會員" }, { status: 404 }) };
  return { userId: user.id };
}

