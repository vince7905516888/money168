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
  parameters?: { migrate_to_chat_id?: number };
}

interface TgUpdate {
  message?: { text?: string; chat: { id: number; type: string; title?: string } };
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

export type LinkTarget = "private" | "group";

export async function startTelegramLink(userId: string, target: LinkTarget): Promise<{ url: string; code: string; botUsername: string } | null> {
  const setting = await prisma.telegramSetting.findFirst();
  if (!setting) return null;
  const code = Array.from({ length: 10 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join("");
  const data = target === "group" ? { groupCode: code } : { code };
  await prisma.telegramLink.upsert({ where: { userId }, update: data, create: { userId, ...data } });
  return { url: `https://t.me/${setting.botUsername}?start=${code}`, code, botUsername: setting.botUsername };
}

// 群組裡的機器人預設只收得到指名給它的指令，所以群組用「/link@機器人 代碼」
const COMMAND = /^\/(start|link)(@\w+)?\s+/i;

export async function confirmTelegramLink(userId: string, target: LinkTarget): Promise<{ ok: boolean; error?: string }> {
  const [setting, link] = await Promise.all([
    prisma.telegramSetting.findFirst(),
    prisma.telegramLink.findUnique({ where: { userId } }),
  ]);
  const code = target === "group" ? link?.groupCode : link?.code;
  if (!setting || !code) return { ok: false, error: "請先取得代碼" };

  const updates = await callTelegram<TgUpdate[]>(setting.botToken, "getUpdates", { offset: -100, limit: 100, allowed_updates: ["message"] });
  if (!updates.ok) return { ok: false, error: updates.description || "讀取 Telegram 失敗" };
  const types = target === "group" ? ["group", "supergroup"] : ["private"];
  const chat = updates.result?.find(
    (u) => u.message && types.includes(u.message.chat.type) && u.message.text?.replace(COMMAND, "").trim().toUpperCase() === code
  )?.message?.chat;
  if (!chat) {
    return { ok: false, error: target === "group" ? "群組裡還沒收到代碼，請確認機器人已加入群組，並把整行指令傳到群組" : "還沒收到代碼，請把代碼傳給機器人後再試一次" };
  }

  await prisma.telegramLink.update({
    where: { userId },
    data: target === "group"
      ? { groupChatId: String(chat.id), groupTitle: chat.title ?? null, groupCode: null }
      : { chatId: String(chat.id), code: null },
  });
  return { ok: true };
}

export async function sendTelegram(userId: string, text: string, target: LinkTarget = "private"): Promise<{ ok: boolean; error?: string }> {
  const [setting, link] = await Promise.all([
    prisma.telegramSetting.findFirst(),
    prisma.telegramLink.findUnique({ where: { userId } }),
  ]);
  let chatId = target === "group" ? link?.groupChatId : link?.chatId;
  if (!setting || !chatId) return { ok: false, error: target === "group" ? "尚未連結群組" : "尚未連結 Telegram" };
  // Telegram 單則上限 4096 字，太長時從段落空行切成多則
  let rest = text;
  while (rest) {
    const cut = rest.length <= 4000 ? rest.length : rest.lastIndexOf("\n\n", 4000);
    const part = rest.slice(0, cut > 0 ? cut : 4000);
    let res: TgResult<unknown> = await callTelegram(setting.botToken, "sendMessage", { chat_id: chatId, text: part });
    // 群組升級成超級群組時編號會換掉，改用新編號重送並記下來
    const moved = res.parameters?.migrate_to_chat_id;
    if (!res.ok && moved && target === "group") {
      chatId = String(moved);
      await prisma.telegramLink.update({ where: { userId }, data: { groupChatId: chatId } });
      res = await callTelegram(setting.botToken, "sendMessage", { chat_id: chatId, text: part });
    }
    if (!res.ok) return { ok: false, error: res.description || "傳送失敗" };
    rest = rest.slice(part.length).trimStart();
  }
  return { ok: true };
}
