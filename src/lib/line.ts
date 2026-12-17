import { createHmac, randomInt, timingSafeEqual } from "crypto";
import { prisma } from "@/lib/prisma";

// LINE 通知：全站共用一個官方帳號（後台「LINE 設定」填 Channel ID 與 Channel secret），每位會員各自連結。
// 發訊息用的通行證由 Channel ID／secret 換取（每次 15 分鐘），不需要另外保存 access token。
// 費用：主動推送依「收到的人數」計算則數，回覆（有人傳訊息後機器人回應）不計，所以查個股、選單都用回覆。

const API = "https://api.line.me";
const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export type LineMode = "OFF" | "DIGEST" | "ALL";
export const LINE_MODES: LineMode[] = ["OFF", "DIGEST", "ALL"];

type Credentials = { channelId: string; channelSecret: string };
let cachedToken: { key: string; token: string; expires: number } | null = null;

async function getToken(c: Credentials): Promise<string | null> {
  const key = `${c.channelId}:${c.channelSecret}`;
  if (cachedToken?.key === key && cachedToken.expires > Date.now()) return cachedToken.token;
  try {
    const res = await fetch(`${API}/oauth2/v3/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: c.channelId, client_secret: c.channelSecret }),
      signal: AbortSignal.timeout(15_000),
    });
    const data = await res.json();
    if (!res.ok || !data.access_token) return null;
    cachedToken = { key, token: data.access_token, expires: Date.now() + (Number(data.expires_in ?? 900) - 60) * 1000 };
    return data.access_token;
  } catch {
    return null;
  }
}

type LineResult<T> = { ok: boolean; status: number; data?: T; error?: string };

async function callLine<T>(c: Credentials, method: "GET" | "POST" | "PUT", path: string, body?: object): Promise<LineResult<T>> {
  const token = await getToken(c);
  if (!token) return { ok: false, status: 401, error: "Channel ID 或 Channel secret 不正確" };
  try {
    const res = await fetch(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : undefined;
    return res.ok ? { ok: true, status: res.status, data } : { ok: false, status: res.status, error: data?.message || `LINE 回應 ${res.status}` };
  } catch {
    return { ok: false, status: 0, error: "連不上 LINE" };
  }
}

export const lineSetting = () => prisma.lineSetting.findFirst();

export async function getLineBotInfo(c: Credentials): Promise<{ displayName: string; basicId: string } | null> {
  const res = await callLine<{ displayName: string; basicId: string }>(c, "GET", "/v2/bot/info");
  return res.ok && res.data ? { displayName: res.data.displayName, basicId: res.data.basicId } : null;
}

// 本月已推送的則數與方案額度（額度 null 代表沒有上限）
export async function getLineQuota(c: Credentials): Promise<{ used: number; limit: number | null } | null> {
  const [quota, used] = await Promise.all([
    callLine<{ type: string; value?: number }>(c, "GET", "/v2/bot/message/quota"),
    callLine<{ totalUsage: number }>(c, "GET", "/v2/bot/message/quota/consumption"),
  ]);
  if (!quota.ok || !used.ok) return null;
  return { used: used.data?.totalUsage ?? 0, limit: quota.data?.type === "limited" ? quota.data.value ?? null : null };
}

// LINE 推送訊息到網站時會用 Channel secret 簽章，用來確認真的是 LINE 傳來的
export function verifyLineSignature(body: string, signature: string | null, secret: string): boolean {
  const expected = Buffer.from(createHmac("sha256", secret).update(body).digest("base64"));
  const given = Buffer.from(signature ?? "");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// 請 LINE 把訊息推送到網站。開機時與後台儲存設定時呼叫
export async function registerLineWebhook(): Promise<{ ok: boolean; error?: string }> {
  const domain = process.env.RAILWAY_PUBLIC_DOMAIN;
  const setting = domain ? await lineSetting() : null;
  if (!setting) return { ok: false, error: "尚未設定" };
  const res = await callLine(setting, "PUT", "/v2/bot/channel/webhook/endpoint", { endpoint: `https://${domain}/api/line/webhook` });
  if (!res.ok) console.error("[line] 設定 Webhook 失敗:", res.error);
  return res.ok ? { ok: true } : { ok: false, error: res.error };
}

export async function getLineWebhookStatus(c: Credentials): Promise<{ endpoint: string; active: boolean } | null> {
  const res = await callLine<{ endpoint: string; active: boolean }>(c, "GET", "/v2/bot/channel/webhook/endpoint");
  return res.ok && res.data ? res.data : null;
}

export async function getLineGroupName(c: Credentials, groupId: string): Promise<string | null> {
  const res = await callLine<{ groupName: string }>(c, "GET", `/v2/bot/group/${encodeURIComponent(groupId)}/summary`);
  return res.data?.groupName ?? null;
}

export async function getLineGroupMemberCount(c: Credentials, groupId: string): Promise<number | null> {
  const res = await callLine<{ count: number }>(c, "GET", `/v2/bot/group/${encodeURIComponent(groupId)}/members/count`);
  return res.data?.count ?? null;
}

// LINE 不支援粗體等格式，傳送前把 markdown 符號整理掉
export function toLineText(markdown: string): string {
  return markdown
    .replace(/\r\n/g, "\n")
    .replace(/\*\*([^*\n]+?)\*\*/g, "$1")
    .replace(/\*\*/g, "")
    .replace(/^\s*-{3,}\s*$/gm, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^(\s*)[*-]\s+/gm, "$1・")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// 單則上限 5000 字，從段落空行切開；一次最多 5 則，同一次送出只算一次
function toMessages(text: string): { type: "text"; text: string }[][] {
  const parts: string[] = [];
  let rest = text;
  while (rest) {
    const cut = rest.length <= 4900 ? rest.length : rest.lastIndexOf("\n\n", 4900);
    const part = rest.slice(0, cut > 0 ? cut : 4900);
    parts.push(part);
    rest = rest.slice(part.length).trimStart();
  }
  const batches = [];
  for (let i = 0; i < parts.length; i += 5) batches.push(parts.slice(i, i + 5).map((t) => ({ type: "text" as const, text: t })));
  return batches;
}

// 主動推送：會計入每月則數（收到的人數 × 推送次數）
export async function pushLine(to: string, markdown: string): Promise<{ ok: boolean; error?: string }> {
  const setting = await lineSetting();
  if (!setting) return { ok: false, error: "後台還沒設定 LINE" };
  for (const messages of toMessages(toLineText(markdown))) {
    const res = await callLine(setting, "POST", "/v2/bot/message/push", { to, messages });
    if (!res.ok) return { ok: false, error: res.status === 429 ? "本月 LINE 訊息額度已用完" : res.error };
  }
  return { ok: true };
}

// 回覆：不計入則數，但 replyToken 只能用一次、約一分鐘內有效
export async function replyLine(replyToken: string, markdown: string): Promise<void> {
  const setting = await lineSetting();
  if (!setting) return;
  const [messages] = toMessages(toLineText(markdown));
  const res = await callLine(setting, "POST", "/v2/bot/message/reply", { replyToken, messages: messages ?? [] });
  if (!res.ok) console.error("[line] 回覆失敗:", res.error);
}

export type LineTarget = "private" | "group";

export async function startLineLink(userId: string, target: LineTarget): Promise<{ code: string; basicId: string; addFriendUrl: string } | null> {
  const setting = await lineSetting();
  if (!setting) return null;
  const code = Array.from({ length: 10 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join("");
  const data = target === "group" ? { groupCode: code } : { code };
  await prisma.lineLink.upsert({ where: { userId }, update: data, create: { userId, ...data } });
  return { code, basicId: setting.basicId, addFriendUrl: `https://line.me/R/ti/p/${encodeURIComponent(setting.basicId)}` };
}
