import { prisma } from "@/lib/prisma";
import { getLineGroupMemberCount, getLineGroupName, LINE_MODES, lineSetting, type LineMode } from "@/lib/line";

// 機器人所在的 LINE 群組：加入群組或群組裡有人發言時記錄下來，
// 後台「LINE 設定」逐一設定每個群組推送哪些股市要點（新群組預設不推送，避免多花則數）。

export async function noteLineGroup(groupId: string): Promise<void> {
  const existing = await prisma.lineGroup.findUnique({ where: { groupId }, select: { active: true } });
  if (existing?.active) return;
  const setting = await lineSetting();
  const name = setting ? await getLineGroupName(setting, groupId) : null;
  await prisma.lineGroup.upsert({ where: { groupId }, create: { groupId, name }, update: { active: true, ...(name ? { name } : {}) } });
}

export async function leaveLineGroup(groupId: string): Promise<void> {
  await prisma.lineGroup.updateMany({ where: { groupId }, data: { active: false } });
}

// 舊版在會員連結裡設定群組推送；還沒出現在群組清單的，沿用當時的設定加進來
export async function syncLinkedGroups(): Promise<void> {
  const links = await prisma.lineLink.findMany({ where: { groupId: { not: null } }, select: { groupId: true, groupName: true, highlightsGroup: true } });
  for (const link of links) {
    const mode = LINE_MODES.includes(link.highlightsGroup as LineMode) ? link.highlightsGroup : "OFF";
    await prisma.lineGroup.upsert({ where: { groupId: link.groupId! }, create: { groupId: link.groupId!, name: link.groupName, mode }, update: {} });
  }
}

// 後台顯示用：順便更新群組名稱與人數（人數決定每次推送算幾則）
export async function listLineGroups() {
  await syncLinkedGroups();
  const setting = await lineSetting();
  const groups = await prisma.lineGroup.findMany({ orderBy: [{ active: "desc" }, { createdAt: "asc" }] });
  return Promise.all(groups.map(async (g) => {
    if (!setting || !g.active) return g;
    const [name, memberCount] = await Promise.all([getLineGroupName(setting, g.groupId), getLineGroupMemberCount(setting, g.groupId)]);
    if ((name && name !== g.name) || (memberCount != null && memberCount !== g.memberCount)) {
      return prisma.lineGroup.update({ where: { id: g.id }, data: { ...(name ? { name } : {}), ...(memberCount != null ? { memberCount } : {}) } });
    }
    return g;
  }));
}
