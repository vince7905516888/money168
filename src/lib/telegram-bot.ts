import { prisma } from "@/lib/prisma";
import { BATCH_FIELDS, batchStatus, fmtPrice, formatBatchLines, lastBuysByCode, type LastBuy } from "@/lib/batch-status";
import { buildBatchSummary } from "@/lib/batch-summary";
import { fetchAlertPrices } from "@/lib/price-alert-check";
import { getStockDirectory } from "@/lib/tw-stock-directory";
import { editTelegram, replyTelegram } from "@/lib/telegram";
import { createTrend, readTrend, type TrendStock } from "@/lib/stock-trend";

// 處理 Telegram 傳來的訊息：連結代碼、查詢個股。
// 身分判斷：私人對話的編號就是對方的 Telegram 使用者編號，所以群組裡看發言者編號就知道是哪位會員，
// 只會回覆發言者自己的資料，而且只在該會員連結的那個群組回覆。
export interface TgMessage {
  message_id: number;
  text?: string;
  from?: { id: number };
  chat: { id: number; type: string; title?: string };
  migrate_to_chat_id?: number;
}

const NUMERALS = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
const normalize = (s: string) => s.replace(/\s+/g, "").replace(/臺/g, "台").toUpperCase();

async function linkByCode(msg: TgMessage, code: string, isGroup: boolean): Promise<string | null> {
  const link = await prisma.telegramLink.findFirst({ where: isGroup ? { groupCode: code } : { code } });
  if (!link) return null;
  await prisma.telegramLink.update({
    where: { id: link.id },
    data: isGroup
      ? { groupChatId: String(msg.chat.id), groupTitle: msg.chat.title ?? null, groupCode: null }
      : { chatId: String(msg.chat.id), code: null },
  });
  return isGroup
    ? "MoneyFlow 已連結這個群組，之後個股到價提醒會傳到這裡。"
    : `MoneyFlow 已連結成功，之後到價會在這裡通知你。\n\n${await buildBatchSummary(link.userId)}`;
}

function progressLines(targets: (number | null)[], lastBuy: LastBuy | undefined, price: number | null): string[] {
  const batches = targets.flatMap((target, i) => (target == null ? [] : [{ target, label: `第${NUMERALS[i]}次`, status: batchStatus(target, lastBuy, price) }]));
  if (batches.length === 0) return ["沒有設定加碼價"];
  const byPrice = [...batches].sort((a, b) => b.target - a.target);
  const bought = byPrice.filter((b) => b.status === "BOUGHT").at(-1);
  const next = byPrice.find((b) => b.status !== "BOUGHT");
  const lines = [bought ? `加碼進度：已買到${bought.label}（${bought.target}）` : "加碼進度：還沒買到任何一批"];
  if (next) {
    const gap = price ? (next.status === "REACHED" ? "，已跌到" : `，還要跌 ${((1 - next.target / price) * 100).toFixed(1)}%`) : "";
    lines.push(`下一批：${next.label} ${next.target}${gap}`);
  } else {
    lines.push("所有加碼價都買到了");
  }
  return lines;
}

// 投資策略頁「未來可到價格」三格（依序是短、中、長期）：照使用者填的原文顯示，再算離現價多遠。
// 內容是自由輸入的文字（35、2250-2600、101 ～ 105），取第一、二個數字當區間
export function targetLines(targets: (string | null)[], price: number | null): string[] {
  const lines = ["短期", "中期", "長期"].flatMap((label, i) => {
    const text = targets[i]?.trim();
    if (!text) return [];
    const [low, second] = (text.replace(/,/g, "").match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
    const high = second > low ? second : low;
    let note = "";
    if (price && low) {
      if (price < low) note = `，還差 ${((low / price - 1) * 100).toFixed(1)}%`;
      else note = high > low && price <= high ? "，已在區間內" : price === low ? "，已達到" : "，已超過";
    }
    return [`${label} ${text}${note}`];
  });
  return lines.length > 0 ? ["", "未來目標價", ...lines] : ["", "未來目標價：投資策略還沒填"];
}

// 找不到這檔股票回傳 null；找得到但會員沒有任何資料時 text 是空字串
export async function buildStockReply(userId: string, query: string, isGroup: boolean): Promise<{ text: string; stock: TrendStock } | null> {
  const q = normalize(query);
  const types = ["STOCK", "USSTOCK"] as const;
  const [entries, investments, directory] = await Promise.all([
    prisma.investmentStrategyEntry.findMany({ where: { userId, stockCode: { not: null }, assetType: { in: [...types] } }, orderBy: { order: "asc" } }),
    prisma.investment.findMany({
      where: { userId, type: { in: [...types] } },
      select: { type: true, code: true, name: true, quantity: true, price: true, amount: true, action: true, date: true, createdAt: true, note: true },
    }),
    getStockDirectory().catch(() => []),
  ]);

  const known = [
    ...entries.map((e) => ({ type: e.assetType, code: e.stockCode!, name: e.stockName })),
    ...investments.filter((i) => i.code).map((i) => ({ type: i.type as string, code: i.code!, name: i.name })),
    ...directory.map((s) => ({ type: "STOCK", code: s.code, name: s.name as string | null })),
  ];
  const hit = known.find((k) => normalize(k.code) === q) ?? known.find((k) => k.name && normalize(k.name) === q);
  if (!hit) return null;

  const code = normalize(hit.code);
  const mine = entries.filter((e) => e.assetType === hit.type && normalize(e.stockCode!) === code);
  const lastBuy = lastBuysByCode(investments.filter((i) => i.type === hit.type)).get(code);

  const name = directory.find((s) => hit.type === "STOCK" && s.code === code)?.name ?? hit.name ?? code;
  const stock = { type: hit.type, code, name };
  if (mine.length === 0 && !lastBuy) return { text: "", stock };

  const live = (await fetchAlertPrices([{ assetType: hit.type, code }]).catch(() => null))?.get(`${hit.type}:${code}`);
  const price = live ?? mine[0]?.currentPrice ?? null;
  const lines = [`${name}（${code}）現價 ${price == null ? "—" : fmtPrice(price)}`];
  if (mine.length === 0) {
    lines.push(formatBatchLines([], lastBuy, price, { showQuantity: !isGroup }).trim(), "沒有設定加碼價");
  }
  for (const e of mine) {
    const targets = BATCH_FIELDS.map((f) => e[f]);
    const [last, marks] = formatBatchLines(targets, lastBuy, price, { showQuantity: !isGroup }).split("\n");
    lines.push(last, ...(e.plan ? [`策略方案：${e.plan}`] : []), ...progressLines(targets, lastBuy, price), ...(marks ? [marks] : []), ...targetLines([e.futureLow, e.futureMid, e.futureHigh], price));
  }
  return { text: lines.join("\n"), stock };
}

export async function handleTelegramMessage(msg: TgMessage): Promise<void> {
  const chatId = String(msg.chat.id);
  if (msg.migrate_to_chat_id) {
    await prisma.telegramLink.updateMany({ where: { groupChatId: chatId }, data: { groupChatId: String(msg.migrate_to_chat_id) } });
    return;
  }
  const isGroup = msg.chat.type === "group" || msg.chat.type === "supergroup";
  if (!msg.text || !msg.from || (!isGroup && msg.chat.type !== "private")) return;

  // 「/q 群創」「/start 代碼」「/link@機器人 代碼」這類指令先拆掉指令本身
  const command = msg.text.match(/^\/(\w+)(?:@\w+)?(?:\s+|$)/);
  const body = msg.text.slice(command?.[0].length ?? 0).trim();
  const reply = (text: string) => replyTelegram(chatId, text, msg.message_id);

  if (/^[A-Z2-9]{10}$/i.test(body)) {
    const linked = await linkByCode(msg, body.toUpperCase(), isGroup);
    if (linked) return void (await reply(linked));
  }

  // 選單只有後台設定的公開連結，沒連結帳號的人也能用
  const isMenu = command ? !body && /^(menu|start|help)$/i.test(command[1]) : /^(選單|清單|菜單)$/.test(body);
  if (isMenu) {
    const items = await prisma.telegramMenuItem.findMany({ where: { enabled: true }, orderBy: [{ order: "asc" }, { createdAt: "asc" }] });
    const hint = "輸入股票名稱或代碼可以查個股，例如：群創、3481";
    await replyTelegram(
      chatId,
      items.length > 0 ? `常用連結\n${hint}` : `目前還沒有設定連結\n${hint}`,
      msg.message_id,
      items.map((i) => ({ text: i.label, url: i.url }))
    );
    return;
  }

  // 群組裡沒有明確下 /q 指令時，對不到就保持安靜，不打擾一般聊天
  const explicit = !isGroup || command?.[1].toLowerCase() === "q";
  const link = await prisma.telegramLink.findFirst({ where: { chatId: String(msg.from.id) }, orderBy: { updatedAt: "desc" } });
  if (!link) {
    if (explicit) await reply("你還沒連結 MoneyFlow 帳號，請到網站「投資策略」頁按「連結 Telegram」。");
    return;
  }
  if (isGroup && link.groupChatId !== chatId) return;

  // 「群創 預測」才會請 GPT 分析；平常只讀投資策略的資料，不耗 token
  const cleaned = body.replace(/^查(詢)?\s*/, "").replace(/[?？!！。.\s]+$/, "");
  const query = cleaned.replace(/\s*預測$/, "");
  const wantsForecast = query !== cleaned;
  if (!query || query.length > 20) {
    if (explicit) await reply("直接輸入股票名稱或代碼就能查，例如：群創、3481、NVDA。想請 GPT 預估走勢可輸入「群創 預測」（會消耗 token）");
    return;
  }
  const answer = await buildStockReply(link.userId, query, isGroup);
  if (answer?.text && !wantsForecast) {
    await reply(answer.text);
  } else if (answer?.text) {
    // 這個交易日算過的直接附上；還沒算過就先回覆現有內容，GPT 算好再補進同一則訊息
    const ready = await readTrend(answer.stock).catch(() => null);
    const sentId = await reply(`${answer.text}\n\n${ready ?? "未來趨勢分析中，約需 10～20 秒…"}`);
    if (ready || sentId == null) return;
    const trend = await createTrend(answer.stock, link.userId).catch((e) => { console.error("[stock-trend] 失敗:", e); return null; });
    await editTelegram(chatId, sentId, `${answer.text}\n\n${trend ?? "未來趨勢暫時無法分析，請稍後再查一次"}`);
  } else if (explicit) await reply(answer === null ? `找不到「${query}」，請輸入完整的股票名稱或代碼` : `「${query}」沒有買進記錄，也沒有設定加碼價`);
}
