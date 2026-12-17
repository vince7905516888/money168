import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

// Telegram 機器人「選單」裡的連結，由後台手動維護
async function isSuperAdmin() {
  const session = await auth();
  return !!session && session.user.role === "ADMIN" && session.user.isSuperAdmin;
}

const denied = () => NextResponse.json({ error: "無權限" }, { status: 403 });
const MAX_ITEMS = 30;

// Telegram 的按鈕只接受完整的公開網址，格式不對會讓整個選單傳不出去，所以存之前先擋
function parseItem(body: { label?: unknown; url?: unknown }): { label: string; url: string } | { error: string } {
  const label = String(body.label ?? "").trim();
  const raw = String(body.url ?? "").trim();
  if (!label || label.length > 40) return { error: "請填寫名稱（40 字以內）" };
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(raw) ? raw : `https://${raw}`);
    if (!/^https?:$/.test(url.protocol) || !url.hostname.includes(".")) throw new Error();
    return { label, url: url.href };
  } catch {
    return { error: "網址格式不對，請貼完整網址，例如 https://example.com" };
  }
}

export async function GET() {
  if (!(await isSuperAdmin())) return denied();
  return NextResponse.json(await prisma.telegramMenuItem.findMany({ orderBy: [{ order: "asc" }, { createdAt: "asc" }] }));
}

export async function POST(req: NextRequest) {
  if (!(await isSuperAdmin())) return denied();
  const item = parseItem(await req.json().catch(() => ({})));
  if ("error" in item) return NextResponse.json(item, { status: 400 });
  if ((await prisma.telegramMenuItem.count()) >= MAX_ITEMS) return NextResponse.json({ error: `最多 ${MAX_ITEMS} 個連結` }, { status: 400 });
  const last = await prisma.telegramMenuItem.findFirst({ orderBy: { order: "desc" } });
  return NextResponse.json(await prisma.telegramMenuItem.create({ data: { ...item, order: (last?.order ?? -1) + 1 } }), { status: 201 });
}

// { ids } 重新排序；{ id, enabled } 啟用／停用；{ id, label, url } 修改內容
export async function PUT(req: NextRequest) {
  if (!(await isSuperAdmin())) return denied();
  const body = await req.json().catch(() => ({}));
  if (Array.isArray(body.ids)) {
    await prisma.$transaction(
      body.ids.slice(0, MAX_ITEMS).map((id: unknown, order: number) => prisma.telegramMenuItem.updateMany({ where: { id: String(id) }, data: { order } }))
    );
    return NextResponse.json({ ok: true });
  }
  let data: { label: string; url: string } | { enabled: boolean };
  if (typeof body.enabled === "boolean") data = { enabled: body.enabled };
  else {
    const item = parseItem(body);
    if ("error" in item) return NextResponse.json(item, { status: 400 });
    data = item;
  }
  const { count } = await prisma.telegramMenuItem.updateMany({ where: { id: String(body.id ?? "") }, data });
  if (count === 0) return NextResponse.json({ error: "找不到這個連結" }, { status: 404 });
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest) {
  if (!(await isSuperAdmin())) return denied();
  const { id } = await req.json().catch(() => ({ id: "" }));
  await prisma.telegramMenuItem.deleteMany({ where: { id: String(id ?? "") } });
  return NextResponse.json({ ok: true });
}
