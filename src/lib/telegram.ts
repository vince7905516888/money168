import { createHash, randomInt } from "crypto";
import { prisma } from "@/lib/prisma";

// Telegram 通知：全站共用一個機器人（後台「Telegram 設定」貼金鑰），每位會員各自連結自己的聊天室。
// 連結方式：會員點 t.me/機器人?start=一次性代碼，或直接把代碼傳給機器人，機器人收到後自動完成連結（見 telegram-bot.ts）。
// 之前已經開過機器人對話的人，按「開始」不一定會帶代碼，所以要保留直接傳代碼的方式。
// 代碼去掉容易看錯的 0/O、1/I/L
const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

interface TgResult<T> {
  ok: boolean;
  result?: T;
  description?: string;
  parameters?: { migrate_to_chat_id?: number };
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

// 機器人收到代碼時就會完成連結並清掉代碼，這裡只確認結果
export async function confirmTelegramLink(userId: string, target: LinkTarget): Promise<{ ok: boolean; error?: string }> {
  const link = await prisma.telegramLink.findUnique({ where: { userId } });
  const done = target === "group" ? link?.groupChatId && !link.groupCode : link?.chatId && !link.code;
  if (done) return { ok: true };
  return { ok: false, error: target === "group" ? "群組裡還沒收到代碼，請確認機器人已加入群組，並把整行指令傳到群組" : "還沒收到代碼，請把代碼傳給機器人後再試一次" };
}

// Telegram 推送訊息時會帶這組密碼，用來確認真的是 Telegram 傳來的；由金鑰算出，不用另外保存
export const webhookSecret = (token: string) => createHash("sha256").update(`webhook:${token}`).digest("hex");

// 請 Telegram 把訊息推送到網站。開機時呼叫（網址沒變就不動），更換金鑰時強制重設
export async function registerTelegramWebhook(force = false): Promise<void> {
  const domain = process.env.RAILWAY_PUBLIC_DOMAIN;
  const setting = domain ? await prisma.telegramSetting.findFirst() : null;
  if (!setting) return;
  // Telegram 輸入框旁的指令清單
  await callTelegram(setting.botToken, "setMyCommands", {
    commands: [
      { command: "menu", description: "常用連結選單" },
      { command: "q", description: "查個股，例如 /q 群創" },
    ],
  });
  const url = `https://${domain}/api/telegram/webhook`;
  if (!force) {
    const info = await callTelegram<{ url: string }>(setting.botToken, "getWebhookInfo");
    if (info.result?.url === url) return;
  }
  const res = await callTelegram(setting.botToken, "setWebhook", {
    url,
    secret_token: webhookSecret(setting.botToken),
    allowed_updates: ["message"],
    drop_pending_updates: true,
  });
  if (!res.ok) console.error("[telegram] 設定訊息推送失敗:", res.description);
}

export async function replyTelegram(chatId: string, text: string, messageId: number, buttons: { text: string; url: string }[] = []): Promise<number | null> {
  const setting = await prisma.telegramSetting.findFirst();
  if (!setting) return null;
  const res = await callTelegram<{ message_id: number }>(setting.botToken, "sendMessage", {
    chat_id: chatId,
    text: text.slice(0, 4000),
    reply_parameters: { message_id: messageId, allow_sending_without_reply: true },
    ...(buttons.length > 0 ? { reply_markup: { inline_keyboard: buttons.map((b) => [b]) } } : {}),
  });
  if (!res.ok) console.error("[telegram] 回覆失敗:", res.description);
  return res.result?.message_id ?? null;
}

export async function editTelegram(chatId: string, messageId: number, text: string): Promise<void> {
  const setting = await prisma.telegramSetting.findFirst();
  if (!setting) return;
  const res = await callTelegram(setting.botToken, "editMessageText", { chat_id: chatId, message_id: messageId, text: text.slice(0, 4000) });
  if (!res.ok) console.error("[telegram] 更新訊息失敗:", res.description);
}

// HTML 格式的訊息若 Telegram 解析失敗，改成純文字重送
const htmlToText = (s: string) => s.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

// html 為 true 時 text 是 Telegram HTML（只用 <b>），粗體不可跨過空行，切段時才不會把標籤切斷
export async function sendTelegram(userId: string, text: string, target: LinkTarget = "private", html = false): Promise<{ ok: boolean; error?: string }> {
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
    const send = async (id: string) => {
      const r = await callTelegram(setting.botToken, "sendMessage", { chat_id: id, text: part, ...(html ? { parse_mode: "HTML" } : {}) });
      return html && !r.ok && /parse entities/i.test(r.description ?? "")
        ? callTelegram(setting.botToken, "sendMessage", { chat_id: id, text: htmlToText(part) })
        : r;
    };
    let res: TgResult<unknown> = await send(chatId);
    // 群組升級成超級群組時編號會換掉，改用新編號重送並記下來
    const moved = res.parameters?.migrate_to_chat_id;
    if (!res.ok && moved && target === "group") {
      chatId = String(moved);
      await prisma.telegramLink.update({ where: { userId }, data: { groupChatId: chatId } });
      res = await send(chatId);
    }
    if (!res.ok) return { ok: false, error: res.description || "傳送失敗" };
    rest = rest.slice(part.length).trimStart();
  }
  return { ok: true };
}
