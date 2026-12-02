'use strict';
/**
 * lib/folder-card.js — 分享整個資料夾的圖（GET /api/folder-card.jpg?dir=…&size=og|portrait）
 *
 *   og        1200×630   LINE、Facebook、Google Chat 的連結預覽（og:image）
 *   portrait  1080×1350  「目錄卡片」：米色紙底、經目兩欄、QR（掃了回到資料夾總覽）
 *
 * 用早安圖同一套畫圖引擎（@napi-rs/canvas，字型由 lib/share-card-server.js 註冊），
 * 紙色與印章沿用早安圖（#f6f0e2、朱印）。畫一張約幾十毫秒，在主執行緒畫；結果依內容快取。
 */

const ShareCard = require('../share-card.js');
const shareCardServer = require('./share-card-server');

const PAPER = '#f6f0e2';
const INK = '#3a3226';
const INK2 = '#5a4e3e';
const MUTED = '#8a7e6e';
const RULE = '#d4c9b6';
const SEAL = '#b8322a';
const SIZES = { og: [1200, 630], portrait: [1080, 1350] };
const SANS = 'Inter, "Noto Sans TC", "Noto Sans CJK TC", sans-serif';
const CACHE_MAX = 40;
const cache = new Map();

function normalizeSize(s) { return s === 'portrait' ? 'portrait' : 'og'; }

function font(weight, px, family) { return `${weight} ${Math.round(px)}px ${family || ShareCard.SERIF}`; }

/** 文字超過寬度就截斷加「…」。 */
function clip(ctx, text, maxW) {
  const s = String(text || '');
  if (ctx.measureText(s).width <= maxW) return s;
  const chars = Array.from(s);
  let lo = 0, hi = chars.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ctx.measureText(chars.slice(0, mid).join('') + '…').width <= maxW) lo = mid; else hi = mid - 1;
  }
  return chars.slice(0, lo).join('') + '…';
}

/** 標題太長時縮字級，最小到 min。 */
function fitFont(ctx, text, weight, px, min, maxW) {
  let size = px;
  ctx.font = font(weight, size);
  while (size > min && ctx.measureText(text).width > maxW) { size -= 4; ctx.font = font(weight, size); }
  return size;
}

function drawSeal(ctx, x, y, s) {
  ctx.save();
  ctx.fillStyle = SEAL;
  const r = s * 0.1;
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.lineTo(x + s - r, y); ctx.quadraticCurveTo(x + s, y, x + s, y + r);
  ctx.lineTo(x + s, y + s - r); ctx.quadraticCurveTo(x + s, y + s, x + s - r, y + s);
  ctx.lineTo(x + r, y + s); ctx.quadraticCurveTo(x, y + s, x, y + s - r);
  ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.fill();
  ctx.fillStyle = PAPER;
  ctx.font = font(700, s * 0.38);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('經', x + s / 2, y + s * 0.3);
  ctx.fillText('目', x + s / 2, y + s * 0.71);
  ctx.restore();
}

function drawQr(ctx, url, x, y, box) {
  const m = ShareCard.qrMatrix(url);
  if (!m) return false;
  const n = m.modules.length;
  const pad = Math.round(box * 0.07);
  const cell = Math.floor((box - pad * 2) / n);
  const size = cell * n;
  const off = Math.round((box - size) / 2);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x, y, box, box);
  ctx.fillStyle = INK;
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (m.modules[r][c]) ctx.fillRect(x + off + c * cell, y + off + r * cell, cell, cell);
  return true;
}

function drawItem(ctx, it, x, y, w, codePx, titlePx) {
  ctx.textBaseline = 'alphabetic';
  let cx = x;
  if (it.code) {
    ctx.font = font(400, codePx, SANS);
    ctx.fillStyle = MUTED;
    ctx.fillText(it.code, cx, y);
    cx += ctx.measureText(it.code).width + codePx * 0.6;
  }
  ctx.font = font(400, titlePx);
  ctx.fillStyle = INK;
  ctx.fillText(clip(ctx, it.title, x + w - cx), cx, y);
}

/**
 * 畫一張資料夾卡。
 * @param {*} ctx 2D context
 * @param {{size:string, name:string, parent:string, count:number, items:{code:string,title:string}[], url:string, siteName:string}} o
 */
function draw(ctx, o) {
  const [W, H] = SIZES[normalizeSize(o.size)];
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'left';
  const items = o.items || [];
  if (normalizeSize(o.size) === 'og') {
    const L = 72, top = 64, colX = 660;
    drawSeal(ctx, L, top, 72);
    ctx.fillStyle = MUTED; ctx.font = font(400, 28); ctx.textBaseline = 'alphabetic';
    if (o.parent) ctx.fillText(clip(ctx, o.parent, colX - L - 40), L, top + 128);
    fitFont(ctx, o.name, 700, 96, 48, colX - L - 40);
    ctx.fillStyle = INK; ctx.fillText(clip(ctx, o.name, colX - L - 40), L, top + 250);
    ctx.fillStyle = INK2; ctx.font = font(400, 32);
    ctx.fillText(`共 ${o.count} 部`, L, top + 312);
    ctx.fillStyle = MUTED; ctx.font = font(400, 24);
    ctx.fillText(clip(ctx, `${o.siteName || 'mdWebview'} · 佛典經論閱讀器`, colX - L - 40), L, H - 56);
    ctx.fillStyle = RULE; ctx.fillRect(colX - 36, 64, 2, H - 128);
    const shown = items.slice(0, 7);
    shown.forEach((it, i) => drawItem(ctx, it, colX, 112 + i * 58, W - colX - 56, 22, 30));
    if (items.length > shown.length || o.count > shown.length) {
      ctx.fillStyle = '#7a6548'; ctx.font = font(400, 26);
      ctx.fillText(`…… 共 ${o.count} 部`, colX, 112 + shown.length * 58);
    }
    return;
  }
  // 直式 1080×1350
  const L = 96, R = W - 96;
  drawSeal(ctx, L, 72, 76);
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = MUTED; ctx.font = font(400, 30);
  if (o.parent) ctx.fillText(clip(ctx, o.parent, R - L), L, 236);
  fitFont(ctx, o.name, 700, 112, 56, R - L);
  ctx.fillStyle = INK; ctx.fillText(clip(ctx, o.name, R - L), L, 372);
  ctx.fillStyle = INK2; ctx.font = font(400, 34);
  ctx.fillText(`共 ${o.count} 部`, L, 438);
  ctx.fillStyle = RULE; ctx.fillRect(L, 482, R - L, 2);
  const colW = (R - L - 48) / 2;
  const rows = 8;
  const shown = items.slice(0, rows * 2);
  shown.forEach((it, i) => {
    const col = i < rows ? 0 : 1, row = i % rows;
    drawItem(ctx, it, L + col * (colW + 48), 560 + row * 70, colW, 22, 34);
  });
  const rest = o.count - shown.length;
  ctx.fillStyle = '#7a6548'; ctx.font = font(400, 28);
  if (rest > 0) ctx.fillText(clip(ctx, `…… 另有 ${rest} 部，掃描 QR 看完整目錄`, R - L - 230), L, 1140);
  const box = 200;
  const hasQr = drawQr(ctx, o.url, R - box, H - 72 - box, box);
  ctx.fillStyle = INK; ctx.font = font(700, 32);
  const textW = R - L - (hasQr ? box + 32 : 0);
  ctx.fillText(clip(ctx, `${o.siteName || 'mdWebview'} 佛典經論閱讀器`, textW), L, H - 122);
  ctx.fillStyle = MUTED; ctx.font = font(400, 26, SANS);
  ctx.fillText(clip(ctx, String(o.url || '').replace(/^https?:\/\//, ''), textW), L, H - 78);
}

/** 能不能畫（伺服器有 @napi-rs/canvas）。 */
function available() { return shareCardServer.available(); }

/**
 * 畫成 JPEG Buffer（依內容快取）。
 * @returns {Promise<Buffer>}
 */
async function render(o) {
  if (!available()) throw new Error('folder card renderer unavailable');
  const size = normalizeSize(o.size);
  const key = JSON.stringify([size, o.name, o.parent, o.count, o.url, o.siteName, (o.items || []).slice(0, 16).map(i => [i.code, i.title])]);
  if (cache.has(key)) { const v = cache.get(key); cache.delete(key); cache.set(key, v); return v; }
  const { createCanvas } = require('@napi-rs/canvas');
  const [W, H] = SIZES[size];
  const canvas = createCanvas(W, H);
  draw(canvas.getContext('2d'), { ...o, size });
  const buf = await canvas.encode('jpeg', 90);
  cache.set(key, buf);
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  return buf;
}

module.exports = { SIZES, normalizeSize, draw, render, available };
