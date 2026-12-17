import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getBotUsername, registerTelegramWebhook } from "@/lib/telegram";

async function requireSuperAdmin() {
  const session = await auth();
  if (!session || session.user.role !== "ADMIN" || !session.user.isSuperAdmin) return null;
  return session;
}

// 金鑰只進不出：讀取時只回傳機器人名稱
export async function GET() {
  if (!(await requireSuperAdmin())) return NextResponse.json({ error: "無權限" }, { status: 403 });
  const setting = await prisma.telegramSetting.findFirst();
  return NextResponse.json({ botUsername: setting?.botUsername ?? null });
}

export async function PUT(req: NextRequest) {
  if (!(await requireSuperAdmin())) return NextResponse.json({ error: "無權限" }, { status: 403 });
  const body = await req.json().catch(() => ({}));
  const botToken = String(body.botToken ?? "").trim();
  if (!/^\d+:[\w-]{20,}$/.test(botToken)) {
    return NextResponse.json({ error: "金鑰格式不對，應該像 123456789:ABC..." }, { status: 400 });
  }
  const botUsername = await getBotUsername(botToken);
  if (!botUsername) return NextResponse.json({ error: "無法用這組金鑰連上 Telegram，請確認有複製完整" }, { status: 400 });

  const existing = await prisma.telegramSetting.findFirst();
  if (existing) {
    await prisma.telegramSetting.update({ where: { id: existing.id }, data: { botToken, botUsername } });
    // 換成另一個機器人時，原本的聊天室不能沿用，會員要重新連結
    if (existing.botUsername !== botUsername) await prisma.telegramLink.deleteMany();
  } else {
    await prisma.telegramSetting.create({ data: { botToken, botUsername } });
  }
  await registerTelegramWebhook(true);
  return NextResponse.json({ botUsername });
}
