import { prisma } from "@/lib/prisma";
import { buildBatchSummary } from "@/lib/batch-summary";
import { buildStockReply } from "@/lib/telegram-bot";
import { createTrend, readTrend } from "@/lib/stock-trend";
import { getLineGroupName, lineSetting, replyLine } from "@/lib/line";
import { leaveLineGroup, noteLineGroup } from "@/lib/line-groups";

// 處理 LINE 傳來的事件：連結代碼、選單、查個股。全部用回覆，不計入每月則數。
// 身分判斷：群組裡的訊息會帶發言者的 LINE 使用者編號，對到私人對話連結過的會員，
// 只回覆發言者自己的資料，機器人所在的任何群組都可以查。
export interface LineEvent {
  type: string;
  replyToken?: string;
  webhookEventId?: string;
  source?: { type: "user" | "group" | "room"; userId?: string; groupId?: string };
  message?: { type: string; text?: string };
}

const HELP = "輸入股票名稱或代碼可以查個股，例如：群創、3481；輸入「選單」看常用連結";

async function linkByCode(event: LineEvent, code: string, isGroup: boolean): Promise<string | null> {
  const link = await prisma.lineLink.findFirst({ where: isGroup ? { groupCode: code } : { code } });
  if (!link) return null;
  if (isGroup) {
    const setting = await lineSetting();
    const groupId = event.source!.groupId!;
    const groupName = setting ? await getLineGroupName(setting, groupId) : null;
    await prisma.lineLink.update({ where: { id: link.id }, data: { groupId, groupName, groupCode: null } });
    return "MoneyFlow 已連結這個群組，可以在群組裡用「查 股票名稱」查個股。";
  }
  // 同一個 LINE 帳號只能連一位會員，避免查個股時對錯人
  await prisma.lineLink.updateMany({ where: { lineUserId: event.source!.userId, NOT: { id: link.id } }, data: { lineUserId: null } });
  await prisma.lineLink.update({ where: { id: link.id }, data: { lineUserId: event.source!.userId, code: null } });
  return `MoneyFlow 已連結成功。\n\n${HELP}\n\n${await buildBatchSummary(link.userId)}`;
}

export async function handleLineEvent(event: LineEvent): Promise<void> {
  const source = event.source;
  if (source?.type === "group" && source.groupId) {
    if (event.type === "leave") return leaveLineGroup(source.groupId);
    await noteLineGroup(source.groupId).catch((e) => console.error("[line] 記錄群組失敗:", e));
  }
  const token = event.replyToken;
  if (!token || !source) return;
  const reply = (text: string) => replyLine(token, text);
  const isGroup = source.type === "group";

  if (event.type === "follow") return reply(`歡迎使用 MoneyFlow！\n\n請管理員在後台「個股到價提醒」幫你產生連結代碼，再把代碼傳到這裡。\n\n${HELP}`);
  if (event.type === "join") return reply("大家好，我是 MoneyFlow。管理員可以在後台「LINE 設定」設定這個群組要收到哪些股市要點。");
  if (event.type !== "message" || event.message?.type !== "text") return;
  if (source.type === "room") return; // 多人聊天室不支援，只支援群組與私人對話

  const body = (event.message.text ?? "").trim();
  // 群組連結只需要群組編號；電腦版 LINE 在群組發言時可能不帶發言者編號，不能因此擋掉代碼
  if (/^[A-Z2-9]{10}$/i.test(body) && (isGroup ? source.groupId : source.userId)) {
    const linked = await linkByCode(event, body.toUpperCase(), isGroup);
    if (linked) return reply(linked);
  }
  if (!source.userId) return;

  if (/^(選單|清單|菜單|menu)$/i.test(body)) {
    const items = await prisma.telegramMenuItem.findMany({ where: { enabled: true }, orderBy: [{ order: "asc" }, { createdAt: "asc" }] });
    const links = items.map((i) => `${i.label}\n${i.url}`).join("\n\n");
    return reply(items.length > 0 ? `常用連結\n\n${links}\n\n${HELP}` : `目前還沒有設定連結\n\n${HELP}`);
  }

  // 群組裡要用「查 群創」才一定回覆；直接打股票名稱時，對不到就保持安靜，不打擾一般聊天
  const explicit = !isGroup || /^查/.test(body);
  const link = await prisma.lineLink.findFirst({ where: { lineUserId: source.userId }, orderBy: { updatedAt: "desc" } });
  if (!link) {
    if (explicit) await reply("你還沒連結 MoneyFlow 帳號，請管理員在後台「個股到價提醒」幫你產生連結代碼。");
    return;
  }
  // 機器人所在的群組都可以查（群組清單在後台「LINE 設定」），群組裡只顯示不含個人資料的內容
  if (isGroup && !(await prisma.lineGroup.findFirst({ where: { groupId: source.groupId, active: true } }))) return;

  // 「群創 預測」才會請 GPT 分析；平常只讀投資策略的資料，不耗 token
  const cleaned = body.replace(/^查(詢)?\s*/, "").replace(/[?？!！。.\s]+$/, "");
  const query = cleaned.replace(/\s*預測$/, "");
  const wantsForecast = query !== cleaned;
  if (!query || query.length > 20) {
    if (explicit) await reply(`${HELP}。想請 GPT 預估走勢可輸入「群創 預測」（會消耗 token）`);
    return;
  }
  const answer = await buildStockReply(link.userId, query, isGroup);
  if (answer?.text && !wantsForecast) return reply(answer.text);
  if (answer?.text) {
    // 回覆只能送一次，所以等分析好再一起回；分析失敗也照樣回覆現有內容
    const trend = (await readTrend(answer.stock).catch(() => null))
      ?? (await createTrend(answer.stock, link.userId).catch((e) => { console.error("[stock-trend] 失敗:", e); return null; }));
    return reply(`${answer.text}\n\n${trend ?? "未來趨勢暫時無法分析，請稍後再查一次"}`);
  }
  if (explicit) await reply(answer === null ? `找不到「${query}」，請輸入完整的股票名稱或代碼` : `「${query}」沒有買進記錄，也沒有設定加碼價`);
}
