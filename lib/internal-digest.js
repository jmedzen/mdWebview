'use strict';
/**
 * @file lib/internal-digest.js — 內部文章的新筆記，每天最多寄一封 Email 提醒
 *
 * 每天早上（後台報表的時區，8 點以後第一次檢查）寄給能讀內部文章、Email 已確認、沒有關掉提醒的人：
 * 上次寄信之後別人寫的、而且他還沒看過的筆記、回覆與處理結果有幾則。沒有新的就不寄。
 * 信裡只有則數與回網站的連結，不寫檔名、作者與內容（信會經過外面的寄信服務）。
 * 要不要收在「全部筆記」裡切換（internal_members.digest，預設收）。
 */
const db = require('./db');
const mailer = require('./mailer');
const { IS_SINGLE_USER } = require('./constants');

const HOUR_OF_DAY = 8;
const CHECK_MS = 5 * 60 * 1000;
const DAY_KEY = 'internal.digest.lastDay';
const logger = () => require('./logger').Logger;

function siteUrl() {
  const { config } = require('./config');
  const raw = (process.env.PUBLIC_BASE_URL || '').trim() || ((config.settings && config.settings.siteUrl) || '').trim();
  return /^https?:\/\//i.test(raw) ? raw.replace(/\/+$/, '') : '';
}
const canMail = user => mailer.isConfigured() && !!siteUrl() && !!user.email && !!user.email_verified_at;

function setting(user) {
  return { available: canMail(user), on: !!Number(require('./internal-notes').member(user).digest) };
}
function setOn(user, on) {
  require('./internal-notes').member(user);
  db.getDb().prepare('UPDATE internal_members SET digest = ? WHERE user_id = ?').run(on ? 1 : 0, user.id);
}

function render(total, files) {
  const { config } = require('./config');
  const siteName = (config.settings && config.settings.siteName) || 'mdWebview';
  const mail = mailer.renderMail({
    siteName,
    heading: `內部測試文章有 ${total} 則新的筆記`,
    paragraphs: [`有 ${total} 則你還沒看過的筆記、回覆或處理結果，在 ${files} 篇文章裡。內容不寫在信裡，請登入後看。`],
    actionLabel: '看全部筆記', actionUrl: `${siteUrl()}/#internal-notes`,
    footer: '每天最多寄一封，沒有新的就不寄。不想收的話，可以在「全部筆記」裡關掉。'
  });
  return Object.assign(mail, { subject: `${siteName}：內部測試文章有 ${total} 則新的筆記` });
}

let running = false;
/** 到時間就寄；回傳寄了幾封。getFiles：現在有的內部文章（功能關閉時是空的）。 */
async function tick(getFiles, now = Date.now()) {
  if (running || IS_SINGLE_USER || !db.isAvailable() || !mailer.isConfigured() || !siteUrl()) return 0;
  const reports = require('./reports');
  const t = reports.tzParts(now, reports.getSettings().timezone);
  const day = `${t.y}-${t.m}-${t.d}`;
  if (t.h < HOUR_OF_DAY || db.getSetting(DAY_KEY) === day) return 0;
  running = true;
  let sent = 0;
  try {
    const have = new Set((await getFiles()).map(f => f.relPath));
    if (!have.size) return 0;
    db.setSetting(DAY_KEY, day); // 先記再寄：寄失敗不會每 5 分鐘重寄
    const notes = require('./internal-notes');
    const d = db.getDb();
    for (const user of d.prepare("SELECT * FROM users WHERE status = 'active' AND (role = 'admin' OR is_tester = 1)").all()) {
      const m = notes.member(user, now);
      if (!Number(m.digest) || !canMail(user)) continue;
      const fresh = Object.entries(notes.unread(user, Number(m.mailed_at) || 0)).filter(([p]) => have.has(p));
      const total = fresh.reduce((n, [, c]) => n + c, 0);
      if (!total) continue;
      const mail = render(total, fresh.length);
      const r = await mailer.send({ to: user.email, subject: mail.subject, text: mail.text, html: mail.html, tag: 'internal-digest' });
      if (!r.ok) continue; // 這些明天再一起寄
      d.prepare('UPDATE internal_members SET mailed_at = ? WHERE user_id = ?').run(now, user.id);
      sent++;
    }
    if (sent) logger().info('Internal', `Internal notes digest sent to ${sent} account(s)`);
  } catch (err) {
    logger().error('Internal', 'Internal notes digest failed', err);
  } finally { running = false; }
  return sent;
}

let timer = null;
function start(getFiles) {
  if (timer || IS_SINGLE_USER || process.env.NODE_TEST_CONTEXT) return;
  timer = setInterval(() => { tick(getFiles).catch(() => {}); }, CHECK_MS);
  if (timer.unref) timer.unref();
}

module.exports = { HOUR_OF_DAY, siteUrl, setting, setOn, tick, start };
