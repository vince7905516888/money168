import { NextRequest, NextResponse } from "next/server";
import { actingUserId } from "@/lib/acting-user";
import { prisma } from "@/lib/prisma";
import { LINE_MODES, lineSetting, pushLine, startLineLink, type LineMode, type LineTarget } from "@/lib/line";

export async function GET(req: NextRequest) {
  const acting = await actingUserId(req);
  if ("response" in acting) return acting.response;
  const userId = acting.userId;
  const [setting, link] = await Promise.all([lineSetting(), prisma.lineLink.findUnique({ where: { userId: userId } })]);
  return NextResponse.json({
    configured: !!setting,
    basicId: setting?.basicId ?? null,
    linked: !!link?.lineUserId,
    group: link?.groupId ? link.groupName || "群組" : null,
    highlightsPrivate: link?.highlightsPrivate ?? "DIGEST",
    highlightsGroup: link?.highlightsGroup ?? "DIGEST",
  });
}

const NOT_YET = {
  private: "還沒收到代碼，請先加官方帳號好友，再把代碼傳給它",
  group: "群組裡還沒收到代碼，請確認官方帳號已加入群組，並把代碼傳到群組",
};

export async function POST(req: NextRequest) {
  const acting = await actingUserId(req);
  if ("response" in acting) return acting.response;
  const userId = acting.userId;
  const { action } = await req.json().catch(() => ({ action: undefined }));
  const target: LineTarget = String(action).startsWith("group") ? "group" : "private";

  if (action === "start" || action === "groupStart") {
    const started = await startLineLink(userId, target);
    if (!started) return NextResponse.json({ error: "後台還沒設定 LINE 官方帳號" }, { status: 400 });
    return NextResponse.json(started);
  }
  const link = await prisma.lineLink.findUnique({ where: { userId } });
  if (action === "confirm" || action === "groupConfirm") {
    // 官方帳號收到代碼時就會完成連結並清掉代碼，這裡只確認結果
    const done = target === "group" ? link?.groupId && !link.groupCode : link?.lineUserId && !link.code;
    if (!done) return NextResponse.json({ error: NOT_YET[target] }, { status: 400 });
    return NextResponse.json({ ok: true, group: link?.groupName || "群組" });
  }
  if (action === "test" || action === "groupTest") {
    const to = target === "group" ? link?.groupId : link?.lineUserId;
    if (!to) return NextResponse.json({ error: target === "group" ? "尚未連結群組" : "尚未連結 LINE" }, { status: 400 });
    const sent = await pushLine(to, target === "group" ? "這是 MoneyFlow 的 LINE 群組測試通知。" : "這是 MoneyFlow 的 LINE 測試通知，收到代表設定正確。");
    if (!sent.ok) return NextResponse.json({ error: sent.error }, { status: 502 });
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: "不支援的操作" }, { status: 400 });
}

// 股市要點要推送哪些：OFF 不推、DIGEST 只推每晚的總整理、ALL 全部
export async function PATCH(req: NextRequest) {
  const acting = await actingUserId(req);
  if ("response" in acting) return acting.response;
  const userId = acting.userId;
  const body = await req.json().catch(() => ({}));
  const data: { highlightsPrivate?: LineMode; highlightsGroup?: LineMode } = {};
  if (LINE_MODES.includes(body.highlightsPrivate)) data.highlightsPrivate = body.highlightsPrivate;
  if (LINE_MODES.includes(body.highlightsGroup)) data.highlightsGroup = body.highlightsGroup;
  const { count } = await prisma.lineLink.updateMany({ where: { userId: userId }, data });
  if (count === 0) return NextResponse.json({ error: "請先連結 LINE" }, { status: 400 });
  return NextResponse.json({ ok: true });
}

// ?target=group 只取消群組，否則只取消私人對話
export async function DELETE(req: NextRequest) {
  const acting = await actingUserId(req);
  if ("response" in acting) return acting.response;
  const userId = acting.userId;
  await prisma.lineLink.updateMany({
    where: { userId: userId },
    data: req.nextUrl.searchParams.get("target") === "group"
      ? { groupId: null, groupName: null, groupCode: null }
      : { lineUserId: null, code: null },
  });
  return NextResponse.json({ ok: true });
}
