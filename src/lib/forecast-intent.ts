// 智能助理用：判斷使用者這句話是不是在問「股市／個股的未來走勢或股價預測」，
// 是的話改用 GPT 回答（見 openai-forecast.ts），其他問題照舊用 Gemini。
// 用固定規則判斷而不是再叫一次 AI 分類：不花錢、不增加等待時間，結果也可預期。

// 本身就代表在問股價預測，不需要再看有沒有提到股票
const STRONG = /目標價|股價預測|預測股[價市]|(股市|大盤|台股|美股|股價).{0,12}(會|能).{0,4}(漲|跌|反彈|回檔|崩)/;
// 看未來、看方向的說法，需要同時提到股市或個股才算（避免「支出趨勢」「資產走勢」誤判）
const OUTLOOK = /預測|預估|走勢|趨勢|後市|後勢|展望|看漲|看跌|看多|看空|偏多|偏空|多空|[會能].{0,4}[漲跌]|漲到|跌到|漲多少|跌多少|[漲跌]嗎|反彈|回檔|突破|跌破|壓力|支撐|(未來|接下來|明天|明日|下週|下周|下個月|明年|短期|中期|長期).{0,10}(怎麼走|如何|怎樣|表現|行情|方向)/;
const MARKET = /股市|股價|股票|個股|大盤|台股|臺股|美股|加權|櫃買|台指|指數|ETF|費半|半導體|那斯達克|納斯達克|道瓊|標普|S&P|NASDAQ|TAIEX|類股|盤勢/i;
const US_TICKER = /(^|[^A-Za-z0-9])(NVDA|TSLA|AAPL|MSFT|GOOGL?|AMZN|META|AMD|AVGO|TSM|INTC|MU|QQQI?|QQQM|SPY|VOO|VTI|SMH|SOXX|SOXL|TQQQ|PLTR|NFLX)(?![A-Za-z0-9])|輝達|特斯拉|蘋果股|微軟|谷歌|亞馬遜|超微|美光|英特爾/i;
// 個人記帳類的主題，接續提問時看到這些就回到 Gemini
const PERSONAL = /支出|收入|花費|記帳|預算|負債|存款|資產配置|淨資產|房貸|信用卡|保險|定存/;

export const mentionsMarket = (text: string) => MARKET.test(text) || US_TICKER.test(text);
export const mentionsTwIndex = (text: string) => /大盤|台股|臺股|加權|台指|TAIEX|股市|盤勢/i.test(text);

export function isForecastQuestion(
  text: string,
  opts: { mentionsStock: boolean; previousWasForecast: boolean }
): boolean {
  const t = text.trim();
  if (!t) return false;
  if (STRONG.test(t)) return true;
  const aboutMarket = opts.mentionsStock || mentionsMarket(t);
  if (OUTLOOK.test(t) && aboutMarket) return true;
  // 上一則就是預測，接著短短追問（「那台積電呢？」「為什麼？」）視為同一個話題
  return opts.previousWasForecast && t.length <= 30 && !PERSONAL.test(t);
}
