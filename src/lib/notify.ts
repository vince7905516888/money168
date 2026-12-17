import { sendMail } from "@/lib/mailer";
import { sendTelegram } from "@/lib/telegram";

// 通知會員：優先用 Telegram，沒連結或傳送失敗才改寄信。任一種成功就算送達
export async function notifyUser(user: { id: string; email: string }, subject: string, text: string): Promise<boolean> {
  const tg = await sendTelegram(user.id, `${subject}\n\n${text}`);
  if (tg.ok) return true;
  const mail = await sendMail(user.email, `【MoneyFlow】${subject}`, text);
  if (!mail.ok) console.error(`[notify] 通知未送達：Telegram ${tg.error}；寄信 ${mail.error}`);
  return mail.ok;
}
