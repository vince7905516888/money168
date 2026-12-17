import { after, NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { broadcastHighlight, formatHighlight } from "@/lib/highlight-broadcast";

export async function GET() {
  // 內容僅開放登入會員瀏覽（見前台股市要點頁對未登入訪客的鎖定提示），
  // API 這層也要擋，避免訪客直接呼叫 API 繞過前台的鎖定畫面看到內容。
  const session = await auth();
  if (!session) return NextResponse.json({ error: "請先登入" }, { status: 401 });

  const items = await prisma.videoHighlight.findMany({
    orderBy: [{ pinned: "desc" }, { date: "desc" }, { createdAt: "desc" }],
  });
  return NextResponse.json(items);
}

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session || session.user.role !== "ADMIN") {
    return NextResponse.json({ error: "無權限" }, { status: 403 });
  }

  const { date, title, content, url } = await req.json();
  if (!date || !content?.trim()) {
    return NextResponse.json({ error: "請填寫日期與重點內容" }, { status: 400 });
  }

  const item = await prisma.videoHighlight.create({
    data: {
      date: new Date(date),
      title: title?.trim() || null,
      content: content.trim(),
      url: url?.trim() || null,
    },
  });
  // 同步到 Telegram；只在新增時傳，修改與置頂不重傳，傳送失敗不影響新增
  after(() => broadcastHighlight(formatHighlight(item)).catch((e) => console.error("[highlight] 同步失敗:", e)));
  return NextResponse.json(item, { status: 201 });
}

export async function PUT(req: NextRequest) {
  const session = await auth();
  if (!session || session.user.role !== "ADMIN") {
    return NextResponse.json({ error: "無權限" }, { status: 403 });
  }

  const { id, date, title, content, url, pinned } = await req.json();
  if (!id) return NextResponse.json({ error: "缺少 id" }, { status: 400 });

  const updated = await prisma.videoHighlight.update({
    where: { id },
    data: {
      ...(date !== undefined && { date: new Date(date) }),
      ...(title !== undefined && { title: title?.trim() || null }),
      ...(content !== undefined && { content: content.trim() }),
      ...(url !== undefined && { url: url?.trim() || null }),
      ...(pinned !== undefined && { pinned }),
    },
  });
  return NextResponse.json(updated);
}

export async function DELETE(req: NextRequest) {
  const session = await auth();
  if (!session || session.user.role !== "ADMIN") {
    return NextResponse.json({ error: "無權限" }, { status: 403 });
  }

  const { id } = await req.json();
  await prisma.videoHighlight.delete({ where: { id } });
  return NextResponse.json({ message: "已刪除" });
}
