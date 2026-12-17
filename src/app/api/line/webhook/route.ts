import { after, NextRequest, NextResponse } from "next/server";
import { lineSetting, verifyLineSignature } from "@/lib/line";
import { handleLineEvent, type LineEvent } from "@/lib/line-bot";

// LINE 沒收到成功回應時會重送同一個事件，記住最近處理過的編號避免重複回覆
const seen = new Set<string>();

export async function POST(req: NextRequest) {
  const raw = await req.text();
  const setting = await lineSetting();
  if (!setting || !verifyLineSignature(raw, req.headers.get("x-line-signature"), setting.channelSecret)) {
    return NextResponse.json({ error: "無權限" }, { status: 401 });
  }
  let events: LineEvent[] = [];
  try {
    events = JSON.parse(raw).events ?? [];
  } catch {
    return NextResponse.json({ error: "格式錯誤" }, { status: 400 });
  }
  const fresh = events.filter((e) => !e.webhookEventId || !seen.has(e.webhookEventId));
  for (const e of fresh) {
    if (!e.webhookEventId) continue;
    seen.add(e.webhookEventId);
    if (seen.size > 500) seen.delete(seen.values().next().value!);
  }
  // 先回應 LINE 再處理（查個股、趨勢分析可能要十幾秒）
  if (fresh.length > 0) {
    after(async () => {
      for (const e of fresh) await handleLineEvent(e).catch((err) => console.error("[line-webhook] 處理失敗:", err));
    });
  }
  return NextResponse.json({ ok: true });
}
