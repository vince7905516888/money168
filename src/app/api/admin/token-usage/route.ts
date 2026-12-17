import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

// 依「會員＋模型」彙總 TokenUsageLog，供後台「TOKEN使用量」頁面顯示；
// 頁面再依 provider（GPT／Gemini）篩選、合併成每位會員一列。
const providerOf = (model: string) => (/^(gpt|o\d|chatgpt)/i.test(model) ? "GPT" : /^gemini/i.test(model) ? "Gemini" : "其他");

export async function GET() {
  const session = await auth();
  if (!session || session.user.role !== "ADMIN") {
    return NextResponse.json({ error: "無權限" }, { status: 403 });
  }

  const grouped = await prisma.tokenUsageLog.groupBy({
    by: ["userId", "model"],
    _sum: { promptTokens: true, completionTokens: true, totalTokens: true },
    _count: { _all: true },
    _max: { createdAt: true },
    orderBy: { _sum: { totalTokens: "desc" } },
  });

  const users = await prisma.user.findMany({
    where: { id: { in: [...new Set(grouped.map((g) => g.userId))] } },
    select: { id: true, name: true, email: true, role: true },
  });
  const userMap = new Map(users.map((u) => [u.id, u]));

  const rows = grouped.map((g) => {
    const u = userMap.get(g.userId);
    return {
      userId: g.userId,
      name: u?.name ?? "(已刪除帳號)",
      email: u?.email ?? "",
      role: u?.role ?? "",
      model: g.model,
      provider: providerOf(g.model),
      requestCount: g._count._all,
      promptTokens: g._sum.promptTokens ?? 0,
      completionTokens: g._sum.completionTokens ?? 0,
      totalTokens: g._sum.totalTokens ?? 0,
      lastUsedAt: g._max.createdAt,
    };
  });

  // 依功能彙總（智能助理、收據辨識、影片摘要），看得出用量主要花在哪裡
  const byFeature = await prisma.tokenUsageLog.groupBy({
    by: ["feature", "model"],
    _sum: { totalTokens: true },
    _count: { _all: true },
  });
  const features = byFeature.map((f) => ({
    feature: f.feature,
    provider: providerOf(f.model),
    requestCount: f._count._all,
    totalTokens: f._sum.totalTokens ?? 0,
  }));

  const grandTotal = rows.reduce((s, r) => s + r.totalTokens, 0);

  return NextResponse.json({ rows, features, grandTotal });
}
