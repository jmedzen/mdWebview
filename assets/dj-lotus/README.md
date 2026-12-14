# 大覺精舍蓮花（圖片版）

這是大覺精舍網站（mahabodhi.co）首頁那朵會換色的大蓮花，圖片版素材，準備給 mdWebview 日後使用。

**目前還沒有接進 mdWebview 的任何頁面**：`index.html`、`sw.js`、`Dockerfile` 都沒有登記這個資料夾，部署時不會帶進映像檔。要放在哪裡、怎麼放，之後再決定。

## 來源

取自 `jmedzen/mbweb` 的 `public/`（大覺精舍網站），CSS 改寫自該站 `public/index.html` 的 `.lot-stack`／`.ref-stack`／`.lp-stk` 段落，class 與 keyframes 都改成 `dj-lotus` 前綴。

藍色兩張在原站的檔名不同，這裡改名統一：

| 這裡 | 原站 |
|---|---|
| `img/lotus-fx-blue.webp` | `lotus-hero.webp` |
| `img/lotus-fx-blue-r.webp` | `lotus-reflect.webp` |

其餘 `lotus-fx-<顏色>.webp`／`lotus-fx-<顏色>-r.webp` 檔名照舊。

## 檔案

```
assets/dj-lotus/
├── README.md     本說明
├── lotus.css     蓮花樣式（八色輪替、浮動、倒影、減少動態）
├── demo.html     獨立示範頁，直接用瀏覽器打開即可看效果
└── img/          16 張 webp
    ├── lotus-fx-<顏色>.webp     花朵，1600×1118，約 135–143 KB
    └── lotus-fx-<顏色>-r.webp   倒影，1600×375，約 30–32 KB
```

顏色順序（也是輪替順序）：`blue` 藍 → `violet` 紫 → `pink` 粉 → `red` 紅 → `orange` 橙 → `yellow` 黃 → `green` 綠 → `cyan` 青。

## 用法

```html
<link rel="stylesheet" href="assets/dj-lotus/lotus.css">

<div style="width:480px">            <!-- 寬度由外層決定 -->
  <div class="dj-lotus dj-lotus--line">
    <span class="dj-lotus__stack">
      <img src="assets/dj-lotus/img/lotus-fx-blue.webp"   width="1600" height="1118" alt="一朵在水面上發光的蓮花">
      <img src="assets/dj-lotus/img/lotus-fx-violet.webp" width="1600" height="1118" alt="" decoding="async" fetchpriority="low">
      <!-- pink, red, orange, yellow, green, cyan 依序 -->
    </span>
    <span class="dj-lotus__reflect" aria-hidden="true">
      <img src="assets/dj-lotus/img/lotus-fx-blue-r.webp"   width="1600" height="375" alt="">
      <img src="assets/dj-lotus/img/lotus-fx-violet-r.webp" width="1600" height="375" alt="" decoding="async" fetchpriority="low">
      <!-- 其餘倒影依同樣順序 -->
    </span>
  </div>
</div>
```

完整八張的寫法見 `demo.html`。

| class | 作用 |
|---|---|
| `.dj-lotus` | 外框，寬度撐滿父元素，高度依花朵比例 |
| `.dj-lotus__stack` | 花朵八張疊放；第 1–8 張依序輪替，一輪 56 秒；整疊上下浮動（8 秒） |
| `.dj-lotus__reflect` | 倒影八張，從水面線（花朵高度 88.9%）往下，和花朵同步換色、反向浮動 |
| `.dj-lotus--line` | 選用，畫一條淡金色水面細線 |

注意：

- 輪替靠 `:nth-child`，圖片的**數量與順序**要和上面一樣，花朵與倒影要同一順序才會同色。
- 倒影會超出 `.dj-lotus` 下緣約花朵寬度的 20%，外層要留空間（`demo.html` 用 `padding-bottom` 留）。
- 系統設定「減少動態」（`prefers-reduced-motion: reduce`）時，停止浮動與換色，只顯示藍色。
- 原站的水波（WebGL 倒影）、光暈、漣漪、深色模式光暈沒有搬過來，這裡只有圖片版的花與倒影。
