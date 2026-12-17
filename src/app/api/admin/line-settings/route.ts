import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getLineBotInfo, getLineQuota, getLineWebhookStatus, lineSetting, registerLineWebhook } from "@/lib/line";

async function requireSuperAdmin() {
  const session = await auth();
  if (!session || session.user.role !== "ADMIN" || !session.user.isSuperAdmin) return null;
  return session;
}

// Channel secret 只進不出：讀取時只回傳帳號名稱、Webhook 狀態與本月用量
export async function GET() {
  if (!(await requireSuperAdmin())) return NextResponse.json({ error: "無權限" }, { status: 403 });
  const setting = await lineSetting();
  if (!setting) return NextResponse.json({ configured: false });
  const [webhook, quota, links] = await Promise.all([
    getLineWebhookStatus(setting),
    getLineQuota(setting),
    prisma.lineLink.findMany({ select: { lineUserId: true, groupId: true, highlightsPrivate: true, highlightsGroup: true } }),
  ]);
  return NextResponse.json({
    configured: true,
    channelId: setting.channelId,
    displayName: setting.displayName,
    basicId: setting.basicId,
    webhookActive: webhook?.active ?? false,
    webhookEndpoint: webhook?.endpoint ?? null,
    quota,
    linkedUsers: links.filter((l) => l.lineUserId).length,
    linkedGroups: new Set(links.filter((l) => l.groupId).map((l) => l.groupId)).size,
  });
}

export async function PUT(req: NextRequest) {
  if (!(await requireSuperAdmin())) return NextResponse.json({ error: "無權限" }, { status: 403 });
  const body = await req.json().catch(() => ({}));
  const existing = await lineSetting();
  const channelId = String(body.channelId ?? "").trim();
  // secret 留空代表沿用原本的
  const channelSecret = String(body.channelSecret ?? "").trim() || existing?.channelSecret || "";
  if (!/^\d{6,15}$/.test(channelId)) return NextResponse.json({ error: "Channel ID 應該是一串數字" }, { status: 400 });
  if (!/^[0-9a-f]{32}$/i.test(channelSecret)) return NextResponse.json({ error: "Channel secret 應該是 32 個英數字" }, { status: 400 });

  const info = await getLineBotInfo({ channelId, channelSecret });
  if (!info) return NextResponse.json({ error: "無法用這組 Channel ID 與 secret 連上 LINE，請確認是 Messaging API 的 Channel，且有複製完整" }, { status: 400 });

  const data = { channelId, channelSecret, displayName: info.displayName, basicId: info.basicId };
  if (existing) {
    await prisma.lineSetting.update({ where: { id: existing.id }, data });
    // 換成另一個官方帳號時，原本的連結不能沿用，會員要重新連結
    if (existing.channelId !== channelId) await prisma.lineLink.deleteMany();
  } else {
    await prisma.lineSetting.create({ data });
  }
  const webhook = await registerLineWebhook();
  return NextResponse.json({ displayName: info.displayName, basicId: info.basicId, webhookError: webhook.ok ? null : webhook.error });
}
