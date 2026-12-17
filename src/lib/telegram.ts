import { randomInt } from "crypto";
import { prisma } from "@/lib/prisma";

// Telegram 通知：全站共用一個機器人（後台「Telegram 設定」貼金鑰），每位會員各自連結自己的聊天室。
// 連結方式：會員點 t.me/機器人?start=一次性代碼，或直接把代碼傳給機器人，再用 getUpdates 找出傳來同一組代碼的聊天室。
// 之前已經開過機器人對話的人，按「開始」不一定會帶代碼，所以要保留直接傳代碼的方式。
// 代碼去掉容易看錯的 0/O、1/I/L
const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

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

export async function startTelegramLink(userId: string): Promise<{ url: string; code: string; botUsername: string } | null> {
  const setting = await prisma.telegramSetting.findFirst();
  if (!setting) return null;
  const code = Array.from({ length: 10 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join("");
  await prisma.telegramLink.upsert({ where: { userId }, update: { code }, create: { userId, code } });
  return { url: `https://t.me/${setting.botUsername}?start=${code}`, code, botUsername: setting.botUsername };
}

export async function confirmTelegramLink(userId: string): Promise<{ ok: boolean; error?: string }> {
  const [setting, link] = await Promise.all([
    prisma.telegramSetting.findFirst(),
    prisma.telegramLink.findUnique({ where: { userId } }),
  ]);
  if (!setting || !link?.code) return { ok: false, error: "請先按「連結 Telegram」" };

  const updates = await callTelegram<TgUpdate[]>(setting.botToken, "getUpdates", { offset: -100, limit: 100, allowed_updates: ["message"] });
  if (!updates.ok) return { ok: false, error: updates.description || "讀取 Telegram 失敗" };
  const chat = updates.result?.find((u) => u.message?.chat.type === "private" && u.message.text?.replace(/^\/start\s+/, "").trim().toUpperCase() === link.code)?.message?.chat;
  if (!chat) return { ok: false, error: "還沒收到代碼，請把代碼傳給機器人後再試一次" };

  await prisma.telegramLink.update({ where: { userId }, data: { chatId: String(chat.id), code: null } });
  return { ok: true };
}

export async function sendTelegram(userId: string, text: string): Promise<{ ok: boolean; error?: string }> {
  const [setting, link] = await Promise.all([
    prisma.telegramSetting.findFirst(),
    prisma.telegramLink.findUnique({ where: { userId } }),
  ]);
  if (!setting || !link?.chatId) return { ok: false, error: "尚未連結 Telegram" };
  // Telegram 單則上限 4096 字，太長時從段落空行切成多則
  let rest = text;
  while (rest) {
    const cut = rest.length <= 4000 ? rest.length : rest.lastIndexOf("\n\n", 4000);
    const part = rest.slice(0, cut > 0 ? cut : 4000);
    const res = await callTelegram(setting.botToken, "sendMessage", { chat_id: link.chatId, text: part });
    if (!res.ok) return { ok: false, error: res.description || "傳送失敗" };
    rest = rest.slice(part.length).trimStart();
  }
  return { ok: true };
}
