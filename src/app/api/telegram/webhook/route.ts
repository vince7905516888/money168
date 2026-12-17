import { timingSafeEqual } from "crypto";
import { after, NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { webhookSecret } from "@/lib/telegram";
import { handleTelegramMessage, type TgMessage } from "@/lib/telegram-bot";

// Telegram 沒收到成功回應時會重送同一則，記住最近處理過的編號避免重複回覆
const seen = new Set<number>();

export async function POST(req: NextRequest) {
  const setting = await prisma.telegramSetting.findFirst();
  const given = Buffer.from(req.headers.get("x-telegram-bot-api-secret-token") ?? "");
  const expected = Buffer.from(setting ? webhookSecret(setting.botToken) : "");
  if (expected.length === 0 || given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return NextResponse.json({ error: "無權限" }, { status: 401 });
  }

  const update: { update_id?: number; message?: TgMessage } = await req.json().catch(() => ({}));
  if (update.message && update.update_id != null && !seen.has(update.update_id)) {
    seen.add(update.update_id);
    if (seen.size > 500) seen.delete(seen.values().next().value!);
    const message = update.message;
    // 趨勢分析要十幾秒，先回應 Telegram 再處理，避免它以為失敗而重送
    after(() => handleTelegramMessage(message).catch((e) => console.error("[telegram-webhook] 處理失敗:", e)));
  }
  return NextResponse.json({ ok: true });
}
