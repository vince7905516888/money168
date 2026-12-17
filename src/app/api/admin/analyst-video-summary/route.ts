import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getStockDirectory } from "@/lib/tw-stock-directory";
import { verifyStockCodes } from "@/lib/stock-code-verify";

// 與 /api/assistant/chat 共用同一個正式版本，Google 下架舊版時要一併來這裡改。
const GEMINI_MODEL = "gemini-3.6-flash";
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

// 摘要以準確為優先：每點附影片時間方便回頭查證，聽不清楚的要標出來而不是猜
const SYSTEM_INSTRUCTION = `你是投資分析助理，會收到一段 YouTube 影片（通常是財經/股市分析師的節目）。
請從頭到尾看完整部影片，用繁體中文整理重點。準確比完整重要，比文筆更重要。

準確度規則：
- 只寫影片裡真的有講或畫面上真的有出現的內容，不要用你自己的知識補充、推論或修飾。
- 每一點結尾附上影片中對應的時間，格式 [分:秒]，例如 [12:35]；超過一小時也用總分鐘數，例如 [75:20]。
- 數字（點位、價位、目標價、百分比、日期）照影片講的寫，並寫清楚是什麼數字：現價、目標價、支撐、壓力或漲跌幅不可混用。
- 分清楚是誰的看法：分析師本人、引用的法人報告、新聞或官方說法，要標明來源。
- 分析師有附帶條件時（例如「站上月線才」「跌破就」），條件要一起寫出來，不可只寫結論。
- 看多、看空、觀望要照原意，不可把「短線反彈」寫成「看多」，也不可把舉例或回顧過去寫成建議。
- 聽不清楚或不確定的地方，在該處標「（不確定）」，不要猜。
- 股票名稱與代碼以畫面上顯示的為準；畫面沒有顯示代碼時只寫名稱，不要自己填代碼。
- 略過招收會員、廣告、自我宣傳的內容。

輸出格式固定如下：

【重點摘要】
（3-6 條，依重要性排列，每條結尾附時間）

【提到的股票／標的】
（每檔一行，格式「* **名稱（代碼）**：看法與理由 [時間]」；不同股票不要合併成一行，除非影片中是一起講、看法相同；沒有提到就寫「無」）

【操作建議】
（只寫影片中明確提到的買賣/操作建議，連同條件原意轉述並附時間；沒有明確建議就寫「影片未提出具體操作建議」）

最後加一行：「以上為影片內容摘要，僅供參考，不構成投資建議。」`;

const YOUTUBE_URL_PATTERN = /^https?:\/\/(www\.)?(youtube\.com\/watch\?v=|youtu\.be\/)/i;

export async function GET() {
  const session = await auth();
  if (!session || session.user.role !== "ADMIN") {
    return NextResponse.json({ error: "無權限" }, { status: 403 });
  }

  const items = await prisma.analystVideoSummary.findMany({ orderBy: { createdAt: "desc" } });
  return NextResponse.json(items);
}

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session || session.user.role !== "ADMIN") {
    return NextResponse.json({ error: "無權限" }, { status: 403 });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "尚未設定 GEMINI_API_KEY" }, { status: 500 });

  const { url } = await req.json().catch(() => ({}));
  if (!url || !YOUTUBE_URL_PATTERN.test(url)) {
    return NextResponse.json({ error: "請貼上有效的 YouTube 影片網址" }, { status: 400 });
  }

  try {
    const body = JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
      contents: [{
        role: "user",
        parts: [
          { fileData: { fileUri: url } },
          { text: "請依照系統指示整理這部影片的重點。" },
        ],
      }],
    });

    // Gemini 在模型忙碌時會回 503「currently experiencing high demand」，屬於暫時性狀況，
    // 影片摘要（fileData 讀取 YouTube 影片）比純文字請求更吃資源，忙碌時比一般對話更容易碰到，
    // 所以重試次數與總等待時間都拉長一點，提高在忙碌高峰期間仍能成功的機會。
    let res: Response;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let data: any;
    const delaysMs = [2000, 4000, 8000, 15000, 20000];
    const maxAttempts = delaysMs.length + 1;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      res = await fetch(`${GEMINI_URL}?key=${apiKey}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
      });
      data = await res.json();

      const isOverloaded = res.status === 503 || /overload|high demand/i.test(data?.error?.message ?? "");
      if (res.ok || !isOverloaded || attempt === maxAttempts) break;
      await new Promise((resolve) => setTimeout(resolve, delaysMs[attempt - 1]));
    }

    if (!res!.ok) {
      console.error("Gemini video summary error:", data);
      const message: string = data?.error?.message || "AI 服務目前無法回應";
      const friendly = /prepayment|billing|credit/i.test(message)
        ? "Gemini API 帳號額度不足，請到 Google AI Studio 設定計費後再試"
        : /overload|high demand/i.test(message)
        ? "Gemini 模型目前處於高峰忙碌狀態，已自動重試多次仍失敗（這是 Google 那邊的暫時性問題，不是本站故障），建議過幾分鐘後再試一次"
        : message;
      return NextResponse.json({ error: friendly }, { status: 502 });
    }

    const parts: { text?: string }[] = data?.candidates?.[0]?.content?.parts ?? [];
    const rawSummary = parts.map((p) => p.text ?? "").join("");
    if (!rawSummary) {
      return NextResponse.json({ error: "AI 沒有回應內容，請確認影片是公開可觀看的，再試一次" }, { status: 502 });
    }

    // 股票名稱與代碼用台股名單核對；名單抓不到時照原文儲存，不擋住摘要
    const directory = await getStockDirectory().catch(() => []);
    const verified = verifyStockCodes(rawSummary, directory);
    const summary = verified.pending + verified.fixed > 0
      ? `${verified.text.trimEnd()}\n\n（股票代碼核對：共 ${verified.checked} 個，系統更正 ${verified.fixed} 個、待確認 ${verified.pending} 個）`
      : verified.text;

    const usage = data?.usageMetadata;
    if (usage) {
      await prisma.tokenUsageLog
        .create({
          data: {
            userId: session.user.id,
            feature: "video-summary",
            model: GEMINI_MODEL,
            promptTokens: usage.promptTokenCount ?? 0,
            completionTokens: usage.candidatesTokenCount ?? 0,
            totalTokens: usage.totalTokenCount ?? 0,
          },
        })
        .catch((e) => console.error("token usage log failed:", e));
    }

    const saved = await prisma.analystVideoSummary.create({
      data: { url, summary },
    });

    return NextResponse.json(saved, { status: 201 });
  } catch (e) {
    console.error("Gemini video summary fetch failed:", e);
    return NextResponse.json({ error: "連線 AI 服務失敗" }, { status: 502 });
  }
}

export async function DELETE(req: NextRequest) {
  const session = await auth();
  if (!session || session.user.role !== "ADMIN") {
    return NextResponse.json({ error: "無權限" }, { status: 403 });
  }

  const { id } = await req.json();
  await prisma.analystVideoSummary.delete({ where: { id } });
  return NextResponse.json({ message: "已刪除" });
}
