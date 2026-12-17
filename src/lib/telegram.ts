import { randomBytes } from "crypto";
import { prisma } from "@/lib/prisma";

// Telegram 通知：全站共用一個機器人（後台「Telegram 設定」貼金鑰），每位會員各自連結自己的聊天室。
// 連結方式：會員點 t.me/機器人?start=一次性代碼，按下「開始」後，用 getUpdates 找出帶著同一組代碼的聊天室。
interface TgResult<T> {
  ok: boolean;
  result?: T;
  description?: string;
}

interface TgUpdate {
  message?: { text?: string; chat: { id: number; type: string } };
}

async function callTelegram<T>(token: string, method: string, body: object = {}): Promise<TgResult<T>> {
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    return await res.json();
  } catch {
    // 網址裡含金鑰，錯誤內容不往外傳也不寫進記錄
    return { ok: false, description: "連不上 Telegram" };
  }
}

export async function getBotUsername(token: string): Promise<string | null> {
  const me = await callTelegram<{ username: string }>(token, "getMe");
  return me.ok ? me.result?.username ?? null : null;
}

export async function startTelegramLink(userId: string): Promise<string | null> {
  const setting = await prisma.telegramSetting.findFirst();
  if (!setting) return null;
  const code = randomBytes(16).toString("hex");
  await prisma.telegramLink.upsert({ where: { userId }, update: { code }, create: { userId, code } });
  return `https://t.me/${setting.botUsername}?start=${code}`;
}

export async function confirmTelegramLink(userId: string): Promise<{ ok: boolean; error?: string }> {
  const [setting, link] = await Promise.all([
    prisma.telegramSetting.findFirst(),
    prisma.telegramLink.findUnique({ where: { userId } }),
  ]);
  if (!setting || !link?.code) return { ok: false, error: "請先按「連結 Telegram」" };

  const updates = await callTelegram<TgUpdate[]>(setting.botToken, "getUpdates", { offset: -100, limit: 100, allowed_updates: ["message"] });
  if (!updates.ok) return { ok: false, error: updates.description || "讀取 Telegram 失敗" };
  const chat = updates.result?.find((u) => u.message?.chat.type === "private" && u.message.text === `/start ${link.code}`)?.message?.chat;
  if (!chat) return { ok: false, error: "還沒收到你的訊息，請在 Telegram 按「開始」後再試一次" };

  await prisma.telegramLink.update({ where: { userId }, data: { chatId: String(chat.id), code: null } });
  return { ok: true };
}

export async function sendTelegram(userId: string, text: string): Promise<{ ok: boolean; error?: string }> {
  const [setting, link] = await Promise.all([
    prisma.telegramSetting.findFirst(),
    prisma.telegramLink.findUnique({ where: { userId } }),
  ]);
  if (!setting || !link?.chatId) return { ok: false, error: "尚未連結 Telegram" };
  // Telegram 單則上限 4096 字
  const res = await callTelegram(setting.botToken, "sendMessage", { chat_id: link.chatId, text: text.slice(0, 4000) });
  return res.ok ? { ok: true } : { ok: false, error: res.description || "傳送失敗" };
}
