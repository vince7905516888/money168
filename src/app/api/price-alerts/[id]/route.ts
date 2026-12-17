import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

// action: "dismiss"＝知道了（不再提醒）、"rearm"＝重新啟用（再次到價時會再通知）
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: "未登入" }, { status: 401 });

  const { id } = await params;
  const { action } = await req.json().catch(() => ({ action: undefined }));
  if (action !== "dismiss" && action !== "rearm") return NextResponse.json({ error: "不支援的操作" }, { status: 400 });

  const { count } = await prisma.priceAlert.updateMany({
    where: { id, userId: session.user.id },
    data: action === "dismiss"
      ? { dismissedAt: new Date() }
      : { triggeredAt: null, triggeredPrice: null, notifiedAt: null, dismissedAt: null },
  });
  if (count === 0) return NextResponse.json({ error: "找不到提醒" }, { status: 404 });
  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: "未登入" }, { status: 401 });
  const { id } = await params;
  const { count } = await prisma.priceAlert.deleteMany({ where: { id, userId: session.user.id } });
  if (count === 0) return NextResponse.json({ error: "找不到提醒" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
