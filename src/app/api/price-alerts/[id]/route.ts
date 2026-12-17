import { NextRequest, NextResponse } from "next/server";
import { actingUserId } from "@/lib/acting-user";
import { prisma } from "@/lib/prisma";

// dismiss＝知道了（不再提醒）、rearm＝重新啟用（再次到價時會再通知）、groupOn／groupOff＝要不要也傳到群組
const ACTIONS: Record<string, () => object> = {
  dismiss: () => ({ dismissedAt: new Date() }),
  rearm: () => ({ triggeredAt: null, triggeredPrice: null, notifiedAt: null, groupNotifiedAt: null, dismissedAt: null }),
  groupOn: () => ({ toGroup: true }),
  groupOff: () => ({ toGroup: false }),
};

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const acting = await actingUserId(req);
  if ("response" in acting) return acting.response;
  const userId = acting.userId;

  const { id } = await params;
  const { action } = await req.json().catch(() => ({ action: undefined }));
  if (typeof action !== "string" || !Object.hasOwn(ACTIONS, action)) return NextResponse.json({ error: "不支援的操作" }, { status: 400 });

  const { count } = await prisma.priceAlert.updateMany({
    where: { id, userId: userId },
    data: ACTIONS[action](),
  });
  if (count === 0) return NextResponse.json({ error: "找不到提醒" }, { status: 404 });
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const acting = await actingUserId(req);
  if ("response" in acting) return acting.response;
  const userId = acting.userId;
  const { id } = await params;
  const { count } = await prisma.priceAlert.deleteMany({ where: { id, userId: userId } });
  if (count === 0) return NextResponse.json({ error: "找不到提醒" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
