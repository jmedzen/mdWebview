# 🏗️ mdWebview — Architecture Reference

> **目的**：讓 AI 模型與開發者在 **不需要通讀近四萬行程式碼**（v5.4.0 dev：`app.js` 25,393、`server.js` 6,893、`style.css` 15,389、`index.html` 3,561，加上 `lib/` 44 個模組、根目錄 11 個前端／Worker 檔）的情況下，快速理解整個系統的架構、資料流與關鍵設計決策。
>
> 第一次看這份文件：先讀 [§0 檔案配置與資料位置](#0-檔案配置與資料位置v4310)，再依需要跳到各節。開發、測試、部署與分支流程見 [§23](#23-開發測試部署與分支流程)。朗讀、聽經目錄、罕見字與無障礙是 v4.33 起新增的子系統，見 [§24](#24-朗讀tts)–[§27](#27-無障礙voiceover與螢幕鍵盤)。v5.2.8–v5.4.0 新增的資料夾總覽見 [§6.1](#61-資料夾總覽與分享資料夾v53x376)，整頁心智圖見 [§20.1](#201-整頁心智圖科判與大綱v53x378381383)，全站觸控與動態規範見 [§16.5](#165-觸控動態陰影與字級的全站規範v53x)。

---

## 目錄

0. [檔案配置與資料位置](#0-檔案配置與資料位置v4310)
1. [系統架構總覽](#1-系統架構總覽)
2. [請求路由決策樹](#2-請求路由決策樹)
   - [2.1 Sitemap 防抖與 Stale-While-Revalidate 機制](#21-sitemap-防抖與-stale-while-revalidate-機制)
3. [資料流：頁面載入](#3-資料流頁面載入)
4. [資料流：大型檔案虛擬化](#4-資料流大型檔案虛擬化)
5. [資料流：全文搜尋](#5-資料流全文搜尋)
   - [5.1 辭典全文搜尋：游標分頁模型](#51-辭典全文搜尋游標分頁模型)
   - [5.2 已知限制：辭典詞條邊界造成多詞鄰近查詢漏失](#52-已知限制辭典詞條邊界造成多詞鄰近查詢漏失)
   - [5.3 字組比對：簡繁變體互相命中](#53-字組比對簡繁變體互相命中v3110)
   - [5.4 辭典釋義面板](#54-辭典釋義面板v520292295)
6. [首頁（晨嵐）與公告](#6-首頁晨嵐與公告)
   - [6.1 資料夾總覽與分享資料夾](#61-資料夾總覽與分享資料夾v53x376)
7. [使用者偏好與排版控制](#7-使用者偏好與排版控制)
   - [7.1 集中式常數池與安全儲存封裝](#71-集中式常數池與安全儲存封裝)
   - [7.2 偏好備份與還原機制](#72-偏好備份與還原機制)
   - [7.3 簡繁字形一併比對依瀏覽器語言自動啟用](#73-簡繁字形一併比對依瀏覽器語言自動啟用v3103)
   - [7.4 繁／簡顯示切換](#74-繁簡顯示切換v3107)
8. [後端模組架構與 API 路由索引](#8-後端模組架構與-api-路由索引)
   - [8.1 lib/ 原生模組職責劃分](#81-lib-原生模組職責劃分)
   - [8.2 server.js 段落分區表](#82-serverjs-段落分區表section-map)
   - [8.3 server.js API 路由索引表](#83-serverjs-api-路由索引表)
9. [app.js 前端架構與 State 物件說明](#9-appjs-前端架構與-state-物件說明)
   - [9.1 段落索引與通用 Helper](#91-段落索引與通用-helper)
   - [9.2 State 物件欄位一覽](#92-state-物件欄位一覽)
10. [config.json 設定欄位一覽](#10-configjson-設定欄位一覽)
    - [10.1 環境變數總表](#101-環境變數總表)
11. [關鍵常數速查](#11-關鍵常數速查)
12. [Worker Thread 架構](#12-worker-thread-架構)
13. [安全性設計](#13-安全性設計)
14. [CI/CD 與自動化維護工作流程](#14-cicd-與自動化維護工作流程)
15. [前端高並發與競態防護設計](#15-前端高並發與競態防護設計)
16. [CSS 樣式系統與響應式斷點設計](#16-css-樣式系統與響應式斷點設計)
    - [16.4 首頁垂直溢出防護](#164-首頁垂直溢出防護v3102)
    - [16.5 觸控、動態、陰影與字級的全站規範](#165-觸控動態陰影與字級的全站規範v53x)
17. [PWA 安裝引導](#17-pwa-安裝引導v3101)
18. [為何 app.js / server.js 不做模組化重構](#18-為何-appjs-serverjs-不做模組化重構)
19. [使用者帳號](#19-使用者帳號v3126)
    - [19.1 資料與 session](#191-資料與-session)
    - [19.2 防濫用](#192-防濫用)
    - [19.3 條款頁面](#193-條款頁面)
    - [19.4 尚未包含（下一階段）](#194-尚未包含下一階段)
    - [19.5 活躍使用者統計](#195-活躍使用者統計v527333)
20. [科判側欄](#20-科判側欄v4200)
    - [20.1 整頁心智圖（科判與大綱）](#201-整頁心智圖科判與大綱v53x378381383)
21. [後台介面結構](#21-後台介面結構v4310)
22. [資料流總覽：一份經文從磁碟到畫面](#22-資料流總覽一份經文從磁碟到畫面)
23. [開發、測試、部署與分支流程](#23-開發測試部署與分支流程)
24. [朗讀（TTS）](#24-朗讀tts)
    - [24.12 後台頁與預先生成](#2412-後台頁與預先生成第四階段)
    - [24.15 讀音表的維護](#2415-讀音表的維護libtts-lexicon-buddhisttxt)
25. [聽經目錄](#25-聽經目錄)
26. [罕見字：顯示與朗讀](#26-罕見字顯示與朗讀)
27. [無障礙（VoiceOver）與螢幕鍵盤](#27-無障礙voiceover與螢幕鍵盤)
28. [對讀](#28-對讀2026-12)
29. [互動網頁](#29-互動網頁pagehtml2026-12)
30. [白骨觀 3D 骨骼頁](#30-白骨觀-3d-骨骼頁bones2026-12)

---

## 0. 檔案配置與資料位置（v4.31.0）

### 0.1 程式碼

| 位置 | 跑在哪裡 | 內容 |
| :--- | :--- | :--- |
| `server.js` | Node 主執行緒 | HTTP 伺服器與主路由、檔案樹與監視、SEO、爬蟲 SSR、大檔分塊、章節索引、全文 Bigram 索引、辭典索引、首頁推薦與每日經文、早安圖 API、後台維護 API（段落見 §8.2） |
| `lib/`（44 個 JS 模組＋2 份讀音表） | Node | 從 `server.js` 抽出的模組：設定、日誌、統計與時間分格、帳號與 session、寄信、報表、科判、早安圖、朗讀、聽經目錄、資料夾總覽、全文索引存放格式、爬蟲版頁面保護、索引目錄、檔案監視過濾等（逐一見 §8.1）；`tts-lexicon-buddhist.txt`（內建佛經讀音表）、`tts-lexicon-rare.txt`（罕見字讀音表，§26） |
| `render-worker.js` | Node Worker | Markdown → HTML（SSR、`/api/render`、分塊） |
| `index-worker.js` | Node Worker | Bigram 索引建置、章節解析、全文掃描 |
| `lib/share-card-render-worker.js` | Node Worker | 早安圖畫圖（`@napi-rs/canvas`，按需開的執行緒池） |
| `index.html` | 瀏覽器 | 單頁殼：閱讀器、側欄、彈窗，以及整個後台（`#adminShell`，見 §21） |
| `app.js` | 瀏覽器 | 前端主程式（IIFE，§0–§23 段落見 §9）：目錄、閱讀、搜尋、辭典、偏好、書籤與歷程、劃重點、選字彈窗、朗讀（§17c）、資料夾總覽（§17e）、聽經目錄（§17d）、螢幕鍵盤避讓（§20a）、無障礙補強、後台 |
| `style.css` | 瀏覽器 | 全站樣式、八種配色、後台外觀（§31a–§31b 外框與總覽，§31e–§31f 為 v4.31.0 改版） |
| `md-worker.js` | 瀏覽器 Web Worker | 前端備援的 Markdown 解析 |
| `error-report.js` | 瀏覽器 | 讀者端錯誤回報：`<head>` 最先載入，未接住的錯誤與 Promise 失敗送到 `POST /api/client-error`（見 §0.1.2） |
| `boot-guard.js` | 瀏覽器＋Node 測試 | 開機檢查：`<head>` 載入，有 defer 程式沒載到、或拿到沒有 `window.__mdwAppLoaded` 的舊版 `app.js` 時，先攔下開機、確認網站連得上再重新載入（同一分頁最多兩次）；救不回來就照常開機並提示（見 §0.1.2） |
| `audio-join.js` | 瀏覽器＋Node 測試 | 多句朗讀音檔接成一個檔（m4a 重包裝不重編碼；後備 WAV）；`window.AudioJoin`，離線段落「下載音檔」用 |
| `media-lightbox.js` | 瀏覽器 | 圖片燈箱（原 `app.js` §6.5，2026-12 拆出；`window.openMediaLightbox`） |
| `admin-errors.js` | 瀏覽器＋Node 測試 | 後台「近期錯誤」頁（`window.MdwAdminErrors.create(host)`，見 §0.3） |
| `admin-internal.js` | 瀏覽器＋Node 測試 | 後台「網站與經文庫」的內部測試文章卡片：開關、路徑、檢測（`window.MdwAdminInternal.create(host)`，見 §33） |
| `admin-overview.js`、`admin-monitor.js`、`admin-analytics.js`、`admin-search.js`、`admin-settings.js`、`admin-seo.js`、`admin-tts.js`、`admin-listen.js`、`admin-accounts.js`、`admin-announce.js` | 瀏覽器 | 後台各頁（原 `app.js` §21.3–§21.9，2026-12 拆出）：總覽、圖表與硬體監控、記錄與數據分析、⌘K 搜尋、設定表單、SEO、朗讀、聽經目錄、使用者與帳號系統。全部 `create(host)`，**打開後台才載入**（`app.js` 的 `ADMIN_SCRIPTS`／`loadAdminScripts()`，見 §0.1.1） |
| `toast.js`、`wikilinks.js`、`update-watcher.js`、`page-search.js` | 瀏覽器 | 通知訊息、維基連結 `[[ ]]`、新版本偵測、頁內搜尋（原 `app.js` §16、§7、§16.4、§11，2026-12 拆出） |
| `pwa-install.js`、`home-page.js`、`home-share.js`、`search-view.js`、`library-sync-client.js`、`folder-view.js`、`reader-footer.js`、`listen-view.js`、`prefs-backup.js` | 瀏覽器 | PWA 安裝引導、首頁、每日經句分享與早安圖、全文搜尋結果頁、書籤與歷程同步、資料夾總覽、卷終頁尾、聽經目錄、偏好備份（原 `app.js` §16.5、§4、§8b、§14b、§17e、§17f、§17d、§18.5，2026-12 拆出） |
| `suggest-list.js`、`library-lists.js`、`panel-resize.js`、`keyboard-avoid.js`、`ui-icons.js`、`shortcuts-help.js`、`mobile-tab-bar.js`、`abide.js` | 瀏覽器 | 首頁推薦清單、最近閱讀與書籤列表、側欄拖拉寬度、iPad／iPhone 螢幕鍵盤避讓、介面線條圖示、鍵盤快捷鍵一覽、手機底部分頁列（原 `app.js` §3、§15、§17、§19、§20a、§22，2026-12 拆出） |
| `virtual-toc.js` | 瀏覽器 | 大檔大綱：可能有幾萬條，只畫看得到的幾十列（原 `app.js` §7 一段，2026-12-29 拆出）。標題會換行，每列高度不同：先用 `row-heights.js` 估行數，畫出後 `settleTocHeights()` 量實際高度更正；側欄寬度或字級一變由 `ResizeObserver` 觸發重算，最上面那一條停在原處 |
| `row-heights.js` | 瀏覽器＋Node 測試 | 高度不一的長清單（2026-12-29）：`lineCount`（估一段標題排成幾行）、`offsets`、`indexAt`；大檔大綱與科判樹（`kepan-sidebar.js`）共用。改 `.toc-item-row.virtual`、`.kepan-row` 的行高或上下 padding 時，兩個檔裡的 `LINE`、`PAD_Y` 要一起改 |
| `title-card.js` | 瀏覽器＋Node 測試 | 標題列的經名（桌機目錄一行、經名一行；手機經名兩行，省略中間、保留卷次）、標題列底邊的閱讀進度線，以及點經名打開的「本篇小卡」`#titleCardOverlay`：完整經名、每層目錄、同目錄上下篇、大綱或科判、書籤、對讀、分享。`#headerActiveFile` 開著經文時有 `.is-doc`；首頁、資料夾總覽、聽經、全文搜尋由各自的檔案寫成單行文字。純函式 `splitTitle`／`folderLevels`／`fitMiddle` 供測試；對讀時經名下的編號與譯者由 `bylineOf`／`subLabel` 取出（2026-12-22，原 `app.js` `updateActiveFileUI`） |
| `reading-spot.js` | 瀏覽器＋Node 測試 | 讀到哪一行（2026-12-27）：存進度時記畫面最上面那一行所在段落的行號，與段內捲過的比例 `off`（只存本機 `mdw-reading-spot`，最多 100 篇）；對讀還原時 `topFor` 反算回同一行。純函式 `lastAbove`／`offsetIn`／`offOf`／`put` |
| `split-view.js` | 瀏覽器＋Node 測試 | 對讀：左右或上下同時開兩篇或三篇（2026-12-22，見 §28）。`window.mdwSplit` 是主頁的介面，內嵌頁另有 `window.mdwPane`；純函式 `parseSplit`／`splitUrl`／`normalizePrefs`／`moveDivider`／`isPhoneDevice` 供測試 |
| `split-menu.js` | 瀏覽器＋Node 測試 | 對讀每一篇標題列的「⋯」選單（`#splitMenuOverlay`；手機從下方滑出）與「同一品」的辨認：純函式 `pinName`／`pinAt`／`findPin`（2026-12-25，§28.5） |
| `split-search.js` | 瀏覽器＋Node 測試 | 對讀時頁內搜尋找正在讀的那一篇，或「兩篇一起」（`#pageSearchBoth`）；純函式 `step`／`label`（2026-12-25，§28.5） |
| `split-side.js` | 瀏覽器＋Node 測試 | 對讀時左側欄的大綱／科判跟著正在讀的那一篇（`#splitMirror`）、檔案樹標出每一篇（2026-12-25，§28.5） |
| `numbered-outline.js` | 瀏覽器＋Node 共用 | 數字科號的大綱：深過六層、寫成粗體的科（`**3-4-1-1　科名**`）也列進大綱與大綱心智圖（2026-12-22，見 §20.1；伺服器由 `lib/numbered-passages.js` 引用） |
| `block-ids.js` | 瀏覽器＋Node 共用 | Obsidian 段落記號（行末的「 ^36-091」，2026-12-27）。`mark`（三份渲染器）把段末的記號去掉，「數字-數字」的段號在段首放空標記 `<span class="para-no" data-no="36-091">`，號碼由 CSS `::before` 畫出，不是內文的字，劃線、搜尋、複製、朗讀的字位不變；其他記號不顯示。`strip`／`stripLine` 只去掉記號，用在搜尋摘要（`lib/text.js`）、科判與心智圖摘錄（`lib/kepan.js`）、朗讀（`tts-segment.js`）、筆記匯出（`highlights.js`）、早安圖選句、每日經句、資料夾簡介、網頁簡介。標題、表格、程式碼區塊與 `$$` 公式不動；全文索引照原檔，所以搜「36-091」找得到那一段。頁內搜尋（2026-12-29）：輸入段號（`parseNo`、`noRank`）找到那一段：只打段的號碼時整個號碼相同才算、前面的 0 不計（055、55 → 04-055、04-055b，不找 155；幾卷都有就依序列出），有卷時可只打到一半（04-05 → 04-050…），4-55 也找到 04-055。那一段排第一、內文有這些數字的地方排在最後；一般檔比對 `.para-no` 標記並加 `.para-no-hit`，大檔由 `/api/search-file` 回傳 `no`（`numbers`）；內文的比對不含記號裡的數字（`mask`）。關掉「顯示段號」時只露出找到的那一個 |
| `para-no.js` | 瀏覽器 | 段號小字的開關（偏好設定「外觀 › 顯示段號」，預設開；存 localStorage `mdWebview-para-no`，`i18n/boot.js` 開機前先掛 `data-para-no="off"`） |
| `simple-mode.js` | 瀏覽器＋Node 測試 | 簡易模式（大字、大按鈕的首頁與閱讀頁）與字級的級距（2026-12-24，見 §31） |
| `first-choice.js` | 瀏覽器 | 第一次開首頁先選「大字簡易版」或「完整版」（2026-12-25，見 §31） |
| `internal-library.js` | 瀏覽器＋Node 測試 | 內部測試文章：側欄「內部測試」、`internal:` 路徑、網址、邀請連結（2026-12-29，見 §33） |
| `internal-notes.js` | 瀏覽器 | 內部測試文章的共用註解：選字寫註解、內文虛線、清單面板（2026-12-30，見 §33） |
| `html-page.js` | 瀏覽器＋Node 測試 | 互動網頁：檔名結尾 `.page.html` 的檔案，放進隔離的內嵌頁原樣打開（2026-12-22，見 §29） |
| `page-marks.js` | 瀏覽器＋Node 測試 | 互動網頁的劃線與筆記，閱讀器這一半（2026-12-29，見 §29.5）；頁面裡那一半是 `lib/html-page-marks.js` |
| `text-anchor.js` | 瀏覽器＋Node 共用 | 文字定位（`makeAnchor`、`locate`），從 `highlights.js` 搬出；`lib/html-page.js` 也把它放進互動網頁 |
| `selection-popup.js` | 瀏覽器 | 選字小選單（原 `app.js` §22 一段） |
| `bone-view.js`、`bone-voice.js`、`bone-names.js`、`bone-pose.js`、`bone-scatter.js`、`bone-frame.js`、`bone-view.css`、`bone-link.js` | 瀏覽器＋Node 測試 | 白骨觀 3D 骨骼頁 `/bones`（2026-12-22，見 §30）。前六個只有那一頁載入；`bone-link.js` 在閱讀器載入，負責通往那一頁的入口 |
| `settings-tabs.js` | 瀏覽器 | 偏好設定視窗的開啟與分頁切換（原 `app.js` §20、§21 各一段，2026-12 拆出，見 §19） |
| `global-keys.js` | 瀏覽器 | 全站鍵盤快捷鍵：Esc 逐層關閉（一次只關最上層：關掉東西的處理要 `preventDefault()`，其他 Esc 處理先看 `e.defaultPrevented`）、Ctrl/⌘ F、Ctrl/⌘ ＋／−／0 字級、後台 ⌘K／⌘S、Alt D 辭典、Alt B 左側欄、Alt PageUp／PageDown 上下篇、閱讀頁 / 全文搜尋、偏好設定「單鍵快捷鍵」總開關（`singleKeysEnabled()`，存在 localStorage，關掉時 ? / M [ ] J K N P 不作用）；另提供 `MdwGlobalKeys.isImeKey(e)`（中文輸入法選字中的按鍵，含 Safari 的 keyCode 229）與 `anyDialogOpen()`（全站單鍵在對話框開著時不作用）（原 `app.js` §20 一段，2026-12 拆出） |
| `highlight-ui.js`、`notes-panel.js`、`tts-player.js`、`account-ui.js` | 瀏覽器 | 劃重點與筆記（劃線、筆記編輯、頁邊記號、我的筆記搜尋）、本篇筆記側欄與書籤／歷程抽屜、朗讀播放器（含離線整篇與段落）、登入與我的帳號（原 `app.js` §17b、§17c、§21.7，2026-12 拆出；風險中，需在手機與 iPad 實測） |
| `related-sites.js` | 瀏覽器＋Node 測試 | 相關網站：首頁頁尾區塊與卷終最後一行（`window.MdwRelatedSites`；設定 `settings.relatedSites`，後端整理在 `lib/related-sites.js`） |
| `kepan-sidebar.js` | 瀏覽器 | 科判側欄（`window.MdwKepan`，見 §20） |
| `kepan-mindmap.js` | 瀏覽器＋Node 測試 | 整頁心智圖：科判樹或大綱標題（`window.MdwMindmap`；上半部純函式供 Node 測試 require，見 §20.1） |
| `tts-segment.js` | 瀏覽器＋Node 共用 | 朗讀的標準斷句、章節後備、選取吸附（純函式，`MdwTtsSegment`；見 §24） |
| `highlights.js` | 瀏覽器＋Node 共用 | 劃重點的定位與合併規則（純函式，`MdwHighlights`；伺服器由 `lib/library-store.js` 引用） |
| `library-sync.js` | 瀏覽器＋Node 共用 | 書籤與歷程的同步規則（last-write-wins＋墓碑，`MdwLibrarySync`） |
| `share-card.js` | 瀏覽器＋Node 共用 | 早安圖版型與繪圖（伺服器用 `@napi-rs/canvas`，瀏覽器用 `<canvas>` 當備援） |
| `sw.js`、`manifest.json` | 瀏覽器 | Service Worker 離線快取、PWA 設定 |
| `i18n/` | 瀏覽器 | 繁簡顯示（`display-script.js`）、字組比對表（`search-variants.js`，由 `tools/build-search-variants.js` 產生）、介面字串（`zh-TW.js`／`zh-CN.js`） |
| `vendor/` | 瀏覽器 | 自帶的第三方程式：KaTeX、Pele（Mermaid 語法圖表）、OpenCC、`qrcode`、手寫體字型、罕見字後備字型 `fonts/rare/`（mdRare，§26） |
| `tests/` | 開發 | `node --test` 測試（118 個檔案）；`tests/fixtures/make-test-corpus.js` 產生測試用經文庫；`tests/helpers/corpus.js` 的 `skipUnlessCorpus()` 讓需要真實經文的測試在缺檔時記為略過 |
| `tools/` | 開發 | `build-search-variants.js`、`sim-pic-pick.js`（早安圖挑圖機率模擬）、`rare-chars/`（掃語料、建罕見字子集字型與讀音表，Python；§26） |
| `Dockerfile`、`docker-compose.yml`、`docker-entrypoint.sh` | 部署 | 見 §23.3 |
| `.github/workflows/` | CI | `docker-image.yml`（建映像）、`cleanup-ghcr.yml`（清舊映像），見 §14 |

### 0.1.1 前端拆檔（2026-12 起）

`app.js`（原約 2.9 萬行，2026-12 拆到約 2.3 萬行）與 `style.css`（約 1.6 萬行）不一次大改，**碰到哪裡就拆哪裡**：

1. **新功能**：前端程式寫在新的獨立檔，不再加進 `app.js`（例：`admin-errors.js`）。
2. **改舊功能**：順手把那一段搬出去，行為不變，原封不動搬（例：`media-lightbox.js` 原 §6.5）。一次只搬一段，搬完跑完整測試。
3. **檔案寫法**：IIFE；需要 `app.js` 內部工具時用工廠函式 `create(host)`，由 `app.js` 把要用的函式（`escHtml`、`showToast`…）傳進去，不去讀 `app.js` 的變數；不需要的就直接掛 `window.xxx`。純函式另外 `module.exports` 給 Node 測試。
4. **新檔四處登記**（後台檔 `admin-*.js` 不放 `index.html` 也不放 `sw.js`，讀者用不到）：`index.html` 在 `app.js` 之前 `<script defer>`（帶 `?v=__APP_VERSION__`）、`sw.js` 的 `SHELL_ASSETS`、`Dockerfile` 的 `COPY`、`app.js` 檔頭「拆出去的獨立檔案」清單；並加一個測試鎖住這四處。少用的程式可延後：`index.html` 寫成 `<script type="text/lazy" src="xxx.js?v=__APP_VERSION__"></script>`，由 `lazy-scripts.js` 在畫面出現、閒置後載入；用到的地方先 `MdwLazy.ensure('xxx.js')`。
   **後台檔例外**：`admin-*.js` 不放進 `index.html`，改列在 `app.js` 的 `ADMIN_SCRIPTS`；`openSettingsOverlay()` 一開始 `await loadAdminScripts()`，一般讀者不用下載（約 126 KB gzip）。在後台以外的地方要用後台函式（例：朗讀列的「重新生成這一句」），先 `await loadAdminScripts()`；全站都會呼叫的轉接（`isAdminSearchOpen`、`closeAdminSearch`）在還沒建立時直接回傳，不觸發載入。登記由 `tests/test-frontend-split.test.js` 檢查。
5. **會變的值不能直接傳**：`app.js` 裡用 `let` 宣告、之後會重新指定的變數（例 `adminCurrentPage`、`_lastAdminSettings`、計時器）不能放進 `host`，否則拆出的檔只拿到當下的值；改傳讀取／寫入函式（`getAdminCurrentPage()`、`setLastAdminSettings()`）。兩邊共用、只改屬性的物件（`ttsAdmin`、`hwLoad`）留在 `app.js` 宣告再傳進去。
6. **測試**：讀前端原始碼的測試用 `tests/helpers/frontend-src.js` 的 `readFrontendSrc()`（拆出的檔在前、`app.js` 在後），新檔加進它的 `SPLIT_FILES`。
7. **CSS 暫不拆**：每多一個 `<link>` 就多一個擋住畫面的下載（手機上明顯），等有建置步驟再說；新功能的樣式先加在 `style.css` 檔尾自成一段。
8. **經文先行**（`boot-doc.js`，2026-12-23）：從 `/?file=` 開經時，伺服器在 `<head>` 放經文與 `/api/admin/status` 的預先下載標籤（`lib/index-preload.js`）；`boot-doc.js` 對到同一部經就先不顯示首頁、不載字型，`app.js` `init()` 先 `openFile` 再 `loadTree`。經文顯示時 `endContentLoading()` 呼叫 `MdwBootDoc.shown()` 放行其他下載。因此 `openFile` 不能假設目錄樹已經載好。

### 0.1.2 近期錯誤（2026-12）

- 伺服器：`lib/logger.js` 的 `Logger.error` 透過 `setErrorSink` 交給 `lib/error-store.js`；同類錯誤（來源＋標籤＋訊息，數字視為相同＋位置）合併成一組，最多 200 組、2,000 次事件，存 `LOG_DIR/errors.json`（5 秒去抖，關機時寫入）。
- 讀者端：`error-report.js` 收 `error` 與 `unhandledrejection`，每頁同類只送一次、最多 5 筆，離線不送；不送資源載入失敗、擴充套件、`Script error.`、`AbortError`。`POST /api/client-error` 只收同源、每 IP 每小時 30 筆、爬蟲不收；頁面只留路徑（與 `?file=`），UA 只留「瀏覽器・系統」。
- 程式沒載到（2026-12-27）：`boot-guard.js` 自動重新載入時，連帶的錯誤不送；試過兩次仍失敗才回報一筆「程式載入失敗：檔名」。`sw.js` 的 `otherVersionOrFail()` 在有網路時不拿舊版程式充數（回 504），交給 `boot-guard.js` 處理。
- 後台：「系統 › 近期錯誤」（`GET /api/admin/errors`、`POST /api/admin/errors/clear`），導覽燈號近 24 小時有錯誤就黃燈；每日／每週報表信加「🚨 錯誤」段落（次數與最常發生的 5 種）。

唯一的 npm 依賴是 `marked`（伺服器端渲染）與 `@napi-rs/canvas`（伺服器畫早安圖，載入失敗時改由瀏覽器畫）；HTTP、SQLite（`node:sqlite`）、Worker 都用 Node 內建模組，需 Node 24 以上。

### 0.2 執行時的資料

| 資料 | 預設位置（Docker 容器內） | 決定方式 | 要備份嗎 |
| :--- | :--- | :--- | :--- |
| 經文庫（`.md`、圖片、PDF） | `/data/md` | `config.json` 的 `settings.mdRoot`；不存在或是空目錄時依序試 `MD_ROOT`、`/data/md`、`/data`、`<程式目錄>/md`（`lib/config.js` `getMdRoot()`） | 自行管理 |
| 辭典 | `/data/dicts` | `settings.dictionaryPath`（預設 `DICTIONARY_PATH`，否則經文庫旁的 `dicts/`）；`settings.dictionaryEnabled` 關閉時辭典 API 一律 404 | 自行管理 |
| 網站設定 | `/data/config.json` | `CONFIG_PATH`（見 §10） | ✅ |
| 帳號資料庫 | `/data/users.db`（WAL：`-wal`、`-shm`） | `USERS_DB_PATH`，預設與 `config.json` 同目錄 | ✅ |
| 帳號資料庫每日備份 | `/data/backups/` | `DB_BACKUP_DIR` | ✅ |
| 後台填入金鑰的加密金鑰 | `/data/secrets.key` | 與 `users.db` 同目錄（`lib/integrations.js`） | ✅ 與資料庫一起 |
| 每日經文資料夾 | `/data/sutra-quote/` | `SUTRA_QUOTE_DIR`（相對路徑以 `config.json` 所在目錄為基準） | ✅ |
| 早安圖背景圖庫 | `/data/pic-card/` | `PIC_CARD_DIR` | ✅ |
| 早安圖字型 | `/data/fonts/` → `/app/fonts/`（建置時下載 Noto Serif TC）→ `vendor/fonts/` | `SHARE_CARD_FONT_DIR` 優先 | 選擇性 |
| 存取日誌與統計 | `/data/logs/`（`access-*.jsonl`、`analytics-aggregates.json`） | `LOG_DIR` | 想留統計就備份 |
| 索引快取 | `/data/index/`（`search-index-cache.bin`〔主庫，BGX9 緊湊格式，§5〕、`dict-index-cache.bin`、`section-index-cache.bin`、`dict-section-index-cache.bin`） | `INDEX_DIR`；v4.19.0 以前在 `LOG_DIR`，啟動時自動搬（`lib/index-dir.js`） | 不必，可重建 |
| 朗讀音檔快取 | `/data/tts-cache/`（`blobs/`、`tmp/`、`tts.db`） | `TTS_CACHE_DIR`、上限 `settings.tts.cacheMb`（預設 20480，`TTS_CACHE_MB` 優先） | 建議（可重生但很花 GPU 時間） |
| 朗讀讀音字典 | `/data/tts-lexicon.txt` | `TTS_LEXICON_PATH`（預設與 `config.json` 同目錄） | ✅ |
| 早安圖成品快取 | `/data/index/share-card/` | `SHARE_CARD_CACHE_DIR`（`off` 關閉）、上限 `SHARE_CARD_CACHE_MB`（預設 200） | 不必 |

非 Docker 執行時，以上 `/data` 換成 `MDW_USER_DATA`（預設為程式目錄）。

---

## 1. 系統架構總覽

```mermaid
flowchart TD
    subgraph Client ["🌐 前端客戶端 (Browser SPA & PWA)"]
        UI["使用者介面 (UI View)\n響應式閱讀器 / 抽屜 / 彈窗"]
        StateStore["前端狀態與安全儲存\napp.js state + storage 工具 + STORAGE_KEYS"]
        SW["⚙️ Service Worker (sw.js)\nCache-first Shell / 離線快取"]
        MDWorker["Markdown Web Worker\n(md-worker.js) 前端非同步解析"]
    end

    subgraph ServerCore ["🖥️ 後端核心 (Node.js server.js :8330)"]
        Router["HTTP Router & API 分發器"]
        WorkerPoolMgr["lib/worker-pool.js\nWorker Thread 排程與容錯管理"]
        StaticCache["lib/static-cache.js\n記憶體 LRU 快取 / ETag 304 / SSR 注入"]
        AuthSecurity["lib/auth.js\nPBKDF2 雜湊 / Session / 30 req/s 限流"]
        AnalyticsStore["lib/analytics.js\n90天日誌 / 修剪排程 / 聚合導出"]
        ConfigMgr["lib/config.js\n三層設定優先序 / 磁碟熱重載"]
        Logger["lib/logger.js\n600筆環狀緩衝日誌"]
        UtilsConst["lib/utils.js & lib/constants.js\n安全防護 / PRNG / 標頭常數"]
    end

    subgraph WorkerPools ["🧵 後端工作執行緒池 (Worker Thread Pools)"]
        RenderWorker["🔄 render-worker.js\nMarkdown SSR 預渲染 (CPU-Bound)"]
        IndexWorker["🔍 index-worker.js\nBigram 雙字元倒排索引與搜尋"]
    end

    subgraph DataStore ["💾 資料儲存與快取 (Storage Layer)"]
        MdRoot["📂 md/ (Markdown 經論庫)"]
        Dicts["📖 dicts/ (佛學辭典庫)"]
        Config["📄 config.json (持久化設定)"]
        Logs["📊 logs/ (access-*.jsonl, analytics-aggregates.json)"]
        BinCache["⚡ index/*.bin (二進位索引快取，INDEX_DIR)"]
    end

    UI --> StateStore
    UI -- "App Shell (Cache-first)" --> SW
    SW -- "Network Fetch" --> Router
    UI -- "HTTP REST API" --> Router
    StateStore --> MDWorker

    Router --> AuthSecurity
    Router --> StaticCache
    Router --> ConfigMgr
    Router --> Logger
    Router --> AnalyticsStore
    Router --> WorkerPoolMgr

    WorkerPoolMgr --> RenderWorker
    WorkerPoolMgr --> IndexWorker

    ConfigMgr <--> Config
    Router <--> MdRoot
    Router <--> Dicts
    IndexWorker <--> BinCache
    AnalyticsStore --> Logs
```

**核心設計原則：**
- **原生 CommonJS 模組化**：`server.js` 為乾淨路由入口，職責解耦至 `lib/` 模組（無 Express/第三方依賴）
- **雙 Worker Thread Pool**：CPU 密集型工作（Markdown 渲染、Bigram 倒排索引）透過獨立 Worker Thread 池並行處理，主事件迴圈零阻塞
- **全非同步 I/O**：所有磁碟存取與 Worker 呼叫均採用 Promise-based async/await
- **零外部 CDN**：所有前端依賴（marked.js、KaTeX、Pele（Mermaid 語法圖表）、字型）均本地託管於專案內
- **集中防禦性儲存**：前端全面透過 `STORAGE_KEYS` 常數池與 `storage` 安全防拋錯物件管理 `localStorage`

---

## 2. 請求路由決策樹

`server.js` 的主路由分發器依序判斷每個請求：

```mermaid
flowchart TD
    Req["HTTP Request"] --> AuthCheck{"Session cookie\n有效？"}
    AuthCheck -- "有 cookie" --> SlideSession["延長 Session\n(lib/session.js)"]
    SlideSession --> RouteCheck
    AuthCheck -- "無 token" --> RouteCheck

    RouteCheck{"pathname?"} -->|"/robots.txt"| Robots["handleRobotsTxt()"]
    RouteCheck -->|"/sitemap.xml"| Sitemap["handleSitemapXml()"]
    RouteCheck -->|"/manifest.json"| Manifest["handleManifestJson()\n動態注入 siteName"]
    RouteCheck -->|"/api/*"| RateLimit{"Rate Limit\n30 req/s?"}
    RateLimit -- "超限" --> HTTP429["429 Too Many Requests"]
    RateLimit -- "通過" --> ApiRoutes["API 路由分發"]
    RouteCheck -->|"?file=...\n(crawler UA)"| CrawlerSSR["handleCrawlerSsr()\nBot SSR 預渲染"]
    RouteCheck -->|"靜態資源"| StaticFiles["serveStatic()\nlib/static-cache.js\n記憶體 LRU 快取 + ETag 304"]
    RouteCheck -->|"/  index.html"| IndexSSR["getIndexHtml()\n注入設定 + 主題 + 站名"]
```

**Bot 偵測**：符合 `CRAWLER_UA_REGEX` 的 User-Agent 或帶有 `?ssr=1` 參數的請求，自動觸發 SSR 預渲染，回傳完整 HTML（含 schema.org JSON-LD）供搜尋引擎索引。

**爬蟲版頁面保護**（v5.2.9，#347，`lib/ssr-guard.js`）：爬蟲判斷只看 User-Agent，任何人都能自稱 Googlebot，而爬蟲版頁面不走 `/api/` 的限速。所以這條路徑有自己的保護：每 IP token bucket（每秒補 `RATE_PER_SEC` 5、突發 `RATE_BURST` 20，超過回 429；最多追蹤 10,000 個 IP）、同時渲染最多 `MAX_CONCURRENT` 4 篇（排隊 `MAX_WAITING` 16，滿了回 503）、渲染結果依檔案大小＋修改時間快取（總量約 48M 字元，單篇超過 16M 字元不快取），同時到的請求共用同一次渲染（`getOrRender()`）。主執行緒的 `marked.parse` 後備已拿掉，一律走 Render Worker。

**短連結**：`/F<14碼>[L<行>][M|O]`（某篇某行，結尾 `M`／`O` 打開科判／大綱心智圖）與 `/D<14碼>`（整個資料夾）在路由最前面就 302 轉成 `/?file=…`／`/?dir=…`（§8.3）。

### 2.1 Sitemap 防抖與 Stale-While-Revalidate 機制

為防止大量 Markdown 檔案寫入或同步時（如批次上傳數千篇經論）造成伺服器頻繁重新掃描磁碟建立 Sitemap，引發 CPU 與磁碟 I/O 尖峰，系統採用**沉降防抖 + Stale-While-Revalidate** 快取架構：

```mermaid
flowchart TD
    Change["檔案變更 (fs.watch on mdRoot)\n或 SEO 設定儲存"] --> MarkDirty["標記 sitemapDirty = true\n重設定時器 (20s 防抖)"]
    MarkDirty --> Settle{"20 秒內\n是否有新變更？"}
    Settle -- "有新檔案寫入" --> MarkDirty
    Settle -- "沉降 20 秒期滿" --> BgRebuild["autoRebuildSitemapAsync()\n背景非同步遞迴掃描目錄樹"]
    BgRebuild --> UpdateCache["更新 cachedSitemapXml\n標記 sitemapDirty = false\n記錄 [SEO] 統計日誌"]

    Req["GET /sitemap.xml\n(搜尋引擎爬蟲或請求)"] --> CheckCache{"cachedSitemapXml\n是否存在？"}
    CheckCache -- "是 (含 dirty 沉降期間)" --> ReturnStale["立即回傳現存快取\n(Stale-While-Revalidate，0ms 阻塞)"]
    CheckCache -- "否 (首次開機尚未建立)" --> SyncBuild["即時掃描並建立快取"]
```

- **20 秒沉降防抖（Debounce）**：任何檔案變動皆重設計時器，直到連續 20 秒無新寫入才執行一次性重建，避免短時間內幾百次寫入觸發幾百次目錄樹遞迴掃描。
- **Stale-While-Revalidate**：即便標記為 dirty，外部請求依然立即可取得現有快取（200 OK 或 304 Not Modified），完全不卡頓伺服器執行緒與網路連線。
- **開機背景預熱**：伺服器啟動時，立即與 Bigram 搜尋索引同步非同步預先暖機建置 Sitemap 快取。
- **結構化日誌**：記錄每次生成耗時、檔案總數與 XML 位元組大小（`[SEO] Sitemap rebuilt: N URLs (X KB) in Yms`）。

---

## 3. 資料流：頁面載入

### 一般使用者（SPA）

```mermaid
sequenceDiagram
    participant B as Browser
    participant SW as Service Worker
    participant S as server.js
    participant W as render-worker.js

    B->>SW: GET /
    SW->>S: Cache miss → fetch /
    S->>S: getIndexHtml(nonce, req)<br/>注入：siteName、theme、fontSize、<br/>announcement、configScript
    S-->>SW: 200 text/html (動態注入後的 HTML)
    SW-->>B: 快取並回傳 HTML
    B->>S: GET /app.js?v=3.4.5-1a2b3c4d5e
    B->>S: GET /api/tree
    S-->>B: JSON 檔案樹
    B->>S: GET /api/suggest-list
    S-->>B: JSON 推薦清單 + 公告資料
    Note over B: DOMContentLoaded → init()<br/>→ renderTree() → fetchSuggestList()<br/>→ renderHome()
```

### 前端快取與新版本推送（讓瀏覽器自動拿到新程式）

| 層 | 做法 | 位置 |
|----|------|------|
| **資源指紋** | `index.html` 的每個 `?v=` 都換成**該檔自己的**內容指紋（v5.2.9，#348，`getAssetFileVersion()`；`index.html` 裡寫 `檔名?v=__APP_VERSION__`，伺服器依檔名代換），所以只改 `app.js` 時其他資源的網址不變，SW 只重抓有變動的檔（200 回應從 33 個降到 7 個）。`sw.js` 的 `CACHE_VERSION` 與 `/api/version` 仍是 `<package 版本>-<所有前端檔案的合併雜湊>`（例：`4.31.8-94a269be93`），`sw.js` 另外內嵌逐檔指紋表 `ASSET_FILE_VERSIONS`（`assetVersionFor()`）。內容有任何變動指紋就變，**不必記得升版號**。掃描範圍＝根目錄的 `.js/.css/.html/.json/.svg/.png/.ico/字型`（排除 `server.js`、`render-worker.js`、`index-worker.js`、`package*.json`、`config.json`）＋ `i18n/` ＋ `vendor/`；文件與 `lib/` 不納入。每 5 秒最多 stat 一次，size／mtime 簽章不變就不重讀。 | `lib/asset-version.js` |
| **HTML** | `Cache-Control: no-cache`，不送 ETag（每次回應的 CSP nonce 不同）。v5.2.9 起組好的首頁 HTML 會快取（`indexRenderCache`，設定與模板沒變就沿用），每次請求只把 nonce 佔位符換成新的 nonce。 | `lib/static-cache.js` |
| **壓縮** | 靜態檔每種編碼只壓一次並快取；支援 Brotli（`app.js`：gzip 約 390 KB → br 約 250 KB），Brotli 在 libuv 執行緒池非同步壓，還沒壓好時先送 gzip 最快等級的現壓版本。KaTeX、Pele 只在頁面有數學式或圖表時才載入；Google Fonts 不擋首次繪製。**送出前先去註解壓縮**（2026-12-20）：根目錄與 `i18n/` 的 `.js`、`.css` 讀進記憶體快取時用 esbuild 壓縮（`lib/minify-asset.js`，頂層名稱不改），ETag 與指紋仍以原始檔計算；首頁 53 支腳本 br 498 KB → 292 KB、`style.css` 98 KB → 62 KB。`vendor/`、`*.min.js`、`sw.js` 不動；`MDW_MINIFY=0` 關掉（除錯看原始行號）。 | `sendCompressed()`、`lib/minify-asset.js` |
| **JSON 快取協商** | `/api/tree`、`/api/suggest-list`、`/api/listen/catalog` 用 `sendJSONCached()`：ETag＋`Cache-Control: no-cache`，`If-None-Match` 相同回 304，gzip 結果依 ETag 重用（v5.2.8，#343）。三條路由各自的伺服器端快取：目錄樹只允許一個重掃、同一棵樹只序列化一次；首頁熱門閱讀改加總 `analyticsStore.daily`（10 分鐘快取、single-flight，不再每次重讀 7 天原始日誌）；聽經目錄以檔案簽章（大小＋mtime＋斷句設定＋字典版本）快取解析結果。 | `lib/static-cache.js` |
| **罕見字字型分塊** | `vendor/fonts/rare/rare-*-<10 碼雜湊>.woff2` 檔名本身帶內容雜湊，由 `rare-font.css` 以相對網址引用、不帶 `?v=` → 一律 `immutable`（否則每換一頁要重新驗證幾十個字型檔）。見 §26 | `HASHED_FONT_RE` |
| **帶 `?v=` 的資源** | `?v=` **等於目前指紋** → `public, max-age=31536000, immutable`；`?v=` 與目前指紋不同（舊頁面、手打網址）→ `no-cache`，避免舊網址把新內容永久釘在瀏覽器；沒有 `?v=` → `no-cache`（圖片 1 天）。Cache-Control 在**每次請求**依網址計算，不存進記憶體快取項目（否則先到的網址決定所有人的政策）。 | `staticCacheControl()` |
| **ETag** | 內容雜湊（`W/"<sha1 前 20 碼>"`），不再用 `size-mtime`——同大小的修改搭配被正規化的 mtime 會被誤回 304。 | `contentEtag()` |
| **2026-12-20 第二批** | 宋體粗體不再下載（瀏覽器合成，少 7 塊 777 KB）；Inter 自架（`vendor/fonts/inter/`，不再連 Google）；罕見字 `rare-font.css` 改 `media=print` 由 `i18n/boot.js` 切換；送出的首頁與後台 HTML 去掉註解（`stripHtmlComments()`）；`favicon.svg` 內嵌圖縮成 64 色（38→11 KB）；經文 HTML 快取第一次用 brotli 5 級，之後背景改壓 11 級（`lib/render-cache.js`）；SW 對首頁與經目等狀態資料等網路 3 秒，沒回應且有快取就先用快取（`networkFirstWithGrace()`）。 | 性能報告第 3、7、10、11、12 項 |
| **Service Worker** | `?v=` 等於該檔指紋（或全站版本）、或檔名帶雜湊的字型塊：快取有就直接用，不再背景重抓（2026-12-20；過去每次開站約 55 個檔都背景重抓並重寫快取）。`sw.js` 不進記憶體快取，每次現讀現換 `CACHE_VERSION`（否則只改 `app.js` 時 sw.js 位元組不變，SW 永遠不更新）。請求的 `?v=` 與 SW 版本不同 → network-first，不會供應過期 JS／CSS。`md-worker.js` 也帶 `?v=`（其 `importScripts` 沿用同一個查詢字串）。 | `sw.js`、`md-worker.js` |
| **不重新整理的分頁** | `GET /api/version` 回 `{ version, assetVersion }`（`no-store`）。前端把載入當下的 `__APP_CONFIG__.assetVersion` 與它比對：分頁回前景、網路恢復、bfcache 還原、前景每 15 分鐘，不同就顯示常駐橫幅「重新載入／稍後」；SW 裝好新版時也走同一條比對（頁面本來就是新的就不顯示）。不自動重新整理，以免打斷閱讀。 | `app.js` §16.4 |

### 搜尋引擎爬蟲（SSR）

```mermaid
sequenceDiagram
    participant Bot as Crawler Bot
    participant S as server.js
    participant W as render-worker.js
    participant MD as md/ 目錄

    Bot->>S: GET /?file=path.md<br/>(crawler UA)
    S->>S: ssr-guard：每 IP 限速、同時渲染上限、結果快取
    S->>MD: fs.readFile(filePath)
    MD-->>S: rawMarkdown
    S->>W: renderWithWorker(rawMarkdown)
    W-->>S: bodyHtml
    S->>S: getIndexHtml() + 注入 OG meta +<br/>schema.org JSON-LD + 預渲染內容
    S-->>Bot: 200 text/html (完整 SEO HTML)
```

---

## 4. 資料流：大型檔案虛擬化

檔案大小 ≥ **1MB** (`LARGE_FILE_MIN_BYTES`) 時，啟動虛擬化渲染模式：

```mermaid
flowchart TD
    Open["openFile(path)"] --> SizeCheck{"size >= 1MB?"}
    SizeCheck -- "否（小型檔案）" --> DirectRender["GET /api/render\n→ render-worker.js 渲染\n→ LRU 快取（存 ETag）"]
    SizeCheck -- "是（大型檔案）" --> SectionIndex["GET /api/section-index\n（If-None-Match 可獲 304）\n取得分塊 metadata (si)"]
    SectionIndex --> VirtualMode["虛擬化模式\nstate.virtual = {si, chunks, abortController, ...}"]
    VirtualMode --> Viewport["scroll 事件 + requestAnimationFrame 節流\n以 px/line 估算可見行（不觸發同步 Layout）"]
    Viewport -- "目標 chunk 未掛載" --> ChunkRender["GET /api/render-chunk?path=...&from&to\n→ render-worker.js 渲染（v.abortController 可取消）"]
    ChunkRender --> MountChunk["再確認 state.virtual === v 後\n才掛載 chunk HTML（防競態寫入）"]
    Viewport -- "chunk 遠離視窗" --> UnmountChunk["回收 chunk（保留 spacer 高度佔位）"]
    VirtualMode -- "teardownVirtual()" --> Abort["v.abortController.abort()\n丟棄所有在途分塊"]
```

**小型檔案重新驗證（`/api/render`）**：前端不再直接回傳 LRU 快取，而是先送出帶 `If-None-Match` 的條件式請求；伺服器回 `304` 才掛載快取 HTML，回 `200` 則以最新內容取代快取。若 ETag 仍在但快取本體已被淘汰，則清除該 ETag 後改以無條件請求重試。

**section-index 格式**（由 `index-worker.js` 建立）：
- 每個 "entry"（如辭典詞條）的起止行號與位元組偏移
- 用於辭典條目導航（`entryNav` prev/next）與精確分塊邊界
- 每個 "group"（較淺層的標題，如卷／品／章）的標題、層級、行號（`ls`）與所屬 entry 範圍；磁碟快取格式 `SEX3` 起 group 多存一個 `lineStart`
- **大綱（v4.2.8）**：`buildVirtualTocNodes()` 依文件順序把 groups 與 entries 合併成 `v._tocNodes`，大綱的收折（`v._collapsedNodes`）、列元素與目前位置都以 node 索引為鍵；點 group 列以 `jumpToTocLine(ls)` 跳轉。v4.2.8 前虛擬大綱只畫 entries，1MB 以上的檔案只看得到最深一層標題
- **跳轉鎖（v4.3.1）**：`scrollToLineVirtual()` 執行期間設 `v._jumpLock`，捲動處理器在鎖住時不管理區塊；對齊迴圈收斂後才解鎖並更新大綱高亮。`setMountedWindow()` 以 `v._mountGen` 讓最新的視窗勝出，`chunkKeepsMountedContiguous()` 擋下會讓已掛載區塊不連續的遲到區塊（spacer 假設區塊連續）。v4.3.1 前點很後面的標題時，捲動處理器會用舊位置重掛區塊，讀到錯的段落
- 虛擬大綱的「畫面頂端行」函式叫 `virtualTopLine()`；§18 已有 `topVisibleLine(content)`，同名宣告會互相覆蓋（`tests/test-app-function-names.test.js` 會擋）

**虛擬化判定（`isVirtualizedFile(filePath)`，~L1968）**：一律以 `String(filePath).startsWith('dict:')` 為真，否則再比較 `(state.fileSizes.get(filePath) || 0) >= LARGE_FILE_MIN_BYTES`。此 Helper 存在的理由是：**辭典檔（`dict:`）永遠走虛擬分塊路徑，但它們並不在主樹的 `state.fileSizes` 對照表中**（`/api/tree` 不含任何 `dict:` 節點——實測 7,598 個檔案節點、0 個 dict 節點）。因此單憑檔案大小判斷會把辭典檔誤判為一般檔案，讓 `restoreReadProgress()` 補送延遲的絕對 `content.scrollTo`，覆蓋掉 `openFile` 剛完成的逐行定位。凡需判斷「這是不是虛擬檔案」處都應走此 Helper。

**深度跳轉定位對齊（v3.7.6）**：`scrollToLine`（~L995）與 `scrollToLineVirtual`（~L2338）過去以 `hlRes.firstMark`（寬鬆模式多區塊高亮視窗中的**第一個** highlight）作為 `scrollTarget`，可能距要求行甚遠，導致跳轉落在錯誤偏移（實測切換檔案後最大偏差 +371,784 px；非虛擬路徑亦曾偏差 +528 px）。現行兩者皆以 `target`（即要求行號對應的 anchor 元素）為 `scrollTarget`。`scrollToLineVirtual` 另加一段**有界自我修正對齊迴圈**（最多 4 次嘗試）：量測 `target.getBoundingClientRect().top - #content.getBoundingClientRect().top - 12` 並重新捲動，直到誤差 ≤ 2 px，若無進展即中止。該迴圈受 `state.virtual !== v`、`jumpToken = state._openToken` 快照與 `target.isConnected` 三方守衛，且**迴圈內絕不重新解析 anchor 或重查 DOM**（曾因重新解析而在切檔後取到最後一個 anchor，把畫面甩到文末）。迴圈使用專屬的 `v._lineJumpRaf` RAF 控制代碼（**不可**重用 `v._scrollRaf`，後者是 `setupVirtualScroll` 的節流閘門），並由 `teardownVirtual()`（~L2707）取消。

---

**單一段落太大時再切（2026-12-20 性能報告第 5 項，`lib/chunk-split.js`）**：分塊以最深一層標題為單位，一個標題底下幾百 KB（〈入中論頌〉一段 591 KB）或整篇沒有標題時，那一塊仍整塊渲染。`/api/section-index` 與 `/api/render-chunk` 現在都先用 `expandIndexForChunks()` 把超過 192 KB 的段落（第一塊連同檔首前言一起算）在約 128 KB 處、空行之後的一般段落開頭切開，補上合成條目（`synthetic`，送給前端時 `syn: 1`）；前端大綱與詞頭對照略過它們。不切在程式碼區塊、引言、表格、清單前。章節索引本身與搜尋索引不變；兩個端點的 ETag 加上 `-s2`，舊快取的條目編號不會混用。全庫抽樣 57 篇 ≥ 256 KB 的經，每塊都在 256 KB 以內。

---

### 4.1 章節索引快取的持久化與寫入去抖（v3.7.9）

大型檔案（≥1MB）的章節索引（科判／目錄）可避免每次開啟都重掃全文。此子系統有**兩個獨立容器**，
過去兩者共用同一份 20 筆上限，導致開機與批次改檔時大量重複建置與寫盤。

**問題根因（v3.7.9 前）**

| 觀察 | 數值 |
|------|------|
| vault 中 ≥1MB 的大檔 | **321** 個 |
| 記憶體 LRU 上限 | `20` |
| **磁碟 bin 實際也只存** | **20**（`doSaveSectionIndexBin` 寫的是 LRU 本身） |
| 單次全量掃描的寫盤次數 | 324–429 次 |
| 單次開機累計寫入量 | 最高 **148 MB**（最終檔案僅 0.33 MB） |
| 最慢單次寫入 | **38.6 秒**（僅寫 0.06 MB） |
| 連續兩次寫入內容相同比例 | **49.3%** |

關鍵在於磁碟快取是「上次那 20 筆的殘影」而非完整持久化：命中率上限僅 20/321 ≈ 6%，且與實際掃描
順序無關，因此**每次開機都必然重建約 300 個索引**，每建好一個又整份覆寫一次。

**修正設計**

1. **讀寫分離**：新增 `sectionIndexDiskCache`（上限 `SECTION_INDEX_DISK_MAX` = 5000）作為持久化鏡像，
   與 20 筆的讀取 LRU `sectionIndexCache` 解耦。兩者共用同一批索引物件參照，額外記憶體僅為物件本身
   （全 vault 估算序列化約 16MB、駐留約 57MB，相對 1.16GB 的 bigram 索引可忽略）。
   寫盤改為寫入 `sectionIndexDiskCache`，因此可持久化整個 vault。
2. **查詢順序**：`getSectionIndex()` 在檢查 LRU 後**必須再查鏡像**，並將命中項提升回 LRU。
   此查詢不可只做於首次呼叫，否則從磁碟載入的索引會被 LRU 淘汰後又重建，等於白做。
3. **寫入去抖**：`scheduleSectionIndexSave(kind)` 以 `SECTION_INDEX_SAVE_DEBOUNCE_MS`（20s）合併連續
   建置；`flushSectionIndexSave()` 真正執行寫入，沿用 `sectionIndexSaveChain` 維持嚴格序列化，
   避免同一個 `.tmp` 被兩個寫入者競爭（`rename` 觸發 ENOENT）。
4. **關機沖刷**：`setupGracefulShutdown()` 於 `server.close()` 後、**終止 worker 之前**先呼叫
   `flushAllSectionIndexSaves()`，確保去抖視窗內的索引不因行程結束而遺失；順序刻意置於 worker 終止前，
   因為 worker 收尾可能超過 5 秒強制退出計時器。
5. **檔案異動**：watcher 偵測變更時同時自 LRU 與鏡像移除，並排程一次（去抖）寫入，避免 bin 反覆
   復活已刪除／已修改檔案的過期索引。
6. **日誌等級**：成功寫入訊息維持 `INFO`。因為寫入已去抖，單次全量掃描由數百行收斂為每次靜默期
   一行，不再佔滿 600 筆記憶體日誌緩衝；保留 `INFO` 是為了在一般日誌中仍能看到索引持久化的證據。
   失敗維持 `ERROR`。

**實測結果（v3.7.9）**

| 情境 | 修正前 | 修正後 |
|------|--------|--------|
| 全量掃描 289 檔的寫入次數 | ~300+ 次 | **1 次** |
| 全量掃描寫入量 | ~148 MB | **6.32 MB** |
| 21 次索引請求的寫盤次數 | 21 次 | **1 次** |
| 重啟後 289 筆快取命中 | 僅 20 筆 | **289 筆全命中、0 次寫入** |
| 重啟後讀取最舊條目 | 需重建 | **1.7–77ms**（磁碟命中） |
| SIGTERM 時待寫入的去抖資料 | 遺失 | **立即沖刷**（24→25 筆，關機耗時 39ms） |

**驗證方式**：以 `PORT=8401` 啟動測試實例，請求 25 個大檔後確認 bin 由 3 筆成長至 24 筆（突破原
20 筆上限）；全量掃描後達 289 筆；重啟後逐一請求 289 筆全部 `200` 且 bin 位元組不變、寫入日誌為 0。
**注意**：正式 `8330` 埠的既有行程不會熱重載，驗證一律使用其他埠並於結束後清除。

> **v3.8.0 補充（日誌等級與可觀測性）**
>
> 上述第 6 點的日誌等級曾於 v3.7.9 降為 `DEBUG`，導致一般日誌完全看不到索引持久化痕跡
> （實測 `logs/section-index-cache.bin` 有更新、但日誌無對應行）。v3.8.0 改回 `INFO`：去抖已把
> 單次全量掃描由數百行收斂為每次靜默期一行，因此不再有洗版問題。
>
> 更根本的問題是**三層快取原本完全沒有可觀測性**：`getSectionIndex()` 走 LRU、走磁碟鏡像、或
> 落到 worker 重建，三者對日誌而言完全一樣，因此「快取到底有沒有在運作」無法回答，只能靠推論。
> v3.8.0 加入 `sectionIndexMetrics`（`lruHit` / `mirrorHit` / `build` / `evictions`），並以兩種方式呈現：
>
> 1. **累計統計**：每次寫盤的 `Saved section-index cache` INFO 行尾附上完整計數，一次 grep 即可判讀：
>    `... in 236ms | cache: LRU 4 hit (20/20 entries), mirror 46 hit (280 entries), build 280, evict 282`
> 2. **API**：`/api/admin/status` 的 `sectionIndexCache` 區塊提供 `lruHit`、`mirrorHit`、`build`、
>    `evictions`、`hitRatePct`（避開 worker 重建的比率）、`lruSize`/`lruMax`、`mirrorSize`/`mirrorMax`。
>
> 另新增開機載入訊息 `Section-index vault bin loaded: N entries`，讓 bin 檔實際載入筆數可直接從
> 一般日誌確認（過去只能看 bin 有更新、無從得知載入多少筆）。
>
> 逐檔追蹤（`Section-index LRU hit / MIRROR hit / MISS`）**預設關閉**，需 `SECTION_INDEX_TRACE=1`
> 才會輸出。原因：vault 有 280 個可見大檔，逐檔輸出一輪就會灌滿 600 筆環狀緩衝並擠掉其他診斷
> 訊息——正是 v3.7.9 修掉的洗版問題。
>
> 實測（25 個大檔各讀兩輪）：`build=280`、`mirrorHit=46`、`lruHit=4`。首次全量掃描的 280 次重建
> 來自搜尋索引建置流程本身走訪所有大檔（`server.js` §12 對每個 >=1MB 檔案呼叫 `getSectionIndex`，
> 非快取失效）；第二輪同 25 檔全數命中快取、0 次重建，證實讀寫分離與鏡像提升皆正常運作。
>
> **筆數對帳（避免誤判為漏快取）**：`md/` 下 >=1MB 的 `.md` 檔案 `find` 會數到 312 個，但 bin 只有
> 283 筆，差額來源有二，皆為正常：
> - **−32**：位於隱藏目錄（如 `.backup_QA_*`）的備份副本，掃描器依規則略過任何含 `/.` 的路徑。
> - **+3**：伺服器關機期間被刪除的檔案殘留。寫盤不比對檔案是否仍存在，關機時刪檔不會有 watcher
>   事件可觸發淘汰。此殘留**無害**——讀取前必先 `stat`，檔案不存在即 404，過期條目永遠不會被回傳，
>   僅佔用少量位元組；伺服器下次啟動後若該路徑再次變動即會被清掉。
> 因此可見大檔實為 **280** 個，與 bin 載入的 283 筆（280 + 3 筆殘留）一致。

**升版至 X.Y.0 的測試守衛修正**

`tests/test-version-consistency.test.js` 的反向斷言原本以「patch 減一」推算上一版。升到 `3.8.0`
時 patch 為 `0`，減一得到無效版本，該斷言因此被 `skip` 而**完全失去守衛作用**（表面上測試仍
「通過」，實際未檢查任何殘留標記）。現改為優先讀取 git 歷史中最近一個與現行版本不同的
`chore(release): vX.Y.Z` 版本號；推導失敗時**明確失敗而非略過**，避免同類靜默失效再次發生。

---

## 5. 資料流：全文搜尋

```mermaid
sequenceDiagram
    participant U as User
    participant B as Browser (app.js)
    participant S as server.js
    participant IX as index-worker.js

    U->>B: 輸入關鍵詞（空白分隔多詞，支援嚴格/寬鬆模式切換）
    B->>S: GET /api/search?q=詞A+詞B&folder=...&mode=strict|loose&variants=0|1
    S->>IX: executeIndexJob('search-scan', {fullPath, units, terms, maxProximityDist, maxPerFile, ignorePunct, variants})
    Note over IX: 1. 標點/空白/換行透明 Bigram 倒排縮小候選<br/>2. scanText 文本掃描（原文座標）<br/>3. 嚴格比對或寬鬆（忽略 T 集合：標點、空白與換行）比對<br/>4. 鄰近距離過濾 (≤150 chars)<br/>5. 依命中數與相關性排序
    IX-->>S: [{file, fileName, entryIndex, headword, line, snippet}]
    S-->>B: JSON results {query, mode, variants, terms, results, total, capped}
    B->>B: renderSearchResults()<br/>（分批 SEARCH_RENDER_BATCH=300，寬鬆高亮 highlightLooseSnippet）
```

**Bigram 索引架構：**
- **建立時機**：首次搜尋時 lazy build，之後快取（記憶體 + `.bin` 二進位磁碟快取）
- **標點/空白/換行透明性**：CJK 字元間遇到標點符號、空白或行終止符（`\p{P}`、`\s`——含半形空白、Tab、全形空格 U+3000、NBSP、LF、CR、`\u2028`、`\u2029`——以及 NEL `\u0085`）等透明字元 T 時不中斷 Bigram 產生（如「菩薩，行深」、「菩薩　行深」或跨行「菩薩\n行深」均產生「薩行」）。v4.12.0 以前空白不屬於 T、會斷詞；現在寬鬆比對也忽略空白。查詢字串仍先以空白切成多詞（多詞鄰近比對），切完才正規化。
- **索引超集不變式 (Index Superset Invariant)**：索引抽取透明集必須 ⊇ 掃描透明集，否則寬鬆查詢的候選檔會缺跨字元 Bigram 而漏掉。目前兩者共用 `lib/text.js` 的同一張表。v4.12.0 把空白納入 T 時已 bump magic（主庫 `BGX5/BGX6` → `BGX7/BGX8`，辭典 `DGX5/DGX6` → `DGX7/DGX8`；2026-12-23 辭典補上開頭段落再換成 `DGX9/DGXA`），舊 `.bin` 讀取時被拒、自動重建一次。日後再改 T 也要 bump。
- **主庫索引緊湊格式 (BGX9)**：`lib/bigram-store.js` 把 Bigram 倒排表存成三個連續陣列（排序後的鍵 `字1×65536+字2`、位移、段落編號），載入時直接映到 TypedArray，不再建上百萬個 Map 項目（實測 RSS 約 3 GB → 0.6 GB、載入不阻塞事件迴圈）。讀到舊 `BGX7/BGX8` 會轉換後於背景改存 BGX9。BGX9 沿用 BGX8 的透明集，日後改 T 時要再換 magic。重建期間保留舊索引供搜尋使用。
- **搜尋提早停止與按需讀檔**（v5.2.9，#348）：命中達 `MAX_RESULTS`（全庫 1500、單檔 5000）就停；候選段落不到檔案一半時只讀那些段落的位元組範圍（「如來」讀檔量 5,233 檔／1.1 GB → 52 檔／6.3 MB）。相同查詢同時進來只算一次（`searchInflight`，single-flight）。
- **單字查詢走索引**：只有一個字的詞改用「以該字開頭或結尾的 Bigram」聯集（含異體字）縮小候選，不再全庫掃描。行為變化：多個單字詞的查詢（如「法 地」）現在和多字查詢一樣，限定在同一段落裡比對。
- **點結果跳到命中行（含註腳）**：結果的 `line` 是原檔行號，閱讀器以 `#L<n>` 行號錨點定位。三份渲染器（`render-worker.js`、`md-worker.js`、`app.js` 內建備援）會把 `[^id]: …` 註腳定義抽出、排在文末；自 v4.13.1 起，正文錨點一律用原檔行號（`cleanNums`，註腳夾在正文中間也不偏移），每行註腳文字也有自己的錨點（`anchorFootnoteLines`，帶 `data-fn`）。`anchorAtOrBefore` 的二分搜尋略過 `data-fn` 錨點，因為排在文末的註腳不一定照行號遞增。v4.13.0 以前命中註腳時會停在正文最後一段。
- **辭典索引**：獨立於主庫索引，避免辭典大小影響主庫搜尋速度
- **建立與更新都不佔主執行緒**（2026-12-23）：整個重建由 `lib/index-build.js` 開最多 4 條專用工作執行緒完成（全庫 8,392 檔實測 278 秒→32 秒，主執行緒停頓 ≤12 ms）；改幾個檔時只重斷那幾個檔，合併也在工作執行緒。重開時檔案清單和快取不同，會先載入舊索引、立即可搜尋，再補做增量更新，不整個重建。sitemap 接在索引後面，沿用同一棵目錄樹。
- **索引格式與串流寫入**（建置階段；存檔與載入見上方 BGX9）：（舊作法，2026-12-23 起主庫改用上一條的工作執行緒，只剩辭典索引沿用）建置時 `bigramMap: Map<string, number|Uint16Array|Uint32Array>` 記錄 unitId 清單；建置時採 in-place 就地壓縮（單元素收納為 number primitive、多元素原地轉換為 TypedArray，避免雙 Map 同時存活），並以分塊串流（`ChunkedBinaryWriter`）寫入二進位磁碟快取（Magic: 0x42475835 / 0x42475836），不再配置單一巨大 Buffer，使建置過程可平穩完成。
- **部署記憶體需求與 NODE_MAX_OLD_SPACE_MB 調校**：
  - 真實經文庫（7,063 檔、8.1 萬段、440 萬 Bigram、1.37 億筆 postings）的 BGX9 索引檔約 561MB；載入只要讀檔＋直接映成 TypedArray，RSS 約 0.6GB、事件迴圈最長停頓約 46 ms；存檔改成每次寫 64 MB 區塊（12–190 秒 → 0.5 秒）。建置在工作執行緒用數字鍵，峰值約 2.4 GB；只有舊格式轉換仍走 Map（約 3 GB）。
  - 建議容器或主機記憶體至少 **4GB**（推薦 **8GB**）。
  - 透過 Dockerfile 預設 `NODE_OPTIONS="--max-old-space-size=6144"` 與 `docker-compose.yml` 的 `NODE_MAX_OLD_SPACE_MB` 可自訂 V8 old-space 上限（請勿使用嚴苛的容器 mem_limit 以免未達 GC 門檻即遭 OOM Killer 終止）。

> [!IMPORTANT]
> 本節描述的是**經論主庫全文搜尋（vault search，`/api/search`）**的資料流：單次請求即回傳該次命中的完整（上限內）結果集，沒有分頁游標。**辭典全文搜尋（`/api/dict-search`）走的是另一條路徑**，自 v3.7.6 起改採游標分頁模型，詳見 §5.1。

### 5.0 相關度排序（2026-12-20，UI/UX 報告第 2 項）

以前「相關度」其實是掃描順序（資料夾順序）。現在 `lib/search-rank.js`：掃描前 `orderTasks()` 把候選檔依含關鍵詞的段落數由多到少排（大檔才有多段；順序固定，「載入更多」的 `start` 游標照樣接得上）；回傳前 `rankResultsByFile()` 把這一頁的結果整部經一起依「經名相符 → 處數多 → 原順序」排，同一部經各處仍照行號。單檔（本篇找字）與只搜檔名不排。前端的「相關度」維持「保留伺服器順序」。測試 `tests/test-search-rank.test.js`。

**目錄檔排最後、摘錄只留文字（2026-12-21，UI/UX 審計第 3 項）**：`isCatalogFile()` 認「0-」開頭與「0…總目錄／索引」的檔，掃描、結果頁、經名相符三處都排在經文後面。摘錄在 `lib/text.js` 產生：`snippetBounds()` 不讓內文的摘錄往上取到 frontmatter（命中就在 frontmatter 裡時只取那一欄的內容），`stripSnippetMarkdown()` 去掉 `[[檔名|顯示文字]]`、`[文字](網址)`、表格直線；處數與行號不變。測試 `tests/test-uiux-audit-2026-12.test.js`。

### 5.1 辭典全文搜尋：游標分頁模型

辭典全文搜尋（`/api/dict-search`）與主庫搜尋在資料流上完全獨立，且**自 v3.7.6 起改為游標分頁（cursor pagination）**，不再是「每檔取前 N 筆並丟棄其餘」的硬性截斷。

**舊行為與問題**：先前 `index-worker.js` 的 `search-scan` 以 `maxPerFile = DICT_SEARCH_MAX_PER_FILE = 1500` 作為**每檔硬性上限**，超出即直接丟棄。對常見詞而言幾乎整個檔案都無法觸及——實測查詢 `一切` 於 `dicts/法相辭典.md` 僅能觸及第 17,172 行（全檔 156,712 行，約 11%）。之所以不選擇直接調高上限，是因為真正的成本在瀏覽器端渲染：5,257 筆結果約產生 26,141 個 DOM 節點與約 1,593 KB HTML，因此改以分頁將每頁結果量固定住，而非放大單次回傳量。

```mermaid
sequenceDiagram
    participant U as User
    participant B as Browser (app.js)
    participant S as server.js
    participant IX as index-worker.js

    U->>B: 輸入關鍵詞（辭典全文模式）
    B->>S: GET /api/dict-search?q=…&files=…&variants=…<br/>（第 1 頁：不帶 after / done）
    S->>IX: executeIndexJob('search-scan', {units, terms, maxPerFile: 1500, skip: 0})
    Note over IX: 依文件順序跨「所有 unit」連續編號<br/>只輸出索引落在 [skip, skip+cap) 的命中<br/>超出視窗仍存在下筆命中 → truncated=true（提早結束）
    IX-->>S: { matches, truncated }
    S->>S: 彙整 results、逐檔計算 nextAfter = skip + delivered<br/>truncated 任一檔為真 → hasMore = true<br/>未 truncated 的檔併入 exhausted
    S-->>B: { query, results, total, capped, nextAfter, hasMore, exhausted }
    B->>B: normalizeDictFulltextPage() 存入 cache.pages<br/>showDictFulltextPage() 整批置換 DOM 並還原 scrollTop
    U->>B: 點「下一頁」
    B->>S: GET /api/dict-search?…&after=<nextAfter JSON>&done=<exploded 已耗盡清單>
    Note over S: done 中的檔案自掃描集合移除（不再重掃）<br/>after 提供各檔 skip 游標
    S-->>B: 下一頁 + 累積 exhausted + 新的 hasMore
    B->>B: cache.pages.push(...)；已抓過的分頁直接由快取重繪，不再發請求
    Note over U,B: hasMore = false 且 exhausted 覆蓋全部檔案 → 分頁走訪結束
```

**請求契約（皆為可選參數）**：

| 參數 | 方向 | 格式 | 說明 |
|------|------|------|------|
| `after` | 請求 | URL-encoded JSON 物件 | 以 `dict:` relPath 為鍵，值為「該檔已交付的命中數」。缺少／空字串／非法 JSON／非物件／陣列／非有限數／負數，一律視為 `{}`（即第 1 頁）。鍵空間與回應中 `results[].file` 完全一致，故客戶端可直接把 `nextAfter` 原樣回傳 |
| `done` | 請求 | 逗號分隔的 `dict:` relPath | 客戶端跨頁累積的「已窮盡」檔案清單；這些檔案**完全自掃描集合移除**，避免已窮盡檔案被逐頁重掃。僅接受屬於本次查詢檔案集合的路徑，其餘忽略 |
| `nextAfter` | 回應 | JSON 物件 | **本頁所有被掃描檔案**（無論 truncated 或 exhausted）的最新累積游標，值為 `skip + delivered` |
| `hasMore` | 回應 | boolean | 只要仍有任一檔案存在更多命中即為 `true` |
| `exhausted` | 回應 | `dict:` relPath 陣列 | **累積**清單：本頁新窮盡的檔案，加上請求已透過 `done` 回報者（取聯集） |
| `total` | 回應 | number | 維持原義：**本頁**筆數（非全庫總數） |
| `capped` | 回應 | boolean | 維持原義：本頁是否至少有一個檔案被截斷 |

**回應欄位**：保留 `{query, results, total, capped}` 且語意不變，另新增上述 `nextAfter`、`hasMore`、`exhausted` 三欄。**向後相容**：未帶 `after` / `done` 的請求，回應內容與舊版完全相同，僅多出這三個新欄位。

**驗證期間發現並修正的關鍵缺陷**：`nextAfter` 最初只列出 truncated 的檔案，導致已窮盡檔案沒有游標；下一頁該檔的 `skip` 因此回到 0 而從頭重掃，整個多檔走訪永不終止（實測 30+ 頁、85,728 筆重複結果）。修正後每個被掃描檔案都會輸出游標，且 `done` 機制確保已窮盡檔案不再重掃。

**端到端驗證**：查詢 `法`（涵蓋全部 4 部辭典）的分頁走訪於第 46 頁終止（`hasMore=false`），游標單調不減，交付結果的多重集合與整檔參考掃描**完全相等**——116,634 筆命中，0 筆重複交付、0 筆遺漏。各檔總數與 ground truth 完全一致：佛光辭典 68,868／南山律學辭典 12,173／法相辭典 26,231／淨土藏彙粹 9,362。

**前端（`app.js`）**：`state.dictFulltextCache = { query, files, pageIndex, pages:[{after,results,total,capped,hasMore,nextAfter,scrollTop,done,exhausted}] }`。相關 Helper：`fetchDictFulltextPage`（~L5078）、`normalizeDictFulltextPage`（~L5104）、`showDictFulltextPage`（~L5161）、`dictFulltextNextPage`（~L5183）、`dictFulltextPrevPage`（~L5229）、`renderDictFulltextPager`（~L5248）。渲染一律**整批置換**結果列表（絕不追加），因此 DOM 節點數在任何頁深都維持有界（實測第 1～4 頁為 26.5k → 25.8k 節點）。切頁前會先保存當前頁 `scrollTop`、切回後還原；已抓取過的分頁直接由快取重繪，**不再發出請求**。`下一頁` 以 `hasMore` 為閘、`上一頁` 以 `pageIndex > 0` 為閘；單頁即可容納全部結果時完全不顯示分頁器。頁面快取與 `done` 於 5 處一起重置：空查詢（`runDictSearch` ~L4898）、查詢詞變更（~L4914）、模式切換（~L7087）、單檔核取方塊變更（~L7109）、全選切換（~L7121）。樣式由 `style.css` 的 `.dict-pager`、`.dict-pager-btn`、`.dict-pager-info`（約 L6088）提供，採 flex + `flex-wrap: wrap`，避免可拖曳寬度的側邊欄溢出；所有色彩皆沿用既有 CSS 變數。

### 5.2 已知限制：辭典詞條邊界造成多詞鄰近查詢漏失

> [!WARNING]
> **此限制於 v3.7.6 尚未修正**，僅在此記錄以供後續讀者辨識，避免重複追查。

辭典索引會把大型檔案切分為「以詞條為單位」的多個 unit，因此一個跨越兩個 unit 的鄰近詞叢集，在任一個 unit 內都無法成立，於是多詞鄰近查詢會漏失這類命中。以真實 unit 邊界實測（位元組覆蓋率 100.00%）：`一切 法` 整檔掃描 6,149 筆 vs 逐 unit 掃描 5,212 筆（漏失 937 筆）；`眾生 佛` 為 220 vs 200。關鍵在於 **bigram 前綴過濾本身毫無損失**（逐 unit 候選損失 = 0），全部損失都來自 unitization。單詞查詢不受影響（差異為 0）。線上確認：`q=眾生 佛` 回傳 213 筆，而整檔掃描能找到的某一行確實不在回應中。分頁只影響交付切分、不影響路徑選擇，因此**不會加重**此限制。

### 5.3 字組比對：簡繁變體互相命中（v3.11.0）

索引與經文以繁體為主，但也有簡體來源的檔案（如 `12-智師/未有名師`）；簡體顯示又是用 OpenCC `tw → cn` 逐字轉換畫面。v3.10.x 以前把查詢以 `s2t.js` 轉成「一個」繁體字再比對，畫面與查詢用的是兩張不同的表：`后` 只找 `後`（漏掉皇后）、`发` 只找 `發`（漏掉頭髮）、`头发` 變成 `頭發`、`无为` 只變成 `无為`（找不到 `無為`）、簡體來源檔案完全找不到。v3.11.0 移除 `s2t.js`，改為**字組**比對。

**字組（variant class）**

- 定義：凡是 OpenCC `tw → cn`（與簡體顯示同一個 converter）會轉成同一個簡體字的字，連同該簡體字本身，為同一組：`后 = {后, 後}`、`发 = {发, 發, 髮}`、`着 = {着, 著}`、`为 = {为, 為, 爲}`。只留兩字以上的組；最大組 6 字。
- 產生：`tools/build-search-variants.js` 對 U+3400–U+4DBF、U+4E00–U+9FFF 逐字轉換，以 union-find 取等價類，寫入 `i18n/search-variants.js` 的 `@generated` 區塊；`--check` 只比對。`tests/test-search-variants.test.js` 鎖定產生結果與 vendored OpenCC 同步——**升級 OpenCC 後務必重跑產生器**。
- `EXTRA_VARIANTS`：舊 `s2t.js` 有、但 OpenCC 不會輸出的 17 組簡繁對應（如 `缐→線`、`迳→逕`、`縆→緪`），一併併入。另有 28 組舊對應的繁體字落在 Ext-B 以後的 astral 區（如 `㓆→𠗣`），因索引的 bigram 抽取把 astral 字當斷詞，刻意不收。
- 所有成員都在 BMP，因此 `fold()`（換成代表字）不改變字串長度，位置可直接對應原文。
- 同一模組由 Node（`server.js`、`lib/text.js`、`index-worker.js`）`require`，瀏覽器以 `window.mdSearchVariants` 取用。

**伺服器（`/api/search`、`/api/search-file`、`/api/dict-search`）**

- `isVariantSearch(query)`：`variants=1|0` 優先；未帶時沿用舊參數 `s2t`；兩者皆未帶時預設開啟（與舊預設相同）。前端在簡體顯示或開啟 `autoS2T` 時送 `variants=1`，否則 `variants=0`——**繁體顯示且未開啟設定時為字面比對，結果與 v3.10.x 完全相同**。
- 查詢字串不再改寫，回應的 `query` 是使用者原文，並多一個 `variants` 欄位。
- Bigram 縮小範圍（`indexCandidates()` / `bigramPosting()`）：每個查詢 bigram 展開成「字組 × 字組」的所有組合，取 posting 聯集，再像以前一樣跨 bigram、跨詞交集。單一 bigram 的組合數超過 `DEFAULT_BIGRAM_CAP`（64）時，該 bigram 不參與縮小範圍（其他 bigram 仍會縮小；全部超過時退回全掃描）。
- 掃描（`lib/text.js` `scanText(..., variants)` → `findTermPositions()`）：字組模式以 `[字組]` 字元類組成的 RegExp 比對（寬鬆模式字間允許透明字元），嚴格／寬鬆、單詞／多詞鄰近共用同一套座標邏輯；行號、摘要皆取自原文。
- `searchCache` 鍵為 `mode::variants::folder::q`，切換字組模式不會拿到對方的快取。檔名搜尋兩邊都 `fold()` 後比對。

**前端（`app.js`）**

- 搜尋框、辭典框、頁內搜尋框都不再改寫為繁體；劃詞搜尋送出還原後的繁體原文。
- 搜尋結果摘要與閱讀區高亮用 `termRegexSource()`（字組 RegExp）與 `sameSearchChar()`；寬鬆摘要 `highlightLooseSnippet(..., variants)`。
- 辭典詞頭查詢：前綴查詢在 `fold()` 後的詞頭陣列（`dictFoldedIndex()`，首次使用時建立）上二分搜尋；模糊查詢的 bigram 同樣展開字組組合取聯集。

**實測（本機語料 7,622 檔，v3.10.9 → v3.11.0）**

| 查詢（簡體顯示） | 範圍 | v3.10.9 | v3.11.0 |
| :--- | :--- | ---: | ---: |
| 无为 | 全庫 | 164 筆／32 檔 | 1500+ 筆／110 檔 |
| 头发 | 全庫 | 75 筆／54 檔 | 1500+ 筆／608 檔 |
| 后来 | 全庫 | 123 筆／36 檔 | 1500+ 筆／479 檔 |
| 头发 | `12-智師/未有名師`（含簡體來源） | 0 | 86 筆／27 檔 |
| 无为 | `12-智師/未有名師` | 0 | 1500+ 筆／29 檔 |
| 头发（辭典全文） | 全部辭典 | 0 | 41 |

繁體顯示（`variants=0`）未達上限的查詢，結果集與 v3.10.9 逐筆相同；延遲持平（單次 ~10–350 ms，視命中數）。

---

### 5.4 辭典釋義面板（v5.2.0，#292、#295）

點辭典查詢結果時，釋義改在辭典面板裡顯示，經文留在主閱讀區、查的詞用 CSS Custom Highlight 保持標示（以前是整個閱讀區換成辭典）。手機（≤ 768px）面板是底部抽屜。

- 單一詞條用 `/api/render-chunk`（`from=ei&to=ei`）渲染；同一個詞在其他辭典的條目列在下方，展開時才載入。
- 「‹ 查詢結果（N）」、聚焦或在搜尋框打字、Esc 都回到結果列表；查詞或 Enter 完全命中時直接開釋義。
- 面板上方「最近查過」（localStorage，最多 12 個）；前一條／後一條；「在辭典中全文開啟」保留舊的整頁閱讀路徑。
- 兩個側欄同時開會把經文擠得太窄時，自動收起左側欄。面板字級跟隨使用者的字級設定；選字選單的「查辭典」開的是詞條列表（#295）。
- **UX 重新設計**（v5.3.0，#368、#369「方案 A 單頁精簡」）：上方一列只有搜尋框（放大鏡＋清除鈕）、辭典選擇（篩選鈕，沒有全選時亮小點，打開是一張卡片）、關閉；面板標題「辭典」只給讀屏。查詢模式是分段按鈕（`aria-pressed`）。結果列與分組標題是 `<button>`，搜尋框按 ↓ 進清單、↑↓ 移動、Enter 開啟，分組標題有 `aria-expanded` 並黏在清單頂端。看釋義時收起「最近查過」（手機上再收起模式與辭典選擇）；「最近查過」一列可左右滑。釋義區是 container（`dict-entry`），底部「上一條／全文開啟／下一條」黏在面板底部、底色不透明，寬度不夠時改兩列，字級 12–32px 都不溢出。釋義載入用骨架（延遲 120ms 才淡入）。面板內字級只用 16／14／12（`--dict-fs-sm`、`--dict-fs-xs`），觸控目標 ≥ 44（小圓鈕以 `::after` 擴大），圖示是線條 SVG。手機抽屜進場 ease-out 0.3s、退場 ease-in 0.2s。修正：小於 1MB 的辭典點一條會顯示整部（`trimDictEntryToHeadword()` 只留下這一條）。測試 `tests/test-dict-panel-ux.test.js`。

### 5.5 名相小卡（2026-12-20，UI/UX 報告第 6 項）

選一個詞（手機長按、桌機雙擊或拖選，去掉頭尾標點後 1–16 字、含漢字）時，選字小選單最上方多一張小卡：辭典裡**完全同名**詞條的釋義開頭（最多 2 部辭典，取 2 行），和這個詞裡有佛門讀音（內建讀音表的注音）或罕見字（罕見字表的拼音）時的讀音與依據。「看全文」等同按小選單的「辭典」。查不到就不出小卡，小選單照舊。

- 後端 `lib/term-card.js`：`GET /api/term-card?q=`，詞條名對照表依辭典檔大小／修改時間快取，辭典改了才重建；用既有的 `getSectionIndex`、`readDictExcerpt`、字組 `fold`。
- 前端 `term-card.js`（`window.MdwTermCard`）：`app.js` 的 `updateSelectionPopup` 在 `placePopupNear` 後呼叫 `update()`，`hidePopup` 與已劃線的編輯模式呼叫 `clear()`；結果在本頁快取 200 個詞，換選取時中斷上一個請求。

### 5.6 全文搜尋結果頁的「辭典詞條」（2026-12-23）

結果頁的經文結果上方多一段「辭典詞條」：詞條名稱裡含有整個搜尋字串的條目（和辭典面板的「模糊」同一規則，不查釋義），依辭典分組，每部最多五條；完全相同的在前並附釋義開頭，再來是開頭相同、中間含有。不計入經文處數，也不影響排序；沒有符合就不出現；「只比對經名」時不查。

- 後端 `lib/dict-hits.js`：`GET /api/dict-hits?q=&variants=`，和名相小卡共用 `lib/term-card.js` 的 `headwordMap()`，不另外建索引。
- 前端 `search-dict.js`（`window.MdwSearchDict`）：`search-view.js` 畫好外框後呼叫 `fill()`，獨立載入，經文結果不等它。辭典的勾選與排序照辭典面板；點一條在面板打開釋義，返回清單是同一個詞的模糊結果；收合狀態記在 `mdWebview-srp-dict-shut`。

## 6. 首頁（晨嵐）與公告

v4.5.0 起首頁不再有「每日訊息」彈窗，公告與推薦都直接放在首頁上，由上而下：

1. **問候與日期**：依當地時間「早安／午安／晚安」，日期用中文數字，後面接目前節氣（`currentSolarTerm()`，21 世紀通式，可能差一天）。
2. **蓮花、站名與每日經文**：經句有兩個來源，`collectDailyVerses()`（server.js）依序合併並以 `home.verseKey()`（去標點空白）去重：① 後台「推薦清單 → 每日經文」文字框（`settings.suggestList.dailyVerses`，一行一句：`經句｜出處｜路徑`；從未設定時用 `lib/home.js` 的 `DEFAULT_DAILY_VERSES`，清空就是沒有）；② 經句資料夾（`lib/sutra-quotes.js`，預設 `config.json` 旁的 `sutra-quote/`，可用環境變數 `SUTRA_QUOTE_DIR` 改），遞迴讀所有 `.md`，含全形「｜」的行才算（`home.parseQuoteMarkdown()`，半形 `|` 是表格不算），每 10 秒最多重掃一次、只重新解析 mtime/大小變了的檔。v4.11.0 起改由伺服器挑句：每 `settings.suggestList.dailyVerseRotateHours`（預設 6，1–168）小時換一句，時段從網站時區（後台時區；「自動」時用報表信時區，預設 Asia/Taipei）午夜起算（`home.verseSlot()`），用與清單長度互質的步長跳著走（`verseIndexForSlot()`），同一時段所有讀者同一句。`/api/suggest-list` 回 `verse`、`verseNextAt`，前端到時重抓（`scheduleHomeVerseRefresh()`）。經句有路徑就開該經，沒有就用經句在全文搜尋。兩個來源都沒有經句就不顯示。後台「每日經文」區塊用 `GET /api/admin/daily-verses` 顯示各來源筆數與狀態燈。
3. **首頁搜尋（v4.7.0）**：經句下方一個大搜尋框。打字即時比對經名（`homeTitleMatches()`，從 `/api/tree` 攤平，去掉書名號與空白，多詞都要出現，經名開頭相符的排前面），最多六筆；最後一列與 Enter 是全文搜尋（`activateSearchPanel()`）。首頁按「/」直接聚焦。下面一排按鈕（`.home-quick`）依序為：「聽經」（開聽經目錄）、「繼續聽」（接著上次聽到的地方）、「隨手翻一卷」（隨機開一部）、「瀏覽全部經目」（`openHomeBrowse()`：打開最上層的資料夾總覽，§6.1；檔案樹還沒載入時退回打開左側檔案瀏覽器）；前兩顆只在有朗讀時才顯示。順序由 `tests/test-home.test.js` 鎖定（#382）。
4. **我的書架（v4.7.0）**：`recentFiles` 前八篇（略過辭典條目）立在一塊木板上：書脊直書經名（`bookSlipTitle()` 取書名號內經名），書衣是傳統顏色（磁青、栗殼、黛綠、赭石、墨灰，各混兩成主題色），高矮厚薄依路徑固定（`bookTone()`／`bookSize()`），最後一本斜靠；已讀比例從下往上加深，最近讀的那本插著絲帶。指到（或 Tab 到）哪本就抽出來，右側說明（`renderHomeShelfInfo()`）跟著換；點書脊直接打開。手機上說明在上、書架在下。沒有紀錄時整塊隱藏。
5. **公告**（v4.8.2 改版）：圓角卡片、左側主題色細邊；標題列「公告」＋更新日期＋✕。公告一行一則（已發布文章的標題，見「公告說明文章」），行首的「* 」「- 」「• 」會去掉，改由樣式畫小圓點；只有一則時當一般段落。預設先列幾則由後台「首頁公告 → 預設顯示則數」決定（`settings.announcementCollapsedCount`，預設 3，0 = 全部顯示；改這個不會更新 `announcementUpdatedAt`，已收起的讀者不會被重新打擾）；超過的項目被標上 `is-extra`，收合時由 CSS 隱藏，並出現「展開全部 N 則」。按 ✕ 收起後，同一則公告不再出現，直到公告文字或更新時間改變。
6. **每日一詞**（附釋義摘要，`lib/home.js` `readDictExcerpt()` 依 section index 位元組位置讀前 4KB）與**今日推薦**（站長推薦／本週熱門，附人次）左右兩欄；手機上下排。

```mermaid
flowchart TD
    Boot["頁面載入 / 回到首頁\n→ renderHome()"] --> Fetch["fetchSuggestList()\nGET /api/suggest-list"]
    Fetch --> Data["items（推薦、熱門、每日一詞＋excerpt）\nverse／verseNextAt（這個時段的經文）\nannouncement*"]
    Data --> Render["renderHome()"]
    Render --> Notice{"enableAnnouncement 且有已發布文章，\n且未被收起？"}
    Notice -- "是" --> ShowNotice["顯示公告（預設前三則）"]
    Notice -- "否" --> HideNotice["不顯示"]
```

**收起紀錄（localStorage）：**
- Key: `mdWebview-home-notice-dismissed`（v4.7.1 起；不沿用舊彈窗的 `mdWebview-announcement-modal-ack`，否則讀過彈窗的人在首頁完全看不到公告）。收起後首頁留一個「顯示公告」連結，可隨時叫回。
- Value: `{announcement: 公告文字, announcementUpdatedAt: timestamp}`
- 只比對公告本身；推薦清單輪替不會讓公告重新出現（舊彈窗每個輪替時段都重跳的問題因此消失）。

### 首頁「入室」版面（v4.8.0）

- 第一屏（`.home-hero`，`min-height: calc(100svh - 70px)`）只留問候、浮動蓮花 emoji、每日經文、搜尋框與快捷鈕（現為四顆，見上），背後一圈主題色柔光；底部的 `#homeScrollCue`「向下」會捲到下方第一個有內容的區塊，下面什麼都沒有時隱藏（`renderHomeCue()`）。
- 往下是書架、公告（卡片）、每日一詞＋今日推薦；區塊標題置中、上方一條主題色細線，不再用卡片框住。經句與區塊標題同為 `--cjk-serif` 字重 600。
- 書架：書衣是明亮的粉彩（天藍／蜜桃／薄荷／奶黃／淡紫，各混一成主題色），書名深墨色。**手機（≤768px）不畫書架**，`renderHomeContinue()` 同時輸出 `.home-shelf-list`：一列一部經（`.home-item`，≥72px，整列可點、`data-file`／`data-continue` 沿用書架的點擊處理），最近讀的有主題色邊框與「繼續讀」；桌機隱藏清單、手機隱藏書架與說明欄。

### 首頁「入門次第」（2026-12-20，UI/UX 報告第 13 項）

- 站長在後台「推薦閱讀」頁的「入門次第（讀經路線）」文字框排路線：`#` 開頭是路線名稱（全形「｜」後一句說明），下面每行一篇（「｜」後是顯示的篇名），`//` 開頭是備註。存在 `settings.suggestList.readingPaths`（陣列；`lib/reading-paths.js` `parse()`／`toText()` 互轉，最多 6 條、每條 40 篇）。
- `/api/suggest-list` 回 `readingPaths`（`publicPaths()` 拿掉黑名單與不存在的檔；只寫檔名的交給前端 `resolveSuggestPath` 找）。不受推薦開關影響，清空文字框就不顯示。
- 首頁 `#homePaths`（今日複習下面）由 `reading-paths.js` 畫：前兩條直接顯示，其餘收在「其他路線」；每條有「已讀 N／M 篇」、每篇的讀完／%，先列下一篇附近 5 篇（「看全部」展開），主按鈕是「從第一篇開始／接著讀／下一篇」，接著讀會跳到上次讀到的行。進度取歷程、書籤、`read-map.js`，登入後隨帳號同步。測試 `tests/test-reading-paths.test.js`。

### 新讀者的首頁、使用說明入口（2026-12-21，UI/UX 審計第 4、5 項）

- 還沒劃過線時，`review-cards.js` `placeHomeReview()` 把 `#homeReview` 移到 `#homeColumns` 後面（「入門次第」在前）；劃線後移回書架下面。`#homeScrollCue` 寫「向下 · 第一個區塊的名稱」（`homeCueText()`）。
- `user-guide.js`（`window.MdwUserGuide`）：經藏最上層有「0-使用者教學」「使用說明」這類檔時，右上角選單與首頁頁尾顯示「使用說明」；經目載入後由 `loadTree()` 呼叫 `refresh()`。
- `resetHomeScroll()` 下一幀的補寫只在首頁還顯示時做，不會蓋掉搜尋結果頁還原的捲動位置（第 2 項）。

### 常用經名對照、相關經論（2026-12-22，UI/UX 審計第 1、A 項）

- 一張文字表，內建在 `lib/sutra-names-default.txt`（格式寫在檔頭），後台「經名對照」（`admin-sutra-names.js`）可改；改過的存 `settings.sutraNames`，與內建相同時不存。儲存後清 `searchCache`，立即生效。
- `lib/sutra-names.js`（純函式）：`parse()`、`build(text, paths, { fold })` → `mainsFor(q)`、`relatedFor(file)`、`problems`；`lib/sutra-names-server.js` 依「檔案樹＋表」快取索引並處理 `GET /api/sutra-names`、`GET /api/related-texts?file=`、`GET/POST /api/admin/sutra-names`（`check: true` 只檢查）。
- **本經排第一**：全文搜尋由 `pinHits()` 放到 `nameHits` 最前並標 `main`；首頁與側欄由 `sutra-names.js`（`pinHomeHits`、`renderTreeMains`，側欄那幾列在 `#fileTree` 外的 `#treeMains`）處理。完全相同的名稱才算；前端打字途中先給開頭相符的（最多 3 部）。
- **相關經論**：講記／註疏依表頭的資料夾分，標題含常用名稱或「講註用字」就算（長的先認），資料夾名稱結尾是經名的整個算；同一套合成一項。講記、註疏、異譯也連回本經。卷終頁尾由 `fillRelated()` 填，「經文資訊」展開時才填。測試 `tests/test-sutra-names.test.js`。

### 6.1 資料夾總覽與分享資料夾（v5.3.x，#376）

沒有手作總目錄的資料夾（大正藏、卍續藏等大多數），自動呈現整個資料夾的經目；也可以把整個資料夾分享出去。

- **網址**：`/?dir=<資料夾路徑>`（`parseUrlParams()` 回 `{ dir }`；空字串＝最上層）。前端 `app.js` §17e `openFolderView()`。
- **版面**（使用者選的第 5 版「清單＋右側預覽」）：左邊經目清單（篩選、鍵盤 listbox），右邊預覽（譯者、卷數、字數、閱讀時間、讀到幾 %、前幾個標題可直接跳、開頭一段；開始閱讀／繼續讀／朗讀／複製連結）。手機（≤768）點經名從下方滑出預覽。上層資料夾列子資料夾卡片；有「在這個資料夾上次讀到」的繼續讀卡。
- **有手作總目錄就直接開那份**：`lib/folder-overview.js` `isIndexName()`（經名本身含「目錄」的不算，如 `T2171《青龍寺求法目錄》`）。`isIndexName`／`parseName` 必須與 app.js `folderIndexName()`／`folderParseName()` 逐字相同（測試對照）。
- **入口**：檔案樹資料夾列右邊的 🗂️ 總覽鈕（2026-12-06 由「總覽 ›」文字改為 emoji，title／aria-label 保留「總覽」；取代原本的檔案數膠囊，點擊區以 `::after` 加大；檔案樹鍵盤 Enter 開總覽、空白鍵展開）、經文上方路徑列的資料夾段、首頁「瀏覽全部經目」（最上層）。
- **預覽摘要**：`GET /api/file-brief?path=`（路徑穿越擋掉；超過 8 MB 只讀前 2 MB），回譯者、卷數、前 12 個標題（含行號）、開頭一段、字數。
- **分享**：短連結 `/D<14碼>`（與 `/F` 同一套 cyrb53 雜湊，`dirCode()`；伺服器用經文清單推出所有資料夾反查，`resolveDir()`）。`/?dir=` 的首頁 HTML 換成資料夾自己的 og 標題、描述（前幾部經名）與 `/api/folder-card.jpg`。分享對話框三種：連結預覽（`size=og` 1200×630）、目錄卡片（`size=portrait` 1080×1350，米色紙底＋QR）、純文字目錄。圖由 `lib/folder-card.js` 以早安圖同一套 `@napi-rs/canvas` 與字型畫出。
- **總目錄頁的每講進度**（2026-12-20，UI/UX 報告第 5 項）：有手作總目錄的資料夾直接開總目錄，看不到上面的「讀到幾 %」。`read-map.js` 另存每篇讀到幾 %（localStorage `mdw-read-map-v1`，最多 5000 篇，登入後隨帳號同步，見 §19「每一篇的進度同步」；讀完的不會倒退），捲動存進度時記（library-lists.js `updateRecentProgress`）。打開總目錄時（`folderIndexName`），`annotateTocProgress()` 在每個連到經文的 wikilink 後面加「讀完／N%／上次讀到 N%」，篇名下加「這部共 N 篇：已讀完 X 篇・讀了一部分 Y 篇」與「繼續讀」。資料夾總覽查不到歷程時也用它。測試 `tests/test-read-map.test.js`。
- **測試**：`tests/test-folder-overview.test.js`（總目錄判斷、檔名拆解、預覽摘要、/D 反查、app.js 與 lib 函式逐字相同、/D 轉址、/?dir= og、/api/file-brief）。

---

## 7. 使用者偏好與排版控制

為提供無干擾、客製化且安全的閱讀體驗，`app.js` 提供「使用者偏好設定」彈窗（包含「外觀主題」與「視覺排版」兩大分頁，以及整合之「備份與還原」功能）：

```mermaid
flowchart TD
    PrefUI["使用者設定彈窗\n(#userSettingsOverlay)"] --> Tabs["設定分頁\n- 外觀主題 (Theme)\n- 視覺排版 (Typography & Layout)\n- 偏好備份與還原 (Backup & Restore)"]
    Tabs --> Settings["排版偏好項目\n- 字型大小 (px)\n- 行高 (1.6 / 1.8 / 2.0)\n- 文字對齊 (兩端 / 靠左)\n- 閱讀版寬 (800px / 1000px / 100%)\n- 自動閱讀進度記憶 (readProgress)\n- 寬鬆比對 (searchMode，與搜尋面板 ≈／= 按鈕同步)\n- 簡繁字形一併比對 (autoS2T)\n- 繁簡顯示 (displayScript)"]
    Settings --> StorageAPI["storage 安全封裝物件\n(get / set / remove / getJson / setJson)"]
    StorageAPI --> LocalStorage["localStorage 獨立持久化\n(基於 STORAGE_KEYS 常數池)"]
    Settings --> LiveApply["即時 CSS 變數與 DOM 更新\n(零重載刷新閱讀畫面)"]
    Settings --> S2TSearch["搜尋請求連動\n(variants=0 或 variants=1 傳遞後端)"]
```

### 7.1 集中式常數池與安全儲存封裝

為消除散落硬編碼（Magic Strings）並防止無痕瀏覽模式、Storage Quota 爆滿或損毀 JSON 導致程式崩潰，前端全面採用集中化儲存機制：

#### 1. STORAGE_KEYS 常數池

共 **26 組**鍵值（下表全部列出）：

| 鍵值常數 | 實際 localStorage 鍵值 | 說明 |
|---------|------------------------|------|
| `THEME` | `mdWebview-user-theme` | 外觀主題 ID（obsidian-dark, obsidian-light 等） |
| `FONT_SIZE` | `mdWebview-user-fontsize` | 使用者設定字體大小（數值 px） |
| `TEXT_ALIGN` | `mdWebview-user-textalign` | 文字對齊（`justify` 或 `left`） |
| `LINE_HEIGHT` | `mdWebview-user-lineheight` | 行高倍率（`1.6`, `1.8`, `2.0`） |
| `MAX_WIDTH` | `mdWebview-user-maxwidth` | **手機**閱讀容器寬度（預設 `95%`，百分比值） |
| `MAX_WIDTH_DESKTOP` | `mdWebview-user-maxwidth-desktop` | **桌面**閱讀寬度（每行字數段位 `cpl32`／`cpl40`／`cpl48`／`cpl58`／`full`，與手機分開存；舊 px 值與舊段位 `cpl50`／`cpl64` 自動轉段位） |
| `AUTO_S2T` | `mdWebview-auto-s2t` | 簡繁字形一併比對開關（`'true'` 或 `'false'`；鍵名沿用舊稱，備份檔向下相容） |
| `DISPLAY_SCRIPT` | `mdWebview-display-script` | 繁簡顯示（`'hant'` 或 `'hans'`；`i18n/boot.js` 也直接讀取此鍵） |
| `READ_PROGRESS_ENABLED` | `mdWebview-user-readprogress` | 是否啟用自動記錄/恢復閱讀進度 |
| `LAST_READ_PROGRESS` | `mdWebview-last-read-progress` | 最近閱讀經文路徑與行號錨點 |
| `RECENT_FILES` | `mdWebview-user-recentfiles` | 最近開啟經文清單（上限 20 筆 JSON） |
| `BOOKMARKS` | `mdWebview-user-bookmarks` | 書籤清單（JSON 陣列 `{path, title, line, ts}`） |
| `LIBRARY_PREFS` | `mdWebview-user-library` | 書籤與歷程抽屜的介面偏好：目前分頁、排序、收合的資料夾（v3.12.12） |
| `ADMIN_TOKEN` | `mdWebview-admin-token` | **已停用**：session 改存 HttpOnly cookie 後前端不再保存 token，此鍵只在登出時被 `remove()` 清掉舊資料 |
| `ADMIN_TZ` | `mdWebview-admin-tz` | 管理員後台報表指定顯示時區 |
| `DICT_FILE_ORDER` | `mdWebview-dict-file-order` | 辭典顯示順序偏好清單 |
| `DICT_FILE_SELECT` | `mdWebview-dict-selected` | 當前選中辭典索引標籤 |
| `FORCE_FULL` | `mdWebview-force-full` | 虛擬化超大經文強制全量展開旗標 |
| `SEARCH_MODE` | `mdWebview-search-mode` | 全文搜尋模式偏好（`'loose'` 或 `'strict'`） |
| `ANNOUNCEMENT_ACK` | `mdWebview-announcement-modal-ack` | 舊版彈窗的知曉紀錄（v4.7.1 起不再使用） |
| `HOME_NOTICE_DISMISSED` | `mdWebview-home-notice-dismissed` | 首頁公告已收起的那一則 |
| `INSTALL_DISMISSED` | `mdWebview-install-dismissed` | 婉拒安裝引導的時間戳（3 天內不再提示，見 §17） |
| `INSTALL_INSTALLED` | `mdWebview-install-done` | 已安裝至桌面的旗標，一旦寫入即永久停用所有安裝提示 |
| `SYNC_META` | `mdWebview-sync-meta` | 書籤／歷程／劃重點跨裝置同步的中繼資料：`uid`、`cursor`、墓碑、待送出清單（§14b） |
| `HIGHLIGHTS` | `mdWebview-user-highlights` | 劃重點清單（每處一筆，隨書籤同步；§17b） |
| `HIGHLIGHTS_LOST` | `mdWebview-highlights-lost` | 「找不到原處」的劃線標記（**只存本機**，不同步） |

#### 2. storage 防例外包裝工具
- `storage.get(key, fallback)`：內建 try-catch，無拋錯讀取字串。
- `storage.set(key, val)`：寫入安全包裝，捕獲 `QuotaExceededError` 並回傳 boolean。
- `storage.remove(key)`：安全移除項目。
- `storage.getJson(key, fallback)`：解析 JSON，語法錯誤或非預期格式時自動降級回傳 fallback。
- `storage.setJson(key, val)`：自動序列化為 JSON 字串並持久化。

### 7.2 偏好備份與還原機制

- **備份匯出**：於設定彈窗點擊「匯出設定」，將使用者閱讀偏好（含 `searchMode` 全文搜尋模式）、最近閱讀歷史、書籤與外觀打包為標準 JSON 下載（檔名見下方「個人匯出檔名」）。
- **書籤與劃線 Markdown（v4.9.0）**：同一區塊的「📝 下載書籤與劃線（Markdown）」（`exportLibraryMarkdown`）。對有劃線的文件向 `/api/file` 取原文（並行 4 份），以 `highlights.js` 的 `plainTextOfMarkdown` 轉成與畫面內文相近的純文字，再用 `locate` 找回每處劃線；`buildExcerpts` 每處取前後約 60 字、再往外最多 30 字找句讀收尾、不跨段落；同段且相距 ≤120 字（= 兩邊上下文會重疊）的劃線合成一段上下文，只出現一次，劃到的字以 `==…==` 標出，附「第 N 行」回原處連結與顏色。找不到原處、辭典條目或取不到原文時，改用劃線當時記下的前後文（各 24 字）。沒有劃線的書籤列在「其他書籤」。此檔只供閱讀，不能還原。
- **個人匯出檔名（v4.9.1）**：JSON 備份與書籤劃線 Markdown 都命名為「網站站名-使用者名稱-標籤-日期」（`personalExportFileName` → `highlights.js` 的 `exportFileName`），例：`大覺藏集-覺明-書籤與劃線-2026-11-02.md`、`…-個人偏好備份-….json`。未登入或單機模式省略使用者名稱；名稱是 email 時只取 @ 前；去掉 `\/:*?"<>|` 與控制字元，每段最長 40 字。後台的設定／日誌匯出檔名不變。
- **資安防護**：匯出程序**嚴格剔除** `STORAGE_KEYS.ADMIN_TOKEN` 與敏感授權資料，確保使用者備份檔案不慎外流時無任何資安風險。
- **還原驗證與向下相容**：支援拖曳或上傳 JSON 檔案，進行結構合法性檢查後原子化覆蓋偏好並即時刷新介面；`searchMode` 經值驗證（只接受 `'loose'` 或 `'strict'`）後還原，若舊備份檔無此欄位則維持現狀，具備完全向下相容性。
- **UI 整合淨化**：移除舊版位於 UI 底部左下角的重複「下載備份」按鈕，統一集中由「使用者設定」彈窗掌管，維持首頁與閱讀介面的乾淨簡約。

### 7.3 簡繁字形一併比對依瀏覽器語言自動啟用（v3.10.3）

站台內文一律為繁體，簡體中文使用者初次造訪時會有閱讀落差，因此對他們預設開啟 `autoS2T`（v3.11.0 起代表「搜尋時簡繁字形一併比對」，見 §5.3；v3.10.x 以前是把查詢簡轉繁）。這項行為刻意寫得保守，避免變成「自作主張」：

**啟動順序是硬性要求**

`maybeAutoEnableS2TFromLocale()` 必須在 `const userAutoS2T = storage.get(...)` **之前**執行（`app.js` 第 205 行）。若順序顛倒，`state.autoS2T` 會先套用舊值（`null → false`），自動啟用的結果永遠進不到 state。此順序由 `tests/test-variant-locale.test.js` 斷言鎖定。

**絕不覆寫使用者已表達的偏好**

```js
if (existing === 'true' || existing === 'false') return false;
```

這是整個設計最重要的一條。若每次載入都依語言重新判斷，使用者手動關閉後下次進站又被打開，等於設定功能失效。因此只有 `AUTO_S2T` 完全不存在時才介入。

**必須寫入 localStorage，不能只改記憶體狀態**

若只改 `state`，重新整理即失效、換分頁不同步、偏好備份匯出不一致，也無法阻止每次載入重複自動啟用。寫入 localStorage 同時解決這四個問題。

**語言判定規則**（`isSimplifiedChineseLocale()`）

| 標籤 | 判定 | 理由 |
| :--- | :---: | :--- |
| `zh-CN`／`zh_CN`／`zh-CN.UTF-8` | ✅ | 地區碼；分隔符先正規化為 `-` |
| `zh-Hans`／`zh-Hans-CN` | ✅ | 語法標記，Chrome 部分平台採用而非地區碼 |
| `zh-SG` | ✅ | 新加坡官方使用簡體 |
| `zh-TW`／`zh-HK`／`zh-Hant` | ❌ | 明確為繁體 |
| `zh`（裸標籤） | ❌ | 無法區分繁簡，寧可維持站台原本的繁體預設 |

判定僅取 `navigator.language`（主要語言），不讀 `navigator.languages`。一個主要語言為英文、僅將 `zh-CN` 排在次要順位者，預期介面語境仍是英文，不應被套用轉換。

`navigator` 不可用或 localStorage 拋錯時，函式一律回傳 `false` 且不拋出例外，確保啟動流程不中斷。

**端對端驗證**（以 CDP `Page.addScriptToEvaluateOnNewDocument` 於頁面載入前覆寫 `navigator.language`）：

| 語言 | 既有設定 | 預期 | 結果 |
| :--- | :--- | :--- | :---: |
| `zh-CN` | 無 | 自動設為 `true`，開關勾選 | ✅ |
| `zh-Hans` | 無 | 自動設為 `true`，開關勾選 | ✅ |
| `zh-TW` | 無 | 保持未設定、開關未勾 | ✅ |
| `en-US` | 無 | 保持未設定、開關未勾 | ✅ |
| `zh-CN` | `'false'` | 尊重既有值，不覆寫 | ✅ |
| `zh-TW` | `'true'` | 保持 `'true'` | ✅ |

### 7.4 繁／簡顯示切換（v3.10.7）

全站預設以繁體顯示；右上角整合選單（`#userMenuPanel`）的「繁簡顯示」可切換整個網站（介面與經文）為簡體，點擊立即切換並寫入 `DISPLAY_SCRIPT`；偏好設定「繁簡顯示」也有同一組選項。

**首次造訪自動切換**

`maybeAutoSelectDisplayScriptFromLocale()` 沿用 §7.3 的三條原則：在讀取 `userDisplayScript` 之前執行、絕不覆寫已存的 `'hant'`／`'hans'`、結果寫入 localStorage。只有「這一次是自動切換」時才在右上角選單按鈕下方顯示提示（簡體撰寫，說明依瀏覽器語言切換、可從右上角選單切回），15 秒後或按「知道了」關閉；之後重新整理不再出現。

**轉換方式：瀏覽器端即時轉換，原文不動**

經文與介面原文都是繁體，伺服器、ETag、SSR 爬蟲頁一律不變。簡體顯示由 `i18n/display-script.js` 在瀏覽器端轉換畫面上的文字節點：

| 區域 | OpenCC 轉換 | 修正表 | 理由 |
| :--- | :--- | :--- | :--- |
| 內文區：`#markdownBody`、`#fileTree`、`#searchResults`、`#tocList`、`#dictResults`、`.file-path`、最近閱讀與書籤… | `tw → cn` 逐字 | `content` | 不做詞彙替換，避免經文用詞被改寫（「軟體」不會變「软件」） |
| 介面區：其餘所有元素 | `twp → cn` 含詞彙 | `ui` | 台灣用語轉大陸用語（檔案→文件、搜尋→搜索、設定→设置） |

- **不轉換**：`script`、`style`、`textarea`（內容）、`code`、`pre`、`kbd`、`samp`、`svg`、`.katex`、`.mermaid`、`[data-no-t2s]`、可編輯區。屬性只轉 `title`、`placeholder`、`aria-label`；`href`、`src`、`id`、`data-*` 不動。
- **動態內容**：`MutationObserver` 監看整份文件，虛擬捲動區塊、搜尋結果、Toast 等新節點自動轉換，`app.js` 的渲染程式不需個別處理。
- **保留原文**：每個被轉換的文字節點與屬性都以 `WeakMap` 記住原文。切回繁體時逐字還原，而非以簡轉繁反推（後／后、髮／发、乾／干 無法反推）。搜尋高亮會切開文字節點、新節點沒有原文紀錄；切回時若偵測到這類節點，就重新渲染目前檔案，確保與原文一致。
- **二次轉換防護**：OpenCC 有三個輸出字再轉一次還會改變（麼→么→幺、薴→苧→苎），程式複製已轉換文字成新節點時會被誤轉，故這些字原樣保留；清單由測試全字掃描驗證。
- **修正表** `i18n/content-terms.js`：鍵是 OpenCC 轉換「後」的簡體字串，例如 `['干慧地', '乾慧地']`。檔頭說明新增步驟。

**搜尋銜接**

- 簡體顯示時 `s2tQueryEnabled()` 一律為真，搜尋以**字組比對**（§5.3）：查詢不改寫，輸入框保留使用者輸入；畫面上的簡體字必定與原字同組，所見即可搜。
- 劃詞搜尋與辭典查詢以 `originalTextOfRange()` 取回**繁體原文**（逐字對齊 `range.toString()`）後送出。
- 閱讀區高亮（`termRegexSource`／`sameSearchChar`）、頁內搜尋（`highlightTextNodes`）與辭典詞頭查詢都以字組比對；wikilink 標題索引（`buildHeadingMap`）以原文建立。

**載入與防閃爍**

- OpenCC（`vendor/opencc/t2cn.js`，opencc-js 1.4.2，約 110 KB，MIT／Apache-2.0）只在簡體顯示時才下載；Service Worker 仍預快取，離線時也能切換。
- OpenCC 簡→繁（`vendor/opencc/cn2t.js`，opencc-js 1.4.2，約 1.1 MB）只在伺服器端用：audio.cpp ASR（qwen3-asr）回的簡體逐字稿轉成台灣繁體再寫進 `<音色>.txt`；第一次轉寫時才載入，瀏覽器不下載。
- `i18n/boot.js` 於 `<head>` 同步執行：預判本次為簡體時先設 `data-display-script="hans"` 並預載 OpenCC，CSS 隱藏 body；`app.js` 轉換完成後設 `data-t2s-ready` 才顯示，4 秒保底。
- 簡體顯示改用系統簡體字型（`--cjk-serif`／`--cjk-sans`），避免 Noto Serif TC 以台灣字形畫簡體字。
- `<html lang>` 隨之切換為 `zh-Hans`／`zh-TW`；前端日期格式改用 `activeLocale()`。OpenCC 載入失敗時畫面退回繁體並提示，但不改寫偏好，下次進站再試。

**介面字串表（i18n）**

`i18n/zh-TW.js`、`i18n/zh-CN.js` 只收錄需依語系撰寫不同措辭的字串（切換按鈕、首次提示、設定說明），以 `mdI18n.t(key, params)` 查表、`data-i18n`／`data-i18n-attr` 標記靜態 HTML。其餘介面文字由上表的介面區轉換處理，因此不必把全部 UI 字串搬進字串表。兩份表的鍵、`{參數}` 與 `index.html` 標記的一致性由 `tests/test-i18n.test.js` 檢查。

**備份相容**：`exportUserPreferences` 匯出 `displayScript`；匯入時只接受 `'hant'`／`'hans'`，舊版備份沒有此欄位時保留目前設定。

**端對端驗證**（無頭 Chrome，以 CDP 覆寫 `navigator.language`）：

| 情境 | 預期 | 結果 |
| :--- | :--- | :---: |
| `zh-CN` 首次造訪 | 自動切簡體、寫入 `'hans'`、按鈕顯示「简」、出現提示、介面與經文皆簡體 | ✅ |
| 重新整理 | 維持簡體、不再提示 | ✅ |
| 簡體下頁內搜尋（簡／繁關鍵字）、全庫搜尋（簡體輸入） | 皆可命中，結果以簡體顯示 | ✅ |
| 簡體下劃詞搜尋 | 送出繁體原文「照見五蘊」 | ✅ |
| 辭典結果與詞條 | 以簡體顯示 | ✅ |
| 頁內搜尋高亮後切回繁體 | 經文與直接以繁體開啟者逐字相同 | ✅ |
| `zh-TW` 首次造訪 | 維持繁體、不寫入、不提示、不下載 OpenCC | ✅ |
| 繁體下手動切簡體 | 即時轉換、記住偏好、不跳首次提示 | ✅ |
| 375px 行動版 | 按鈕可見且在畫面內 | ✅ |

---

## 8. 後端模組架構與 API 路由索引

後端採用 **原生 CommonJS 模組解耦架構**，無任何外部第三方 HTTP 框架（如 Express/Fastify）。`server.js` 作為頂層組裝入口，所有重型與專項業務邏輯抽離至 `lib/` 目錄下的原生模組。

### 8.1 lib/ 原生模組職責劃分

`lib/` 目前共 **44 個原生模組**（下表逐一列出）。下圖只畫出最常被引用的核心，其餘（帳號／科判／早安圖／首頁／整合金鑰等）見表格：

```mermaid
flowchart TD
    ServerEntry["server.js (主服務入口 6,893 行)\nHTTP 生命週期 / 主路由分發 / 定時維護排程"]

    ServerEntry --> ConstMod["lib/constants.js\n全域常數 / MIME / 安全標頭"]
    ServerEntry --> UtilMod["lib/utils.js\n時區 / PRNG / 爬蟲辨識 / 路徑安全"]
    ServerEntry --> ConfMod["lib/config.js\n三層設定優先序 / 磁碟熱重載"]
    ServerEntry --> AuthMod["lib/auth.js\nPBKDF2 / Session / 30 req/s 限流"]
    ServerEntry --> PoolMod["lib/worker-pool.js\nRender & Index 線程池調度與容錯"]
    ServerEntry --> StatMod["lib/static-cache.js\n記憶體 LRU 快取 / ETag 304 / SSR 注入"]
    ServerEntry --> LogMod["lib/logger.js\n600筆環狀記憶體日誌緩衝"]
    ServerEntry --> AnaMod["lib/analytics.js\n90天持久日誌 / 7天修剪 / 報表導出"]
    ServerEntry --> TextMod["lib/markdown.js & lib/text.js\nFrontmatter 剝離 / Bigram 透明文本處理"]
    ServerEntry --> KepanMod["lib/kepan.js\n科判樹抽取 / 講輪分組 / 另講對照"]
    ServerEntry --> ShareMod["lib/share-card-server.js\n早安圖繪製 / 背景圖庫 / Worker 管理"]
```

> `lib/kepan.js` 產出的科判樹只含科名與位置（不含內文），由 `/api/kepan` 以精簡陣列格式回傳；前端側欄由根目錄的 `kepan-sidebar.js` 呈現（見 §20）。

| 模組檔案 | 核心職責 | 主要導出方法與物件 |
|---------|---------|-------------------|
| `lib/constants.js` | 集中定義系統全域常數、MIME 類型、安全性 HTTP 標頭與版本資訊 | `APP_ROOT`, `PORT`, `CONFIG_PATH`, `APP_VERSION`, `MAX_LOG_BUFFER`, `CRAWLER_UA_REGEX`, `LOG_DIR`, `INDEX_DIR`, `ANALYTICS_STORE_PATH`, `MIME_TYPES`, `SECURITY_HEADERS` |
| `lib/index-dir.js` | 索引快取檔名清單與舊位置遷移：啟動時把 `LOG_DIR` 裡的 `*-index-cache.*` 搬到 `INDEX_DIR`（同檔案系統 rename；跨掛載點 EXDEV 改為複製→改名→刪舊檔；目的地已有檔以新為準；失敗只記警告，索引照常重建） | `INDEX_CACHE_FILES`, `migrateLegacyIndexFiles` |
| `lib/watch-filter.js` | 檔案監視事件過濾（v4.30）：只有 `.md`、目錄或無法判斷的異動才觸發全文／辭典索引重建，附件（PDF、圖片…）的改寫不算 | `isIndexRelevantChange` |
| `lib/bone-page.js` | 白骨觀 3D 骨骼頁 `GET /bones`（§30） | `handle`、`isBoneRoute`、`locateSteps`、`findSutraPath` |
| `lib/html-page.js`、`lib/html-page-bridge.js` | 互動網頁（§29）：路徑檢查、隔離標頭、標題與簡介、給搜尋引擎的純文字；bridge 是放進頁面 `<head>` 最前面的小幫手（在瀏覽器跑） | `create`、`isPagePath`、`stripDocExt`、`describe`、`pagesInTree` |
| `lib/utils.js` | 零依賴通用公用函數：字串跳脫、時區轉換、PRNG、安全解碼與路徑遍歷防護 | `escapeXml`, `formatTimestampInTz`, `mulberry32`, `getCrawlerName`, `isCrawlerRequest`, `isBotEntry`, `extractAnalyticsPath`, `getRootRealpath`, `isRealPathWithinRoot`, `flattenMarkdownFiles`, `getClientIP`, `getBaseUrl`, `safeDecodeURI`, `safeDecodeURIComponent` |
| `lib/config.js` | 系統設定生命週期管理：3 層優先序載入、原子儲存、`fs.watch` 熱重載、Markdown/辭典根路徑解析與記憶化快取 | `config`, `loadConfig`, `saveConfig`, `setupConfigWatcher`, `resetConfigWatcher`, `getMdRoot`, `deriveDictRoot`, `getDictionaryPath`, `invalidateMdRootMemo`, `isRealPathWithinMdRoot` |
| `lib/auth.js` | 管理員權限閘門（讀 `lib/session.js` 的 session 並檢查 role=admin）、時序安全比對、滑動視窗 API 限流（30 req/s）、CSRF 同源驗證 | `loginAttempts`, `MAX_ATTEMPTS`, `LOCK_DURATION`, `MAX_LOGIN_ENTRIES`, `checkApiRateLimit`, `timingSafeCompare`, `hashPassword`（僅舊格式）, `verifySameOrigin`, `getAdminUser`, `isAuthenticated`, `isAuthorizedAdmin`, `requireAdmin`, `readJSONBody` |
| `lib/db.js` | 帳號資料庫（`node:sqlite`，WAL）：結構遷移、所有 SQL、每日備份與還原、過期資料清理 | `open`, `close`, `isAvailable`, `getStatus`, 使用者／第三方綁定／信件 token／邀請碼／session／稽核紀錄／設定的存取函式, `backupNow`, `restoreBackup` |
| `lib/password.js` | scrypt 密碼雜湊（PHC 格式字串）、舊 PBKDF2 相容與登入時自動升級、密碼規則 | `hashPassword`, `verifyPassword`, `needsRehash`, `validatePassword`, `legacyPbkdf2Hash` |
| `lib/session.js` | Cookie session（`__Host-mdw_sid`／`mdw_sid`，HttpOnly、SameSite=Lax）、沒用才過期（一般 30 天、管理員 7 天）、重新驗證時窗 | `startSession`, `getSession`, `getUser`, `endSession`, `hasRecentReauth`, `markReauth`, `isSecureRequest` |
| `lib/accounts.js` | 帳號路由：註冊、登入、驗證信、重設密碼、我的帳號、第三方登入回調、`/privacy` `/terms`、`/api/health`、後台帳號 API；登入限速與防機器人 | `init`, `handle`, `isAccountRoute`, `ADMIN_ROUTES`, `setupFirstAdmin`, `handleLegacyAdminLogin`, `handleLogout` |
| `lib/oauth.js` | Google（OIDC + PKCE）、Facebook、Apple（form_post）登入流程 | `begin`, `complete`, `enabledProviders`, `getStatus` |
| `lib/mailer.js` | 寄信（Resend HTTP API，或 `log` 模式只寫日誌；可帶 cid 內嵌附件） | `send`, `renderMail`, `getStatus`, `getOutbox` |
| `lib/reports.js` | 每日／每週報表信：統計、信件 HTML、排程、後台 API 資料 | `buildReport`, `renderReport`, `renderPreview`, `sendReport`, `dueReports`, `start`, `status` |
| `lib/report-chart.js` | 報表圖表：同一份場景輸出 SVG（預覽）與 PNG（信件，零依賴點陣化） | `timeChart`, `toSvg`, `toPng` |
| `lib/turnstile.js` | Cloudflare Turnstile 伺服器端驗證 | `verify`, `isConfigured`, `getSiteKey` |
| `lib/worker-pool.js` | 背景 Worker Thread 池生命週期調度：Render Pool 與 Index Pool 管理、Backpressure 佇列上限、逾時熔斷重生、指數退避防 Crash Loop | `workerPool`, `indexWorkerPool`, `initWorkerPool`, `initIndexWorkerPool`, `renderWithWorker`, `executeIndexJob`, `runIndexWorkerPool`, `terminateWorkerPools` |
| `lib/analytics.js` | 訪客統計與行為日誌：90 天持久化存取紀錄、7 天自動修剪排程、動態指標即時聚合、時區校正查詢、CSV/JSON 匯出 | `analyticsStore`（**getter**，見 §13.1）, `getLogFilePath`, `appendToPersistentLog`, `getAnalyticsEventId`, `assignAnalyticsEventSeq`, `updateAnalyticsStoreEntry`, `saveAnalyticsStore`, `queueAnalyticsStoreEntry`, `initializeAnalyticsStore`, `cleanOldLogsJob`, `pruneAnalyticsLogEntry`, `buildAggregateAnalyticsData`, `getAnalyticsData`, `parseAnalyticsRange`, `setInMemoryLogBufferRef` |
| `lib/logger.js` | 記憶體結構化系統日誌：600 筆環狀緩衝（Ring Buffer）、後台 API 輸出、標準控制台日誌封裝、**唯一 URL 解碼點** | `systemLogBuffer`, `pushToLogBuffer`, `Logger` (`info`, `warn`, `error`, `debug`) |
| `lib/quiet-log.js` | 「失敗了照常往下走」的地方留紀錄：同一件事預設 10 分鐘記一次，下一次附上略過幾次；logger 沒載入時退回 console（不把工作執行緒帶起來）。寫 `catch (_) {}` 前先想是否該用它；檔案不存在用 `isMissing(err)` 排除 | `warn`, `error`, `isMissing` |
| `lib/static-cache.js` | 靜態資產快取與 SSR 注入：記憶體 LRU 快取（5s TTL）、內容雜湊 ETag 與 If-None-Match 304 快速協商、依請求網址決定的 Cache-Control（`?v=` 等於目前指紋或該檔指紋才 immutable）、sw.js 現讀現換（並內嵌逐檔指紋表）、Gzip／Brotli 壓縮（每種編碼只壓一次）、首頁動態 SSR 注入與組好後快取（只換 nonce）、JSON 的 ETag／304 協商（`sendJSONCached`）、**I/O 失敗記錄** | `serveStatic`, `staticCache`, `sendCompressed`, `sendJSON`, `sendJSONCached`, `indexHtmlHeaders`, `escapeHtmlString`, `safeJsonForScript`, `getIndexHtml`, `contentEtag`, `staticCacheControl` |
| `lib/asset-version.js` | 前端資源內容指紋（`<版本>-<雜湊>`）：破快取用 `?v=`（逐檔，`getAssetFileVersion`）與 `sw.js` `CACHE_VERSION`（全部檔案合併）的唯一來源；5s TTL 重新 stat、簽章改變才重算 | `getAssetVersion`, `getAssetFileVersion`, `getAssetFileVersions`, `createAssetVersioner`, `listClientFiles` |
| `lib/bigram-store.js` | 主庫全文索引的緊湊存放格式 BGX9（v5.2.9，#348）：`PackedBigrams`（排序鍵 `Uint32Array`、位移、postings 三段連續陣列，二分搜尋；介面與 Map 相容 `get/size/has/entries`），非 BMP 等特殊鍵放 `extra` 小 Map；序列化與解析（舊 BGX7/8 轉換） | `PackedBigrams`, `serializeIndex`, `parseIndex`, `encodeKey`, `decodeKey`, `MAGIC_PACKED`, `EMPTY` |
| `lib/index-build.js`、`lib/index-build-worker.js` | 全文索引在工作執行緒建立與合併（2026-12-23）：整庫切成數段平行斷字（數字鍵），再合併成 `PackedBigrams`；增量更新的合併也在工作執行緒。結果放 `SharedArrayBuffer`，傳回主執行緒不用複製 | `buildInWorkers`, `mergeInWorker`, `splitTasks` |
| `lib/search-ctx.js` | 搜尋結果的長上下文 `ctx` 分兩次送：第一次只給前 30 部經，其餘用同一網址加 `ctxfrom`／`ctxn` 拿（不算新搜尋） | `hold`, `slice`, `parseQuery` |
| `lib/ssr-guard.js` | 爬蟲版頁面保護（v5.2.9，#347，§2）：每 IP token bucket、同時渲染上限與排隊、依大小＋mtime 的渲染快取（同時到的請求共用一次渲染） | `allow`, `acquire`, `release`, `getOrRender`, `reset`, `stats`, `RATE_PER_SEC`, `RATE_BURST`, `MAX_CONCURRENT`, `MAX_WAITING`, `MAX_RATE_ENTRIES` |
| `lib/crawler-home-links.js` | 爬蟲首頁「精選推薦經文」：後台推薦清單先整理（「 / 」、缺 .md），確認是檔案才用 `?file=`、是資料夾用 `?dir=`、不存在就不列（Google Search Console 404 修正） | `create` → `resolveSuggestLink`, `buildLinks`；`normalizeSuggestPath` |
| `lib/renderer-tag.js` | `render-worker.js` 內容的指紋，接在 `/api/render`、`/api/render-chunk` 的 ETag 後面；渲染規則改了、檔案沒動時，瀏覽器的舊 ETag 也會失效 | `RENDERER_TAG` |
| `lib/media-lookup.js` | 經文引用的圖片／PDF 要到哪些位置找，以及路徑長度與層數上限 | `candidatePaths`, `mimeOf`, `tooLong` |
| `lib/public-settings.js` | 可以公開給所有人的設定欄位白名單；新增設定預設不公開 | `PUBLIC_SETTINGS`, `pickPublic` |
| `lib/rate-key.js` | 限速用的來源鍵：IPv4 原樣、IPv6 取 /64 網段；計數表滿了時丟掉樣本中次數最少的（不丟鎖定中的）。只給限速用，分析與日誌照舊用 `getClientIP()` 的原始位址 | `rateLimitKey`, `expandIPv6`, `evictLowest` |
| `lib/index-units.js` | 索引段落：大檔與辭典第一個條目之前的內容也成一段（2026-12-23）；舊版索引缺這一段時只補建那些檔 | `unitsFromSections`, `filesWithUnindexedHead` |
| `lib/search-empty.js` | 索引找不到同段落候選時，縮小到「各詞都出現過」的檔；一檔都沒有就直接回報沒有結果，不重讀整個經藏（2026-12-23） | `filesWithAllTerms` |
| `lib/send-file.js` | 串流檔案到回應，讀者中途離開時一定關檔（2026-12-23） | `pipeFile` |
| `lib/search-guard.js` | 全文搜尋資源上限：查詢最多 500 字、20 個詞（400）；索引沒縮小範圍時的全庫逐檔掃描同時最多 2 個（503＋Retry-After） | `queryProblem`, `tryAcquireFullScan`, `busyError`, `MAX_QUERY_CHARS`, `MAX_TERMS`, `MAX_FULL_SCANS` |
| `lib/time-buckets.js` | 數據分析的統一期間定義（v5.2.8，#342）：`1d`＝最近 24 個當地整點小時（24 格），`Nd`＝後台時區最近 N 個日曆日（含今天，N 格）；處理日光節約與 :30 偏移時區；Intl 格式器每時區只建一次。網站流量、朗讀統計、活躍使用者、報表信共用 | `HOUR_MS`, `DAY_MS`, `RANGE_DAYS`, `validTz`, `tzParts`, `tzOffset`, `zonedMidnight`, `dateKey`, `localClock`, `analyticsWindow`, `dayWindow` |
| `lib/markdown.js` | Markdown 與 Frontmatter 文本處理：YAML 標頭剝離、metadata 解析與行號偏移 (lineOffset) 計算 | `stripFrontmatter` |
| `lib/text.js` | 索引與搜尋共用的文本正規化層：CJK 判定、標點/換行透明集合判定、Bigram 抽取、寬鬆模式比對與文本掃描（Index/Render Worker 皆引用，確保索引抽取透明集 ⊇ 掃描透明集） | `isCJKIdeograph`, `isTransparent`, `extractBigramsFromText`, `normalizeLooseTerm`, `SNIPPET_RADIUS`, `localLineAt`, `findLoose`, `matchLooseSequence`, `scanText` |
| `lib/home.js` | 首頁內容的伺服器端純函式：每日經文預設清單與解析、時段輪換（同一時段所有讀者看到同一句）、經句代號 `verseId`、辭典釋義摘要 | `DEFAULT_DAILY_VERSES`, `MAX_VERSES`, `parseVerses`, `versesToText`, `resolveVerses`, `verseKey`, `verseId`, `parseQuoteMarkdown`, `mergeVerses`, `DEFAULT_VERSE_ROTATE_HOURS`, `normalizeRotateHours`, `timezoneOffsetMs`, `verseSlot`, `verseIndexForSlot`, `pickRotatingVerse`, `excerptFromMarkdown` |
| `lib/sutra-quotes.js` | 每日經文的**資料夾來源**：讀 `sutra-quote/` 下所有 `.md`（一行一句「經句｜出處｜經文路徑」，只認全形「｜」），10 秒節流重掃、mtime/size 沒變就不重新解析 | `quoteDir`, `getFolderVerses`, `resetCache` |
| `lib/integrations.js` | 寄信與 Turnstile／第三方登入金鑰的**兩層來源**（環境變數優先，否則用後台存進 `app_settings`）；金鑰以 AES-256-GCM 加密（金鑰檔 `secrets.key`，權限 600）；金鑰只寫不讀，API 只回末四碼 | `FIELDS`, `get`, `source`, `describe`, `set`, `mask`, `isProviderEnabled`, `setProviderEnabled` |
| `lib/read-map-store.js` | 每一篇讀到哪裡的同步（`POST /api/me/read-map`），每帳號最多 5000 篇 | `syncReadMap`、`exportFor` |
| `lib/library-store.js` | 書籤與閱讀歷程的伺服器端同步（`POST /api/me/sync`）：以使用者遞增 `seq` 當游標（不受裝置時鐘影響）、墓碑、配額與列數上限 | `syncLibrary` |
| `lib/share-quotes.js` | 選字製作的早安圖（選句）純函式：到原檔核對選取的字（只比 `\p{L}\p{N}`、簡繁 fold）、卡片文字一律取自原檔、代號產生 | `MAX_CHARS`, `MIN_CHARS`, `MAX_INPUT_CHARS`, `QUOTA_PER_HOUR`, `QUOTA_PER_DAY`, `ID_RE`, `cleanMarkdownLine`, `buildKey`, `cardLength`, `tidyCardText`, `locate`, `extractQuote`, `textKey` |
| `lib/share-qr.js` | 早安圖 QR 碼的短網址：`/V<7碼><版型>`（每日經句）、`/Q<7碼><版型>`（經文選句），全大寫英數以縮小 QR 密度；掃描後 302 轉到原文那一行並記 `qrScan` | `CODE_LEN`, `shortCode`, `qrUrl`, `parseQrPath`, `findLine`, `candidateFiles`, `locateVerse`, `fileUrl` |
| `lib/share-link.js` | 經文某一行的短分享連結：`/F<14碼>[L<行>]`，14 碼 = 經文路徑（NFC）的 53 位元 cyrb53 雜湊（小寫十六進位），整條只有英數字，貼進 LINE、Google Chat 都不會斷；伺服器用經文清單反查，無需資料庫。結尾 `M`／`O`（`parsePath()` 的 `mindmap`／`outlineMap`）轉成 `&mm=1`／`&mm=2`，打開後直接顯示科判／大綱心智圖。雜湊必須與 `app.js` 的 `shareHash53()` 逐字相同 | `hash53`, `pathCode`, `parsePath`, `indexFor`, `resolve` |
| `lib/folder-overview.js` | 資料夾總覽（沒有手作總目錄的資料夾自動列出經目，`/?dir=`，app.js §17e，見 §6.1）：資料夾短連結 `/D<14碼>`（與 `/F` 同一套雜湊，用經文清單推出所有資料夾反查）、手作總目錄檔名判斷、檔名拆編號、右側預覽摘要。`isIndexName`／`parseName` 必須與 app.js `folderIndexName()`／`folderParseName()` 逐字相同（測試對照） | `parseDirPath`, `dirCode`, `dirIndexFor`, `resolveDir`, `isIndexName`, `parseName`, `parseBrief` |
| `lib/folder-card.js` | 分享資料夾的圖：`/api/folder-card.jpg?dir=&size=og\|portrait`（1200×630 連結預覽、1080×1350 目錄卡片含 QR），用早安圖同一套 @napi-rs/canvas 與字型 | `SIZES`, `normalizeSize`, `render`, `draw`, `available` |
| `lib/share-card-draw.js` | 早安圖真正畫圖的那一段（v4.24.0）：背景圖解碼快取、`bg` 變體縮圖（第一次用到就縮成剛好蓋滿 1620×2025 存到 `bgDir`，重開機後沿用）、畫圖＋JPEG 編碼。給 Worker 與主執行緒備援共用 | `createDrawer`, `bgVariantSize`, `bgVariantName`, `writeAtomic`, `lruGet`, `lruSet` |
| `lib/share-card-render-worker.js` | 早安圖的畫圖工作執行緒（v4.24.0）：`ShareCard.draw` 是同步的，8 張壓在主執行緒會讓全站卡 0.4–1.6 秒，搬到這裡後主執行緒只收發訊息；v4.30.0 起 Worker 是按需開的執行緒池（`SHARE_CARD_WORKERS`，預設可用核心數 − 1、上限 4，Docker 有 CPU 限制時跟著縮），8 張預覽可多條並行；每條各留一份背景圖解碼快取（約 100MB） | （Worker 入口，無具名導出） |
| `lib/section-index.js` | 章節索引引擎（從 `server.js` §11 拆出，2026-12）：`getSectionIndex`、二進位磁碟快取、去抖寫入、`sectionIndexMetrics`。`server.js` 啟動時 `create(deps)` 一次，同名函式轉接 | `create` → `getSectionIndex`、`sectionIndexCache`、`dictSectionIndexCache`、`sectionIndexMetrics`、`sectionIndexBinLoaded`（getter）等 |
| `lib/dict-index.js` | 辭典索引與 API（從 `server.js` §13 拆出，2026-12）：`buildDictIndexAsync`、二進位快取、`handleDictHeadwords`、`handleDictSearch`；`dictIndex` 以 getter 給 `server.js` 讀 | `create` → `dictIndex`（getter）、`buildDictIndexAsync`、`handleDictHeadwords`、`handleDictSearch` 等 |
| `lib/share-card-api.js` | 每日經文與早安圖 API（從 `server.js` §18 拆出，2026-12）：每日經文（`collectDailyVerses`、`handleDailyVerseApi`）、早安圖（`handleShareCardImage`、`handlePicCard`、事件統計）、經文短連結與經句分享（`handleShortFileRedirect`、`handleCreateShareQuote`…），共 19 個函式 | `create` → 各 `handle*`、`collectDailyVerses`、`withVerseId`、`sendIndexWithShareOg` |
| `lib/folder-api.js` | 資料夾總覽 API（從 `server.js` 拆出，2026-12）：`/D` 資料夾短連結、資料夾分享連結、`/api/folder-card.jpg`、右側預覽摘要 | `create` → `handleShortDirRedirect`、`handleDirShareLink`、`handleFolderCard`、`handleFileBrief` |
| `lib/share-card-server.js` | 早安圖伺服器端：`pic-card/` 背景圖庫遞迴掃描（每分鐘最多重掃一次）、依「經句＋日期」雜湊挑圖、`@napi-rs/canvas` 延遲載入（失敗＝不能畫，回 503）、字型註冊、成品磁碟快取與 Worker 管理 | `picDir`, `fontDirs`, `listPics`, `describePics`, `readImageSize`, `pickPic`, `resolvePic`, `isRealPicPath`, `available`, `status`, `render`, `cacheDir`, `cacheStatus`, `shutdown`, `decodeCount` |
| `lib/share-stats.js` | 早安圖事件定義與統計彙整：事件寫成 `tag = 'ShareCard'` 的結構化日誌、聚合成趨勢列；不記帳號與問候語 | `TREND_FIELDS`, `SHARE_TAG`, `SHARE_EVENTS`, `CLIENT_EVENTS`, `SEND_EVENTS`, `ERROR_STAGES`, `sanitizeShareFields`, `shareFieldsOf`, `isShareServerEntry`, `shareKeysOf`, `summarizeShareMap`, `emptyShareSummary`, `withVerseTexts`, `emptyTrendRow`, `addEventToTrendRow`, `addShareMapToTrendRow`, `emptyHourBins` |
| `lib/tts.js` | 朗讀（§24）：audio.cpp 代理與健康檢查、優先佇列與 single-flight、回應驗證、ffmpeg 後製、文件斷句的記憶體快取、限額、`/api/tts/*` 與 `/api/admin/tts/*` 路由 | `init`, `start`, `stop`, `isTtsRoute`, `handle`, `getSettings` |
| `lib/tts-store.js` | 朗讀音檔的內容定址快取與 `tts.db`（blob 索引、每日統計、LRU 清理） | `open`, `lookup`, `get`, `put`, `touch`, `gc`, `clear`, `usage` |
| `lib/listen-catalog.js` | 聽經目錄（§25）：經目的驗證與存檔（`config.settings.listenCatalog`）、品卷偵測、錨點對位、`/api/listen/catalog` 與 `/api/admin/listen/*` | `init`, `isListenRoute`, `handle`, `publicCatalog`, `adminCatalog`, `detect`, `catalogFiles` |
| `lib/tts-lexicon.js` | 朗讀讀音字典：自訂字典 `tts-lexicon.txt` 的讀取、熱重載與儲存；疊上內建佛經讀音表 `tts-lexicon-buddhist.txt`（詞）與罕見字讀音表 `tts-lexicon-rare.txt`（逐字 `charMap`，§26），兩表同一個開關 `settings.tts.builtinLexicon` | `entries`, `charMap`, `version`, `describe`, `save` |
| `lib/tts-segment-worker.js` | ≥ 256 KB（`WORKER_MIN_BYTES`，v5.2.9 前是 1 MB）的檔案在 Worker 裡斷句（做完即結束）；`lib/tts.js` 同時最多開 `SEGMENT_MAX_WORKERS` 2 個，排隊 `SEGMENT_MAX_WAITING` 32，滿了回 503 `TTS_BUSY`（#347） | （Worker 進入點） |
| `lib/kepan.js` | 從講記標題抽取科判樹（v4.20.0）：依「甲乙…→子丑…→天地玄黃…」字序判層級（**不看 `#` 數**）、一行多層拆段、跨卷重述同一科不重建、字序重複用字與「巳／己」誤植以「編號能否接續」判定；frontmatter `round`／`kepan` 分講輪與合輯、各輪另講對照、章節式標題（v4.25.0）；v4.30.0 起動態科判也掃不帶 `#` 的純文字干支行（`parseHeadingSegments(line, { plain: true })`）；沒有總目錄與 round 的全集資料夾（演培法師、印順法師、太虛大師全書…）依 CBETA 檔頭 No. 或「甲一重新開始」切成各部作品、各自成樹（`splitWorks`），黏在同一行沒空白的多層科判（「甲一　序分乙一　通序」）也拆開（`splitGlued`）；依資料夾（檔案數＋最新 mtime）快取 | `LEVELS`, `MIN_NODES`, `MIN_NODES_FORCED`, `MIN_NODES_SINGLE`, `parseChapterHeading`, `usesChapters`, `buildChapterTree`, `pickScopeDepth`, `kepanFlag`, `groupFiles`, `splitWorks`, `cbetaWorkId`, `linkRounds`, `topicOfTitle`, `bookOfTitle`, `roundTopic`, `describeRounds`, `buildFolder`, `cnNum`, `parseHeadingSegments`, `orderFiles`, `buildKepanTree`, `toClientPayload`, `getKepanForFile`, `clearKepanCache` |
| `lib/kepan-passages.js` | 科判標題底下哪一段是經文（心智圖的框與解釋欄用，2026-12-29）：`>` 前面只有括號附註時 `>` 是經文、附註另放；`>` 前面有一段說明時，只有這篇多數的科標題下直接就是 `>` 才算；緊接著的幾段 `>`（中間沒有講解）是同一段經文；「《披尋記》N頁」這類註書引文不算、也不接上 | `create({ isHead, isKpHead })` → `opening`, `runEnd`, `quoteStyle` |


### 8.2 server.js 段落分區表（Section Map）

`server.js` 約 **6,893 行**（v5.4.0）。下表行號為 **v4.27.15 實測值**，改動後會位移——**請以區段標題或函式名搜尋**。

| 段落 | 起始行 | 行數 | 職責 |
| :--- | ---: | ---: | :--- |
| `§2-§5` | 171 | 237 | Worker Pool、Config、Static Cache、SSR 的**組裝層**（實作已移至 `lib/`） |
| `§6` | 408 | 24 | `handleTree`（`/api/tree`）與 `fs.watch` 快取失效 |
| `§7` | 432 | 241 | SEO：`robots.txt`、`manifest.json`、`sitemap.xml` |
| `§8` | 673 | 266 | `handleCrawlerSsr()` 爬蟲預渲染 |
| `§9` | 939 | 322 | `handleFile`（`/api/file`）、`handleMedia`（`/api/media`） |
| `§10` | 1,261 | 325 | 大檔分塊 API：`handleSectionIndex`、`handleRenderChunk` |
| `§14` | 1,586 | 48 | 搜尋處理器（掛載點，實作見 §12） |
| `§12` | 1,634 | 18 | **僅狀態與常數**：`searchIndex` 物件、快取路徑 |
| `§11` | 1,652 | 473 | 章節索引引擎：`getSectionIndex`、二進位磁碟快取、去抖寫入 |
| `§12 (續)` | 2,125 | 673 | 全文 Bigram 索引本體：`buildSearchIndexAsync`、載入／儲存 |
| `§13` | 2,798 | 1,172 | 辭典索引與 API：`buildDictIndexAsync`、`handleDictHeadwords`、`handleDictSearch` |
| `§15-§17` | 3,970 | 221 | Static Cache、Auth、Rate Limiting、Analytics 的**組裝層**（實作已移至 `lib/`） |
| `§18` | 4,191 | 760 | 每日單詞與推薦、每日經文、科判與早安圖 API：Mulberry32 決定性 PRNG、`handleSuggestList`、`handleDailyVerseApi`、`handleKepan`、`handleShareCardImage` |
| `§19` | 4,951 | 82 | 硬體工具函式：`getDockerMemoryLimit`、`getDirSizeAsync`、`getCpuUsagePct`、`isDockerContainer` |
| `§19 (續)` | 5,033 | 207 | `getSystemHardwareStats` 聚合器、`handleHardwareStats` |
| `§19.5` | 5,240 | 396 | 後台維護：重建索引／辭典、改密碼、路徑診斷、重建 sitemap、清快取 |
| `§20` | 5,636 | 905 | HTTP Server 建立與主路由分派（46 條 `pathname` 比對） |

> **2026-12 拆檔**：§11 章節索引搬到 `lib/section-index.js`、§13 辭典索引搬到 `lib/dict-index.js`、§18 的每日經文／早安圖／經句分享 API 搬到 `lib/share-card-api.js`、資料夾總覽 API 搬到 `lib/folder-api.js`；`server.js` 剩約 5,100 行，原位置只留 `create(...)` 與同名轉接函式。上表行號是拆檔前的值。
>
> **編號非遞增**：實際排列為 §6 → §7 → §8 → §9 → §10 → §14 → §12 → §11 → §13 → §15 → §18 → §19 → §19.5 → §20。
> 原因為 §11／§12／§13 是後來插入的大型引擎（章節索引、全文索引、辭典索引），為避免搬動既有程式碼而就地插入。`§12` 的標記位置只放狀態常數，函式本體在 `§12 (續)`。

### 8.3 server.js API 路由索引表

`server.js` 負責核心請求攔截、路由分派以及搜尋/章節索引之調度：

| 路徑 | Method | Handler / 關聯模組 | 需要 Auth | 說明 |
|------|--------|-------------------|-----------|------|
| `/` | GET | `getIndexHtml()` (`lib/static-cache.js`) | ❌ | SPA 首頁（SSR 動態注入 siteName、主題、設定） |
| `/manifest.json` | GET | `handleManifestJson()` | ❌ | PWA Web App Manifest（動態站名） |
| `/api/version` | GET / HEAD | `handleVersion()` | ❌ | 目前前端資源指紋 `{ version, assetVersion }`，`no-store`；前端比對後提示重新載入 |
| `/robots.txt` | GET | `handleRobotsTxt()` | ❌ | SEO 搜尋引擎檢索指令 |
| `/sitemap.xml` | GET | `handleSitemapXml()` | ❌ | SEO 站點地圖（20s 沉降防抖 + Stale 快取） |
| `/api/tree` | GET | `handleTree()` | ❌ | 取得經論 Markdown 目錄樹（支援快取與熱失效；`sendJSONCached` ETag／304，重掃 single-flight） |
| `/api/file` | GET | `handleFile()` | ❌ | 取得經論 .md 原文內容 |
| `/api/media` | GET | `handleMedia()` | ❌ | 靜態媒體服務（圖片、PDF、音訊，支援 Range） |
| `/api/render` | GET | `handleRender()` | ❌ | 經文渲染 API（小型檔案完整渲染並提取 Meta） |
| `/api/section-index` | GET | `handleSectionIndex()` | ❌ | 大型經論與辭典章節分塊 Metadata (.bin 磁碟快取) |
| `/api/kepan` | GET | `handleKepan()` | ❌ | 講記所在資料夾的科判樹（精簡格式、gzip、ETag）；非科判資料夾回 `{ kepan: null }` |
| `/api/kepan/sutra` | GET | `handleKepanSutra()` | ❌ | 心智圖末端科的經文：`path`＋`lines`（科判標題行號，逗號分隔，最多 300），回 `{ texts: { 行號: 經文 } }`；抽取規則 `lib/kepan.js sutraAt()` |
| `/api/render-chunk` | GET | `handleRenderChunk()` | ❌ | 大型經論特定分塊動態渲染（Worker 調度） |
| `/api/search` | GET | `handleSearch()` | ❌ | Bigram 全文倒排檢索（支援 variants 字組比對、mode=strict\|loose 寬鬆模式與鄰近過濾） |
| `/api/search-file` | GET | `handleSearchFile()` | ❌ | 單一經論檔案內文檢索（虛擬化模式的頁內搜尋）；不比對行末的段落記號，查詢是段號（055、55、04-055、04-05）時，另回傳符合的各段（`no`，都排在內文之前） |
| `/api/dict-headwords` | GET | `handleDictHeadwords()` | ❌ | 辭典詞條倒排索引資料（支援 `If-None-Match` 304） |
| `/api/dict-search` | GET | `handleDictSearch()` | ❌ | 佛學辭典多模式搜尋（前綴 / 全文）；全文模式自 v3.7.6 起採**游標分頁**（`after` / `done` 進、`nextAfter` / `hasMore` / `exhausted` 出，每頁每檔 1500 筆） |
| `/api/term-card` | GET | `lib/term-card.js` `handle()` | ❌ | 名相小卡：完全同名的辭典詞條釋義開頭（最多 2 部、每部約 110 字）＋佛門讀音／罕見字讀音（2026-12-20） |
| `/api/dict-hits` | GET | `lib/dict-hits.js` `handle()` | ❌ | 全文搜尋結果頁的辭典詞條：名稱含有查詢字串的詞條，每部辭典最多 5 條，附總數（2026-12-23） |
| `/api/dict-event` | POST | `handleDictEvent()` | ❌ | 辭典查閱行為日誌 Beacon |
| `/api/tree-filter-event` | POST | `handleTreeFilterEvent()` | ❌ | 檔案瀏覽器篩選日誌與搜尋統計 Beacon（前端於注音/拼音組字結束且輸入靜止 1.2s 後發送） |
| `/api/dict-files` | GET | `handleDictFiles()` | ❌ | 辭典來源檔案清單 |
| `/api/sutra-names`、`/api/related-texts` | GET | `lib/sutra-names-server.js` | ❌ | 常用經名對照表、一篇的相關經論 |
| `/api/suggest-list` | GET | `handleSuggestList()` | ❌ | 首頁推薦經論、熱門榜、每日單詞（附釋義摘要）、每日經文與公告 |
| `/api/admin/setup` | POST | 伺服器首次管理員初始化 | ❌ | 首次部署管理員帳號與 siteUrl 設定 |
| `/api/admin/login` | POST | PBKDF2 驗證 (`lib/auth.js`) | ❌ | 管理員登入（防暴力破解鎖定 15m） |
| `/api/admin/logout` | POST | Session 註銷 (`lib/auth.js`) | ✅ | 登出並使 Token 失效 |
| `/api/admin/status` | GET | 狀態偵測 | ❌ | 檢查系統是否已初始化及管理員認證狀態；匿名時設定只回白名單 `PUBLIC_SETTINGS`（`lib/public-settings.js`，首頁的 `__APP_CONFIG__` 也用同一份）內的欄位（v5.2.9，#347，以後新增的設定預設不公開）；已認證時另含 `sectionIndexCache`（章節索引三層快取的 `lruHit`/`mirrorHit`/`build`/`evictions`/`hitRatePct` 統計） |
| `/api/admin/settings` | GET | 讀取設定 (`lib/config.js`) | ✅ | 取得當前伺服器 config.settings |
| `/api/admin/daily-verses` | GET | `handleAdminDailyVerses()` | ✅ | 每日經文兩個來源（文字框、經句資料夾）的筆數、資料夾路徑、目前這句與下次換句時間 |
| `/api/daily-verse` | GET | `handleDailyVerseApi()` | ❌ | `?id=` 依經句代號取一句（分享連結用） |
| `/api/daily-verse/random` | GET | `handleDailyVerseApi()` | ❌ | `?not=` 隨機換另一句（首頁「換一句」） |
| `/api/share-card.jpg` | GET | `handleShareCardImage()` | ❌ | 早安圖：`id`、`layout` A/B/C、`size` portrait/preview/og（preview = 分享面板小預覽 864×1080，v4.23.0；回應帶 `Server-Timing`；v4.24.0 起成品存磁碟、畫圖在工作執行緒）、`d` 日期、`g` 問候；伺服器不能畫圖時回 503 |
| `/api/share-card/meta` | GET | `handleShareCardMeta()` | ❌ | 瀏覽器備援繪圖需要的經句、背景圖網址、站名 |
| `/api/pic-card` | GET | `handlePicCard()` | ❌ | `?p=` 圖庫裡的背景圖（擋 `..`、隱藏檔、symlink 跑出圖庫） |
| `/api/share-card/event` | POST | `handleShareCardEvent()` | ❌ | 早安圖動作回報 `{ev, verse, layout, d, stage}`（v4.15.0，見下方「早安圖記錄與統計」） |
| `/api/admin/share-card` | GET | `handleAdminShareCard()` | ✅ | 圖庫張數與位置、畫圖套件與字型狀態；`?pics=1` 另附 `gallery`（每張圖的大小、寬高、修改時間、可用與否 `problem`，以及被略過的檔案 `skipped`），`&rescan=1` 先立刻重掃圖庫（平常最多每分鐘一次） |
| `/V<7碼><版型>`、`/Q<7碼><版型>` | GET | `handleShareQrRedirect()` | ❌ | 早安圖 QR 碼的短網址（大小寫通用）：記 `qrScan`，302 轉到原文那一行；找不到回首頁（v4.18.0） |
| `/F<14碼>[L<行>]` | GET／HEAD | `handleShortFileRedirect()` | ❌ | 經文某一行的短分享連結（選字分享、頁首「連結」鈕、點行號複製都用它）：反查路徑後 302 轉到 `/?file=…&line=…`；找不到（改名、刪除）回首頁。辭典與帶 `q` 參數的頁面仍用純 ASCII 的長連結 `?file=` |
| `/D<14碼>` | GET／HEAD | `handleShortDirRedirect()` | ❌ | 資料夾短分享連結：反查資料夾後 302 轉到 `/?dir=…`（首頁 HTML，og 換成資料夾名、前幾部經名、`/api/folder-card.jpg`）；找不到回首頁 |
| `/api/file-brief?path=` | GET | `handleFileBrief()` | ❌ | 資料夾總覽右側預覽：譯者、卷數、前 12 個標題（含行號）、開頭一段、字數；超過 8 MB 只讀前 2 MB |
| `/api/html-page?path=` | GET | `lib/html-page.js` `handlePage()` | ❌ | 互動網頁本身，帶 CSP `sandbox`；只收經文庫裡的 `.page.html`，最大 8 MB；直接在分頁打開時 302 到 `/?file=` |
| `/api/html-page/info?path=` | GET | `lib/html-page.js` `handleInfo()` | ❌ | 互動網頁的標題與簡介；閱讀器打開時先問，也在這裡記一次閱讀（`peek=1` 不記） |
| `/api/folder-card.jpg` | GET | `lib/folder-card.js` | ❌ | 分享資料夾的圖：`dir`、`size=og`（1200×630 連結預覽）或 `portrait`（1080×1350 目錄卡片含 QR）（§6.1） |
| `/api/share-card/quote` | POST | `handleCreateShareQuote()` | 登入 | 選字製作早安圖：`{path, line, text}` → 伺服器核對原文、建立選句 `{quote}`（v4.17.0） |
| `/api/share-card/quote` | GET | `handleGetShareQuote()` | ❌ | `?id=` 選句內容（已隱藏回 404） |
| `/api/admin/share-quotes` | GET | `handleAdminShareQuotes()` | ✅ | 選句清單（最新 50 筆，`q`、`offset`） |
| `/api/admin/share-quotes/hide` | POST | `handleAdminHideShareQuote()` | ✅ | `{id, hidden}` 隱藏／恢復選句 |
| `/api/admin/settings` | POST | 儲存設定 (`lib/config.js`) | ✅ | 更新系統設定、目錄路徑與 SEO 參數 |
| `/api/admin/logs` | GET | 系統日誌 (`lib/logger.js`) | ✅ | 讀取 600 筆環狀記憶體日誌 |
| `/api/admin/analytics` | GET | 報表查詢 (`lib/analytics.js`) | ✅ | 依時區聚合讀取訪問量、PV/UV、熱門排行。期間定義見 `lib/time-buckets.js`：`1d`＝最近 24 個當地整點小時（24 格），`7d/30d/90d`＝後台時區最近 N 個日曆日（含今天，N 格）；摘要與趨勢圖同一段期間。朗讀統計（`/api/admin/tts/analytics`）與活躍使用者每日圖用同一套切法 |
| `/api/admin/analytics/export`| GET | 報表匯出 (`lib/analytics.js`)| ✅ | 匯出結構化 CSV 或 JSON 格式分析資料（**僅接受 `X-Admin-Token` 標頭，不接受 `?token=`**） |
| `/api/admin/hardware` | GET | `handleHardwareStats()` | ✅ | 取得伺服器硬體負載（CPU、RAM、Uptime） |
| `/api/admin/rebuild-index` | POST | `handleRebuildIndex()` | ✅ | 手動觸發非同步重建 Bigram 搜尋索引 |
| `/api/admin/rebuild-dict-index`| POST| `handleRebuildDictIndex()` | ✅ | 手動觸發非同步重建辭典倒排索引 |
| `/api/admin/rebuild-sitemap`| POST | `handleAdminRebuildSitemap()`| ✅ | 強制手動立即重新生成 Sitemap |
| `/api/admin/clear-cache` | POST | `handleAdminClearCache()` | ✅ | 清除記憶體靜態快取與搜尋暫存 |
| `/api/admin/password` | POST | `handleAdminPassword()` | ✅ | 更新管理員登入密碼 |
| `/api/admin/diagnose-path`| POST | `handleAdminDiagnosePath()` | ✅ | 檢測經論與辭典磁碟路徑可讀性 |
| `/api/admin/seo-stats` | GET | SEO 統計資訊 | ✅ | 取得目前 Sitemap、Robots 與經論統計數 |
| `/*` (靜態資源) | GET | `serveStatic()` (`lib/static-cache.js`) | ❌ | 靜態檔案（HTML, CSS, JS, 字型, 圖片） |

> [!NOTE]
> - 所有 `/api/*` 路由均受 Global Rate Limiter 保護（30 req/s per IP，滑動視窗）。
> - 管理員 API 需通過 `verifySameOrigin` CSRF 同源驗證，並攜帶有效 session token（一律以 `X-Admin-Token` 標頭傳遞）。
> - `/api/admin/analytics/export` 不再接受 `?token=` 查詢字串認證，僅認可 `X-Admin-Token` 標頭。

**`lib/accounts.js` 的路由**（`isAccountRoute()` 為真時由 `accounts.handle()` 處理，不在上表）：

| 路徑 | 說明 |
| :--- | :--- |
| `/api/auth/*`（`config`、`register`、`login`、`logout`、`verify`、`confirm-email`、`resend-verification`、`reset-request`、`reset`、`password`、`reauth`、`accept-terms`）與第三方登入回調 | 讀者註冊、登入、驗證信、重設密碼 |
| `/api/me`、`/api/me/email`、`/api/me/sessions`、`/api/me/export`、`/api/me/reauth`、`/api/me/sync` | 我的帳號；`sync` 同步書籤、歷程、劃重點（`lib/library-store.js`） |
| `/privacy`、`/terms` | 條款頁 |
| `/api/health` | 健康檢查（Docker `HEALTHCHECK` 用，帳號資料庫不可用回 503） |
| `/api/admin/accounts-overview`、`/api/admin/users…`、`/api/admin/registration`、`/api/admin/invites…` | 後台使用者、註冊方式、邀請碼；`/api/admin/users/activity`（活躍統計）與 `/api/admin/users/activity/list?window=day\|week\|month`（日／週／月活躍帳號名單，分頁 `limit`／`offset`）見 §19.5 |
| `/api/internal/*` | 內部測試文章（內測人員與管理員；其他人一律 404），見 §33 |
| `/api/admin/auth-providers…`、`/api/admin/mail…`、`/api/admin/turnstile…` | 第三方登入、寄信、Turnstile 設定與檢查 |
| `/api/admin/bot-stats`、`/api/admin/auth-events`、`/api/admin/lockouts…` | 安全與攔截 |
| `/api/admin/db-backups…` | 帳號資料庫備份下載與還原 |
| `/api/admin/reports…` | 報表信設定、預覽、寄送（`lib/reports.js`） |
| `/api/tts/status`、`/api/tts/doc`、`/api/tts/resolve`、`/api/tts/speak`、`/api/tts/audio/<sha>` | 朗讀（`lib/tts.js`，逐條說明見 §24.7）；不需登入，生成新音檔受 `settings.tts.guestGenerate` 與每小時限額管制 |
| `/api/admin/tts/settings`、`/health`、`/sample`、`/preview`、`/lexicon`、`/cache`、`/cache/clear` | 朗讀的後台設定、連線檢查、試聽、讀音字典、快取用量與清除（需管理員） |
| `/api/admin/tts/refresh`（GET；POST `action: scan / apply`） | 讀音訂正後補生成：儲存字典或開關內建表後自動比對「曾預先生成過的範圍」（依音色＋釘選分組），列出改到的詞、讀法變了與缺音檔的句數；`apply` 依原音色與釘選各排一個補生成工作，並把不再屬於任何範圍的釘選舊音檔解除釘選、交回 LRU（需管理員） |

後台各頁對應哪些 API 見 §21.2。

---

## 9. app.js 前端架構與 State 物件說明

前端單頁應用採用無編譯純 JavaScript（ES6+）IIFE 封裝，依職責劃分為 24 個邏輯段落（§0-§23）。

### 9.1 段落索引與通用 Helper

#### 1. 邏輯段落分區表（Section Map）

`app.js` 為單一 IIFE（v4.27.15 時約 **18,349 行、605 個函式**；v5.4.0 為 25,393 行），所有函式共用同一閉包。下表行號為 **v4.27.15 的實測值**，改動後會位移——**請以區塊標題搜尋，勿依賴行號**。

| 段落 | 起始行 | 行數 | 核心模組 | 職責與功能概述 |
| :--- | ---: | ---: | :--- | :--- |
| `§0` | 62 | 566 | Globals & State | 全域集中 `STORAGE_KEYS`、`storage` 安全封裝、LRU 快取、`state` 物件 |
| `§1` | 628 | 216 | Init & Boot Hooks | `loadSettings()`、`initUI()`、URL 參數解析（`parseUrlParams()`） |
| `§16.4` | — | 約 110 | New Version Banner | `/api/version` 比對資源指紋，長時間開著的分頁顯示「重新載入」橫幅（見 §3「前端快取與新版本推送」） |
| `§16.5` | 844 | 1,008 | PWA Install Prompt | 首頁安裝卡片、iOS 三步驟教學 Modal、設定常駐入口（見 §17） |
| `§2` | 1,852 | 125 | Site Name & Footer | 站台名稱即時更新、頁尾版本與公告控制 |
| `§3` | 1,977 | 120 | Suggest List | 首頁推薦經論、熱門榜與每日單詞（PRNG 輪換） |
| `§4` | 2,097 | 1,417 | Home | 首頁：問候與節氣、每日經文、繼續閱讀、公告、每日一詞與今日推薦 |
| `§5` | 3,514 | 475 | File Tree | 經論目錄樹建置、過濾、排序與非同步渲染 |
| `§6` | 3,989 | 2,145 | Markdown Viewer | 小型經論渲染、標題錨點、雙向註腳跳轉、大檔虛擬化 |
| `§7` | 6,134 | 228 | Wikilink Resolver | 內部經文雙鏈快速跳轉與索引比對 |
| `§8` | 6,362 | 442 | Table of Contents | 大綱目錄生成、ScrollSpy 滾動追蹤高亮 |
| `§9` | 6,804 | 373 | Global Search | Bigram 全文搜尋、分批渲染（300 筆/批）防介面凍結 |
| `§10` | 7,177 | 796 | Dictionary Sidebar | 佛學辭典抽屜、前綴與全文檢索、分詞查閱 |
| `§11` | 7,973 | 218 | In-Page Search | 頁內即時高亮搜尋與跳轉（Ctrl+F） |
| `§12` | 8,191 | 120 | Theme | 主題切換與即時 CSS 變數套用 |
| `§13` | 8,311 | 35 | Font Size | 字體大小即時縮放與持久化 |
| `§14` | 8,346 | 380 | Text/Layout Preferences | 對齊、行高、閱讀版寬、簡繁字形一併比對開關 |
| `§14b` | 8,726 | 355 | Library Sync | 書籤／閱讀歷程／劃重點跨裝置同步（`persistLibrary`、待送出佇列、`sendBeacon`；見 §19「書籤與歷程同步」） |
| `§15` | 9,081 | 56 | Recent Files | 最近閱讀經文紀錄（最多 20 筆） |
| `§16` | 9,137 | 97 | Toast Notifications | 全域浮動提示通知（`showToast`）；v5.3.0 起 `#toastStack` 堆疊、`layoutToastStack()` 避開底部列與鍵盤（見 §13.1） |
| `§17` | 9,234 | 66 | Bookmarks | 經本書籤收藏管理 |
| `§17b` | 9,300 | 531 | Highlights | 劃重點（朱筆底線）：CSS Custom Highlight API 著色、錨定與隨書籤同步（見 §19「劃重點」） |
| `§17c` | — | 約 900 | Read Aloud | 朗讀播放器（v4.33）：句子佇列、單一 `<audio>`、預取、跟讀高亮（`mdw-tts-current`）、Media Session、播放列與設定面板、選字「朗讀」、標題後「朗讀本節」、快捷鍵。狀態在閉包內的 `ttsRt`（不放進 `state`），偏好在 `STORAGE_KEYS.TTS_PREFS`（見 §24.11） |
| `§17e` | — | 約 540 | Folder Overview | 資料夾總覽（`/?dir=`）：經目清單＋右側預覽、子資料夾卡片、分享資料夾（見 §6.1）；位在 §17d 之前 |
| `§17d` | — | 約 340 | Listen Catalog | 聽經目錄讀者頁（`/?listen`、`#listenView`）：經卡、品卷清單、聽經進度（見 §25.4） |
| `§18` | 9,831 | 119 | Read Progress | 閱讀進度二分搜尋測量與自動恢復 |
| `§18.5` | 9,950 | 263 | Preferences Backup | 使用者偏好匯出／匯入 JSON |
| `§19` | 10,213 | 98 | Sidebar Resize | 側邊欄拖曳調整寬度 |
| `§6.5` | 10,311 | 361 | Media Lightbox | 圖片全螢幕放大、拖曳、雙擊與雙指捏合縮放 |
| `§20a` | — | 約 110 | Keyboard Avoidance | iPad／iPhone 螢幕鍵盤避讓：`setupKeyboardAvoidance()` 設 `html.kb-open`（見 §27.3） |
| `§20` | 10,672 | 1,330 | Event Listeners | `setupEventListeners()`：全站事件綁定（全檔最大單一函式） |
| `§21` | 12,002 | 5,808 | Admin & Accounts Panel | 後台管理面板與使用者帳號介面（§21.1-§21.7，見下） |
| `§22` | 17,810 | 536 | Utilities | 通用轉義、時區格式化、通用 Helper |
| `§23` | 18,346 | 5 | Boot Entry | DOMContentLoaded 初始化啟動入口 |

> **編號非遞增**：實際排列為 §0 → §1 → §16.4 → §16.5 → §2 … → §17b → §17c → §17e → §17d → §18 … → §19 → §6.5 → §20a → §20 → §21（內部 §21.1–§21.6 → §21.8 → §21.9 → §21.7）→ §22 → §23。上表 §17c 之後的行號仍是 v4.27.15 的值，已大幅位移。
> §6.5、§14b、§16.5、§17b、§21.7 都是後續功能插入時就地放置，未重排既有程式碼。搜尋時請用標題關鍵字。
> **§14b 與 §17b 是獨立大區塊**（355 行與 531 行），不是 §14／§17 的附屬小節——跨裝置同步與劃重點都是完整子系統。

#### 1.1 §21 後台面板子群索引

§21 佔 **5,808 行**（含 §21.7 使用者帳號介面），是全檔最大區塊。內部依功能可分為七群：

| 子群 | 內容 | 代表函式 |
| :--- | :--- | :--- |
| §21.1 | 面板開關與髒值追蹤 | `closeAdminModal`、`setAdminDirty`、`setupAdminDirtyTracking` |
| §21.2 | 設定維護 | `setupConfigBackupAndRestore`、`setupPathDiagnostics`、`setupHardwareClearCache` |
| §21.3 | 數據分析共用互動圖表 | `computeNiceScale`、`monotonePath`、`renderInteractiveChart`（全站流量與早安圖所有圖表共用：平滑曲線、漸層面積、整片感應區、游標線、側邊提示框；長條可堆疊；系列色用 `.ichart-tone-*`；依容器寬度重畫）、`renderAnalyticsTrendChart` |
| §21.4 | 硬體監控儀表板 | `formatBytes`、`formatUptime`、`loadHardwareStats`、`renderHardwareDashboard`、`setupHardwareIndexRebuild` |
| §21.5 | 日誌與流量報表 | `openSettingsOverlay`、`filterLogEntries`、`fetchAdminLogs`、`loadAdminAnalytics`、`renderAdminAnalytics` |
| §21.6 | 設定表單與 SEO | `setupAdminTabEvents`、`setupArticlePicker`、`setupSuggestFormEvents`、`loadSeoSettings`、`setupAdminSeoEvents` |
| §21.7 | 使用者帳號（獨立大區塊，2,512 行） | `initAccounts`、登入／註冊／我的帳號、後台「使用者」與「帳號系統」分頁（見 §19） |
| §21.8 | 朗讀（TTS）後台與讀音校正（約 510 行，位在 §21.7 之前） | `loadAdminTtsPane`、`ttsAdminApi`（依序送出、429 重試）；連線、音色、規則、讀音字典與讀者回報、快取、預先生成（見 §24.12） |
| §21.9 | 聽經目錄後台（約 360 行） | `loadAdminListenPane`；經目編輯、品卷表、預先生成（見 §25.6） |

#### 1.2 後台外框與頁面導覽（v4.4.0）

後台是全頁畫面（`#adminSettingsOverlay > .admin-shell`）：左欄 `#adminNav` 依「網站／讀者與登入／外部服務／營運／系統」分組列出頁面，右側一次只顯示一頁。手機（≤768px）先顯示分組清單（`data-view="list"`），點進去才看頁面，左上「‹ 後台」回清單。

- **頁面＝導覽項目**：每個 `.admin-nav-item` 以 `data-pane` 指向內部分頁（`ADMIN_PANES`：config、seo、users、accountsys、backup…），`data-cards` 列出這頁要顯示的卡片（`data-card`），留白表示整個分頁。`showAdminPage()` 只在換分頁時呼叫 `runAdminPaneLoader()` 載入資料；同分頁換頁只切換卡片顯示（`.admin-page-hidden`）。分頁內帶 `data-admin-pages` 的元素只在列出的頁面出現。
- **網址與記憶**：目前頁面寫在 `#admin/<頁面>`（`history.replaceState`，不增加上一頁紀錄），重新整理後 `checkAdminStatus()` 會直接開回該頁；關閉後台時清掉。閱讀用的網址解析（`parseUrlParams`）不認得 `#admin`，因此不受影響。沒有網址時打開「總覽」（手機停在分組清單）。
- **燈號**：`renderAdminCardLight()` 之後 `updateAdminNavLights()` 把每頁卡片中最嚴重的燈帶到導覽上。尚未載入過的分頁沒有燈。
- **總覽**（`adminPaneOverview`）：待辦＝所有卡片中亮紅、黃燈的項目（`collectAdminTodos()`，另加管理員沒有 Email），數字與 7 天趨勢來自 `/api/admin/analytics`，系統健康來自 `/api/admin/hardware`，各頁狀態來自導覽燈號。打開後台時 `preloadAdminLights()` 在背後載入 SEO、使用者、帳號系統、報表的資料，燈號與待辦不必逐頁點開才出現。
- **底部儲存列**（`#adminSaveBar`）：導覽項目的 `data-save` 決定這頁屬於哪一組設定（config、seo、suggest、registration、legal、reports）。使用者碰過的欄位記下原值（`adminDirtyFields`），與原值不同才算未儲存；儲存鈕觸發原本的表單 submit 或卡片按鈕（`.admin-legacy-save`，已藏起），各組存檔成功時呼叫 `markAdminSaved(key)`。不用列的欄位加 `data-no-dirty`。寄信、Turnstile、登入方式是「填金鑰→驗證」流程，按鈕留在卡片裡。
- **時區**：只有「網站與經文庫」一個時區。設成特定地區時，伺服器 `syncReportsTimezone()` 同步給報表信；設成「自動」時報表維持原本的時區。報表頁只顯示目前時區。
- **單機模式**：只屬於公開網站的頁面以 `data-web-only` 藏起，`isAdminNavAvailable()` 也會擋下。
- **⌘K／Ctrl+K 搜尋**（v4.4.1，`#adminPalette`）：每次打開時由 `buildAdminSearchIndex()` 從畫面現場建索引——導覽頁面、卡片標題、欄位名稱（`label`、`.toggle-switch-title`），單機模式藏起的不列。查詢以空白分詞、每個詞都要命中；選到後切頁、展開收合的卡片、捲過去標亮，欄位則直接放游標。公開網站另有「在使用者中搜尋」，把字串帶進使用者頁的搜尋欄。新卡片只要有標題與 `label` 就自動被搜尋到。
- **新增卡片**：在對應分頁加 `data-card`，再把 key 加進某個導覽項目的 `data-cards`；`tests/test-admin-shell.test.js` 會檢查每張卡片都屬於某個頁面。

§21.3 是唯一可獨立測試的子群：`computeNiceScale` 與 `monotonePath` 為純函式，不碰網路與 `state`，由 `tests/test-analytics-chart.test.js` 以原始碼抽取方式實際執行驗證。

#### 2. 前端通用 Helper
- `isNarrowScreen()`：整合行動裝置 User-Agent 識別與 `window.innerWidth <= 768` 判斷，全站統一響應式邊界判斷。
- `getTodayDateIso()`：取得 ISO 格式今日日期字串（`YYYY-MM-DD`），用於公告 ack 比對與日誌校驗。
- `log`：統一前端彩色控制台日誌工具（`info`, `warn`, `error`）。
- `a11yAnnounce(msg)`：寫入共用的 `#a11yLive`（polite）做一次性螢幕閱讀器播報；`setupA11yBridges()`、`setupA11yTabs()`、`setupA11yTrees()` 是 §22 裡的無障礙補強（見 §27）。

### 9.2 State 物件欄位一覽

`state` 是 `app.js` 的單一全域狀態物件（IIFE 內部，非 window 全域）：

| 欄位 | 型別 | 說明 |
|------|------|------|
| `currentFile` | `string\|null` | 當前開啟的檔案路徑（`null` = 首頁歡迎畫面） |
| `currentTheme` | `string` | 主題 ID：`obsidian-dark`（夜藍 Night）\|`obsidian-light`（霧灰 Mist）\|`solarized`（苔夜 Moss）\|`zen`\|`gruvbox`\|`paper`\|`moon`\|`bamboo` |
| `defaultFontSize` | `number` | 伺服器設定的預設字體大小（px），作為重置基準 |
| `fontSize` | `number` | 當前閱讀字體大小（px），使用者可調整 |
| `textAlign` | `string` | 文字對齊：`justify`\|`left` |
| `lineHeight` | `string` | 行高倍數字串：`'1.6'`\|`'1.8'`\|`'2.0'` |
| `maxWidth` | `string` | 閱讀區最大寬度：行動版為 CSS 百分比（預設 `95%`，存 `mdWebview-user-maxwidth`）；桌面版為每行字數段位 `cpl32`／`cpl40`（預設）／`cpl48`／`cpl58`／`full`，寬度 = 字數 × 字級 + 96px，存 `mdWebview-user-maxwidth-desktop`，舊 px 值與舊段位 `cpl50`／`cpl64` 自動轉段位 |
| `autoReadProgress` | `boolean` | 是否自動儲存/恢復閱讀進度 |
| `autoS2T` | `boolean` | 搜尋時是否簡繁字形一併比對（字組比對，§5.3；簡體顯示時不論此值一律開啟）。全站預設 `false`；若使用者從未設定過，且瀏覽器主要語言為簡體中文，首次造訪時自動設為 `true` 並寫入 localStorage（見 §7.3） |
| `displayScript` | `string` | 繁簡顯示，`'hant'`（預設）或 `'hans'`。規則同 `autoS2T`：從未設定且瀏覽器為簡體中文時，首次造訪自動設為 `'hans'` 並顯示一次提示（見 §7.4） |
| `isMobile` | `boolean` | 是否為行動裝置（UA 或視窗寬度 ≤ 768px） |
| `siteName` | `string` | 站台名稱，來自 `config.settings.siteName`，預設 `'mdWebview'` |
| `treeData` | `Array\|null` | 檔案樹 JSON（`null` = 尚未從 `/api/tree` 載入） |
| `fileSort` | `string` | 檔案排序：`name-asc`\|`name-desc`\|`modified-asc`\|`modified-desc` |
| `fileTreeFilter` | `string` | 檔案瀏覽器頂部即時篩選字串（支援空白多詞與簡繁字組比對；篩選時自動展開命中支線） |
| `tocFilter` | `string` | 本頁大綱頂部即時過濾字串（同時支援一般 DOM 大綱與大檔虛擬大綱；切換經文或回首頁時自動清空） |
| `fileSizes` | `Map` | `filePath → bytes`，用於判斷是否需要虛擬化渲染 |
| `dictFileSizePaths` | `Set` | 目前辭典清單中已知的 `dict:` 路徑集合；每次詞頭刷新時用以回收已移除辭典在 `fileSizes` 的殘留項 |
| `recentFiles` | `string[]` | 最近開啟的檔案路徑（最多 20 筆，持久化於 localStorage） |
| `bookmarks` | `Object[]` | 書籤列表 `{path, title, line, ts}`，持久化於 localStorage |
| `sidebarTab` | `string` | 側邊欄分頁：`'files'`\|`'search'`\|`'toc'` |
| `sidebarCollapsed` | `boolean` | 側邊欄是否已收合 |
| `pageSearchMatches` | `Object[]` | 頁內搜尋（Ctrl+F）的命中節點列表 |
| `pageSearchIndex` | `number` | 當前高亮命中索引（`-1` = 無） |
| `pageSearchQuery` | `string\|null` | 最後一次頁內搜尋關鍵詞 |
| `searchSort` | `string` | 搜尋結果排序：`relevance`\|`file-asc`\|`file-desc`\|`count-desc` |
| `searchMode` | `'loose'|'strict'` | 當前全文搜尋模式（優先讀取 localStorage 偏好，fallback 至 `appConfig.defaultSearchMode`，預設 `'loose'`） |
| `lastSearchData` | `Object\|null` | 最後搜尋回傳資料（換頁排序時不重新請求） |
| `searchRenderLimit` | `number` | 已渲染的搜尋結果筆數（分批渲染計數） |
| `scrollSpyObserver` | `IntersectionObserver\|null` | TOC 高亮用的 IntersectionObserver |
| `scrollSpyHandler` | `Function\|null` | scroll 事件 handler 參考（用於移除） |
| `scrollSpyResizeHandler` | `Function\|null` | resize 事件 handler 參考 |
| `scrollSpyRaf` | `number\|null` | requestAnimationFrame ID |
| `refreshScrollSpy` | `Function\|null` | 重新初始化 ScrollSpy 的函數參考 |
| `virtual` | `Object\|null` | 大型檔案虛擬化狀態（`null` = 非虛擬化模式）。結構：`{filePath, abortController, entries, groups, totalLines, totalEntries, chunkRanges, chunks, inflight, errorChunks, chunkHeights, avgPxPerLine, spacerTop, spacerBottom, _tocItems, _tocWindow, ...}` |
| `_openToken` | `number` | 開檔世代計數器；`goHome()` 與每次 `openFile()` 皆自增，用以判定非同步回應是否已過期 |
| `_openFileAbort` | `AbortController\|null` | 當前開檔請求的取消控制器；切換檔案或返回首頁時呼叫 `abort()` 並清空 |
| `sectionIndexCache` | `Map` | `filePath → {etag, si}` 的 section index 快取 |
| `dictionaryEnabled` | `boolean` | 後台是否啟用辭典功能 |
| `dictHeadwords` | `Object\|null` | 辭典詞條索引（由 `/api/dict/headwords` 載入） |
| `dictIndex` | `Object\|null` | 當前辭典條目詳情 |
| `dictSelected` | `string\|null` | 當前查詢的辭典詞條 |
| `dictFileOrder` | `string[]\|null` | 辭典檔案顯示順序 |
| `dictSidebarOpen` | `boolean` | 辭典側邊欄是否開啟 |
| `dictMode` | `string` | 查詢模式：`'prefix'`（前綴）\|`'fulltext'`（全文） |
| `dictAbortController` | `AbortController\|null` | 取消進行中辭典請求 |
| `dictFulltextCache` | `Object\|null` | 辭典全文搜尋的**分頁快取**。結構：`{query, files, pageIndex, pages:[{after, results, total, capped, hasMore, nextAfter, scrollTop, done, exhausted}]}`。`after` 為產生該頁的游標、`nextAfter` 為下一頁游標、`done` 為該頁帶入的已窮盡清單。已抓取的分頁直接重繪不重發請求；於 5 處與 `dictFulltextScrollTop` 一起重置：空查詢（`runDictSearch` ~L4898）、查詢詞變更（~L4914）、模式切換（~L7087）、單檔核取方塊變更（~L7109）、全選切換（~L7121）（`null` = 尚無分頁走訪） |
| `dictFulltextScrollTop` | `number` | 辭典全文搜尋結果的滾動位置；切頁前保存當前頁、還原時寫回對應 `pages[i].scrollTop`，並隨頁面快取於上述 5 處一併歸零 |
| `dictSidebarWidth` | `number\|null` | 辭典側邊欄寬度（px），使用者可拖拉調整 |
| `dictHeadwordsETag` | `string\|null` | 辭典 headwords 的 ETag（用於 304 Not Modified） |
| `dictPollTimer` | `number\|null` | 辭典輪詢 timer ID（檢查辭典更新） |
| `isAdmin` | `boolean` | 目前登入者是否為管理員（session 在 HttpOnly cookie，前端**不保存 token**） |
| `account` | `Object` | 帳號狀態：`{config, user}`——`config` 來自 `/api/auth/config`、`user` 來自 `/api/me` |
| `authMode` | `string` | 認證模式：`'admin'`（線上網站）或 `'single-user'`（單機版免登入） |
| `isSingleUser` | `boolean` | 是否為單機模式；由注入的 `appConfig` 先給初值，再由 `/api/admin/status` 確認 |
| `deployTarget` | `string` | 部署型態：`web`／`mac-app`／`win-app`／`linux-app`／`ios-app`／`android-app`（見 §11） |
| `highlights` | `Object[]` | 劃重點清單（隨書籤同步，§17b） |
| `_adminDirty` | `boolean` | 後台設定是否有未儲存的變更（離開頁面前提示，§21.1） |
| `_homeData` | `Object\|null` | 最後一次 `/api/suggest-list` 的首頁資料（推薦、經文） |
| `_cachedSuggestItems` | `Object[]\|null` | 最後一次 `/api/suggest-list` 的推薦項目快取 |

> `adminToken` **已移除**：session 改存 HttpOnly cookie 後，前端不再持有 token（`app.js` 只在登出時 `remove()` 舊鍵，見 §7.1）。

### 9.3 URL 路由參數與全庫搜尋深層連結（v3.9.1）

`parseUrlParams(search, hash)`（~L650）是**純函式**，把網址列參數轉為路由資訊，`getFileFromURL()` 僅是它的 `window` 包裝。抽成純函式是為了可測試：`tests/test-search-deeplink.test.js` 以 `vm` 直接求值驗證，不需真實瀏覽器。

| 參數 | 語意 |
| :--- | :--- |
| `?file=PATH&line=N` | 開啟經文並跳至指定行 |
| `?file=PATH&q=KW` | 開啟經文並在文內標示 `KW`（傳入 `openFile()` 的 `highlightQuery`） |
| `?file=PATH&with=PATH2&with2=PATH3&split=lr\|tb` | 對讀：同時打開兩篇或三篇，左右（`lr`）或上下（`tb`）；可帶 `withline=N`、`with2line=N`；手機不開第三篇（§28） |
| `?search=KW` | 開啟側邊欄搜尋分頁、帶入 `KW` 並執行全庫搜尋 |
| `?home=1` / `?frontpage=1` / `?page=home` | 回首頁 |
| `#file=…` / `#home` | 舊版雜湊格式（保留回溯相容） |

**優先序**：`search` 一律最優先，其次 `home`，再其次 `file`。將 `search` 置頂是安全的——它於 v3.9.1 才新增，既有書籤不可能帶有它。

**`activateSearchPanel(query)`**（~L4422）是「展開側欄 → 切至搜尋分頁 → 填入 → 執行 → 同步網址」的唯一實作。三個入口共用：`?search=`、右鍵選單的「全文庫搜尋」、`popstate`（上一頁／下一頁）。歷史上只有右鍵那條路徑手寫整段流程，重複實作必然走鐘，故集中於此。

**`?q=` 曾被靜默丟棄（v3.9.1 修正）**：`getFileFromURL()` 一直有解析 `q`／`query`，但開機流程只傳 `urlInfo.file` 與 `urlInfo.line` 給 `openFile()`，`highlightQuery` 參數雖存在卻永遠沒有來源。現在已接上。

### 9.4 WebSite + SearchAction 結構化資料（v3.9.1）

`seoEnableSearchBox` 曾是**空轉開關**：值會寫入 `config.json` 且開關畫在設定頁，但全庫沒有任何程式碼讀取它，因此設定頁「提供搜尋結果站內檢索框」的說明從未成立。現在由 `lib/static-cache.js` 的 `getIndexHtml()`（~L190）依 toggle 產出帶 CSP nonce 的 JSON-LD：

```json
{"@context":"https://schema.org","@type":"WebSite","url":"<base>/",
 "potentialAction":{"@type":"SearchAction",
   "target":{"@type":"EntryPoint","urlTemplate":"<base>/?search={search_term_string}"},
   "query-input":"required name=search_term_string"}}
```

三個邊界條件：

1. **僅首頁**。`WebSite` 描述整個站台，散落子頁面只會製造重複節點。經文 SSR 的路徑同為 `/`（`/?file=…&ssr=1`），故額外以 `file` 參數排除。
2. **僅非單機模式**。單機模式下 `robots.txt` 已全面 `Disallow`，不應再主動邀請檢索。
3. **無絕對網址時只留 `WebSite` 節點**，不送出相對路徑的 `urlTemplate`。

> ⚠️ **預期管理**：Google 已於 **2024-11-21** 全面下線 Sitelinks Search Box，故此標記**不會**在 Google 搜尋結果產生站內檢索框。保留是為了語意完整（對 schema.org 消費者、AI 檢索器與第三方工具有價值），且 Google 明確表示殘留不受支援的標記不會造成錯誤。

---

## 10. config.json 設定欄位一覽
儲存路徑（優先順序高 → 低）：
1. `CONFIG_PATH` 環境變數（預設 `APP_ROOT/config.json`，Docker 中為 `/data/config.json`）
2. `APP_ROOT/config.json`（本地開發）
3. 環境變數（`PORT`、`MD_ROOT`、`SITE_NAME`…）

| 欄位 | 型別 | 預設值 | 環境變數 | 說明 |
|------|------|--------|----------|------|
| `settings.mdRoot` | `string` | `./md` | `MD_ROOT` | Markdown 文件庫根目錄 |
| `settings.defaultFontSize` | `number` | `16` | `DEFAULT_FONT_SIZE` | 預設閱讀字體大小（px） |
| `settings.defaultTheme` | `string` | `'obsidian-dark'` | `DEFAULT_THEME` | 預設主題 ID |
| `settings.siteName` | `string` | `'mdWebview'` | `SITE_NAME` | 站台名稱（影響 title、OG、manifest、UI） |
| `settings.siteUrl` | `string` | `''` | `SITE_URL` | 站台 URL（用於 canonical、OG 絕對路徑） |
| `settings.enableVersion` | `boolean` | `false` | `ENABLE_VERSION` | 是否在首頁底部顯示版本號 |
| `settings.version` | `string` | `''` | `VERSION` | 自訂版本標籤（如 `'2026-5'`） |
| `settings.enableDownload` | `boolean` | `false` | `ENABLE_DOWNLOAD` | 是否在首頁底部顯示下載連結 |
| `settings.downloadUrl` | `string` | `''` | `DOWNLOAD_URL` | 下載連結 URL |
| `settings.dictionaryEnabled` | `boolean` | `false` | `DICTIONARY_ENABLED` | 是否啟用辭典側邊欄 |
| `settings.dictionaryPath` | `string` | `./dicts` | `DICTIONARY_PATH` | 辭典目錄路徑 |
| `settings.enableAnnouncement` | `boolean` | `false` | `ENABLE_ANNOUNCEMENT` | 是否在首頁顯示公告 |
| `settings.announcementMessage` | `string` | `''` | — | 改版前填的公告文字；不再顯示，只用來沿用舊公告的順序 |
| `settings.announcementUpdatedAt` | `number` | `0` | — | 公告開關最後更新時間戳（ms；實際送出的是它與最新發布時間取大者，改了之後已收起的讀者會再看到） |
| `settings.timezone` | `string` | `'auto'` | — | Analytics 時區（`'auto'` 或 IANA 時區，如 `'Asia/Taipei'`） |
| `settings.maxProximityDistance` | `number` | `150` | — | 全文搜尋鄰近詞距上限（字元數） |
| `settings.defaultSearchMode` | `string` | `'loose'` | `DEFAULT_SEARCH_MODE` | 全站預設全文搜尋模式（`'loose'` 或 `'strict'`），管理員可於後台調整 |
| `settings.suggestList.enabled` | `boolean` | `false` | — | 是否啟用首頁推薦清單 |
| `settings.suggestList.adminList` | `string[]` | `[]` | — | 管理員指定推薦的檔案路徑 |
| `settings.suggestList.adminPickCount` | `number` | `3` | — | 從 adminList 隨機顯示的數量 |
| `settings.suggestList.hotPickCount` | `number` | `5` | — | 從熱門清單顯示的數量 |
| `settings.suggestList.blackList` | `string[]` | `[]` | — | 排除不顯示的路徑 glob（支援 `*`） |
| `settings.suggestList.dailyWordCount` | `number` | `3` | — | 每日法語詞條顯示數量 |
| `settings.suggestList.dailyWordDicts` | `string[]` | `[]` | — | 每日法語來源辭典清單 |
| `settings.suggestList.dailyWordRotateHour` | `number` | `12` | — | 每日法語輪換時間（小時，0-23） |
| `settings.suggestList.dailyVerses` | `{text,source,path}[]` | （未設定＝預設七句） | — | 首頁每日經文清單；空陣列＝這個來源沒有經句（另有 sutra-quote/ 資料夾來源） |
| `settings.tts` | 物件 | `{ enabled: false, … }` | `TTS_BASE_URL`、`TTS_MODEL`、`TTS_CACHE_MB` | 朗讀設定（伺服器網址、模型、音色白名單、句長上限、限額、快取上限…），欄位見 §24.6；由 `/api/admin/tts/settings` 讀寫，不經 `/api/admin/settings` |
| `settings.listenCatalog` | 物件 | （未設定＝預設 15 部經、6 類） | — | 聽經目錄的分類與經目（§25.1）；匿名的 `/api/admin/status` 不回傳 |
| `settings.suggestList.dailyVerseRotateHours` | number | `6` | 1–168 | 每日經文每幾小時換一句（從網站時區午夜起算） |
| `settings.seoEnableSearchBox` | `boolean` | `false` | `SEO_ENABLE_SEARCH_BOX` | 是否於**首頁**注入 `WebSite` + `SearchAction` JSON-LD（詳見 §9.4）。單機模式一律不輸出 |
| `settings.seoHomepageSummary` | `string` | `''` | `SEO_HOMEPAGE_SUMMARY` | 首頁爬蟲導言（爬蟲 SSR 用；空 = 退回 `seoSiteDescription`） |
| `settings.seoSiteDescription` | `string` | `''` | `SEO_SITE_DESCRIPTION` | 全站 meta description／OG 描述；首頁導言留空時也退回這裡 |
| `settings.seoKeywords` | `string` | `''` | `SEO_KEYWORDS` | meta keywords |
| `settings.seoOgImage` | `string` | `'/og-preview.png'` | `SEO_OG_IMAGE` | 預設 OG 分享圖路徑（早安圖分享連結會另外覆蓋成動態卡片） |
| `settings.seoRobotsIndex` | `boolean` | `false` | `SEO_ROBOTS_INDEX` | 是否允許搜尋引擎索引全站 |
| `settings.seoBlockAiBots` | `boolean` | `true` | `SEO_BLOCK_AI_BOTS` | robots.txt 是否封鎖 AI 爬蟲（預設**封鎖**） |
| `settings.seoDisallowPaths` | `string` | `'/api/\n/vendor/'` | `SEO_DISALLOW_PATHS` | robots.txt 的 `Disallow` 清單（換行分隔） |
| `settings.googleSiteVerification` | `string` | `''` | `GOOGLE_SITE_VERIFICATION` | Google Search Console 驗證碼（輸出成 meta 標籤） |
| `settings.bingSiteVerification` | `string` | `''` | `BING_SITE_VERIFICATION` | Bing Webmaster 驗證碼 |
| `settings.baiduSiteVerification` | `string` | `''` | `BAIDU_SITE_VERIFICATION` | 百度站長平台驗證碼 |
| `settings.announcementCollapsedCount` | `number` | `3` | — | 首頁公告預設先列幾則（`0` = 全部顯示） |
| `settings.suggestListUpdatedAt` | `number` | `0` | — | 推薦清單最後更新時間戳（ms，用於快取失效） |
| `admin.username` | `string` | — | — | **舊版**管理員帳號；第一次登入時搬進 `users.db`，之後不再使用 |
| `admin.passwordHash` | `string` | — | — | 舊版 PBKDF2 密碼雜湊（同上） |
| `admin.salt` | `string` | — | — | 舊版 PBKDF2 salt（同上） |

> 帳號、session、寄信／Turnstile／第三方登入的後台設定、報表信設定都不在 `config.json`，而在 `users.db`（`app_settings` 表，金鑰以 `secrets.key` 加密）。

### 10.1 環境變數總表

上表「環境變數」欄是 `config.json` 欄位的預設值來源。以下是**不對應 `config.json`** 的環境變數（皆由程式碼實際讀取，v4.31.0）：

| 類別 | 變數 | 預設 | 作用（讀取位置） |
| :--- | :--- | :--- | :--- |
| 路徑 | `MDW_USER_DATA` | 程式目錄 | 可寫資料的根目錄；下列路徑未設定時都放在這裡（`lib/constants.js`） |
| 路徑 | `CONFIG_PATH` | `<MDW_USER_DATA>/config.json` | 設定檔 |
| 路徑 | `MD_ROOT` | — | 經文庫候選路徑（`settings.mdRoot` 無效時才用，見 §0.2） |
| 路徑 | `DICTIONARY_PATH` | 經文庫旁的 `dicts/` | `settings.dictionaryPath` 的預設值 |
| 路徑 | `LOG_DIR`、`INDEX_DIR` | `<MDW_USER_DATA>/logs`、`/index` | 日誌與統計、索引快取 |
| 路徑 | `INTERNAL_DIR` | `config.json` 旁的 `internal/`（Docker：`/data/internal`） | 內部測試文章的資料夾（§33） |
| 路徑 | `USERS_DB_PATH`、`DB_BACKUP_DIR` | `config.json` 旁的 `users.db`、`backups/` | 帳號資料庫與每日備份（`lib/db.js`） |
| 路徑 | `TTS_CACHE_DIR`、`TTS_LEXICON_PATH`、`TTS_FFMPEG` | `<MDW_USER_DATA>/tts-cache`（Docker 映像 `/data/tts-cache`）、`config.json` 旁的 `tts-lexicon.txt`、從 PATH 找 | 朗讀音檔快取、讀音字典、ffmpeg 路徑（`off`＝不轉檔，存 WAV）；見 §24 |
| 朗讀 | `TTS_BASE_URL`、`TTS_MODEL`、`TTS_CACHE_MB` | — | audio.cpp 位址、模型、快取上限；有設定時優先於後台並顯示鎖定（`lib/tts.js`） |
| 朗讀 | `TTS_EDGE_TTS` | 從 PATH 找（Docker 映像 `/opt/edge-tts`） | edge-tts 命令列工具路徑；設 `off` 停用微軟 Edge 音色（§24.10） |
| 路徑 | `SUTRA_QUOTE_DIR`、`PIC_CARD_DIR`、`SHARE_CARD_FONT_DIR` | `config.json` 旁的 `sutra-quote/`、`pic-card/`、`fonts/` | 每日經文資料夾、早安圖背景圖庫與字型 |
| 網路 | `PORT`、`HOST` | `8330`、`0.0.0.0`（單機模式 `127.0.0.1`） | 監聽埠與位址 |
| 網路 | `MDW_PORT_SCAN` | 關 | 埠被占用時往後找 10 個 |
| 網路 | `TRUST_PROXY` | 關（Docker 映像預設 `true`） | 採信轉發標頭的代理範圍（§13）；`docker-compose.yml` 註解說明如何改成 cloudflared 的確切位址（如 `172.18.0.5` 或 `127.0.0.1,172.17.0.1`），只走 Cloudflare Tunnel 時埠可改成 `127.0.0.1:8330:8330` |
| 網路 | `PUBLIC_BASE_URL` | 後台「網站網址」 | 驗證信與第三方登入回調用的對外網址 |
| 網路 | `COOKIE_SECURE` | `auto` | session cookie 是否加 Secure（`lib/session.js`） |
| 部署 | `MDW_DEPLOY_TARGET`、`MDW_ALLOW_LAN` | `web`、關 | 單機模式與區網閱讀（§13、README） |
| 帳號 | `ADMIN_SETUP_TOKEN`、`ADMIN_EMAIL` | 啟動時隨機印在 console、— | 首次建立管理員的一次性設定碼；舊版 `config.json` 管理員搬進 `users.db` 時用的 Email |
| 帳號 | `MAIL_PROVIDER`、`MAIL_API_KEY`、`MAIL_FROM` | — | 寄信（Resend）；有設定時優先於後台（`lib/integrations.js`） |
| 帳號 | `TURNSTILE_SITE_KEY`、`TURNSTILE_SECRET_KEY` | — | Cloudflare Turnstile |
| 帳號 | `GOOGLE_CLIENT_ID`／`_SECRET`、`FACEBOOK_APP_ID`／`_SECRET`、`APPLE_CLIENT_ID`、`APPLE_TEAM_ID`、`APPLE_KEY_ID`、`APPLE_PRIVATE_KEY_PATH`／`APPLE_PRIVATE_KEY` | — | 第三方登入 |
| 帳號 | `SCRYPT_LN`、`USERS_DB_JOURNAL` | 預設成本、`wal` | 密碼雜湊成本；資料庫日誌模式（`delete` 給不支援 WAL 的檔案系統） |
| 效能 | `MDW_MINIFY` | 開 | `0` 時前端 JS／CSS 照原檔送出，不去註解壓縮（`lib/minify-asset.js`） |
| 效能 | `MDW_RENDER_POOL_SIZE`、`MDW_INDEX_POOL_SIZE` | `max(2, CPU-1)`、`max(2, min(4, CPU-1))` | Worker 池大小（§12） |
| 效能 | `SHARE_CARD_WORKER`、`SHARE_CARD_WORKERS` | 開、可用核心數 − 1（上限 4） | 早安圖畫圖執行緒（`0`／`off` 改在主執行緒畫） |
| 效能 | `SHARE_CARD_CACHE_DIR`、`SHARE_CARD_CACHE_MB` | `<INDEX_DIR>/share-card`、200 | 早安圖成品快取（`off` 關閉） |
| 效能 | `SECTION_INDEX_SAVE_DEBOUNCE_MS`、`SECTION_INDEX_TRACE` | 20000、關 | 章節索引寫盤去抖、逐檔追蹤（§4.1） |
| 效能 | `NODE_OPTIONS`／`NODE_MAX_OLD_SPACE_MB` | Docker `--max-old-space-size=6144` | V8 heap 上限（§5） |
| 除錯 | `DEBUG` | 關 | 輸出 `DEBUG` 等級日誌 |

金鑰類變數放 `.env`（範本 `.env.example`），不要寫進 `docker-compose.yml`。

---

## 11. 關鍵常數速查

### 後端常數（lib/constants.js & server.js）

| 常數 | 定義位置 | 值 | 說明 |
|------|---------|-----|------|
| `NODE_OPTIONS` | `Dockerfile` / `docker-compose.yml` | `--max-old-space-size=6144` | V8 記憶體堆疊上限（可由 `NODE_MAX_OLD_SPACE_MB` 調校） |
| `PORT` | `lib/constants.js` | `8330`（env `PORT`） | HTTP 服務監聽埠號。本專案不含桌面外殼；若自行以 Tauri／Electron 等方案包裝，應傳入固定埠而非隨機埠，否則瀏覽器偏好（以 origin 為界）每次啟動都會失效 |
| `MDW_DEPLOY_TARGET` | `lib/constants.js` | `'web'`（env `MDW_DEPLOY_TARGET`） | 部署型態：`web`／`mac-app`／`win-app`／`linux-app`／`ios-app`／`android-app`。非 `web` 即為單機模式（停用 admin／SEO／數據分析）。**未知值一律回退 `web`** |
| `IS_SINGLE_USER` | `lib/constants.js` | `false` | `DEPLOY_TARGET !== 'web'`。單機模式總開關 |
| `MDW_PORT_SCAN` | `lib/constants.js` | `false` | `true`／`1` 時，固定埠被占用會依序嘗試 `PORT+1 … PORT+10`，全滿才退回 OS 配發埠。單機包裝建議設為 `1` |
| `PORT_SCAN_RANGE` | `lib/constants.js` | `10` | 埠掃描往上嘗試的範圍 |
| `MDW_ALLOW_LAN` | `lib/constants.js` | `false` | 單機模式下允許區網連入閱讀。**不放寬**維護端點（後者永遠限迴環） |
| `IS_LOOPBACK_ONLY` | `lib/constants.js` | `false` | 單機模式為 `true`：維護端點僅接受迴環來源，且不受 `MDW_ALLOW_LAN` 影響 |
| `APP_VERSION` | `lib/constants.js` | 讀自 `package.json` 的 `version`（唯一來源） | 應用程式當前核心版本號 |
| `LOG_DIR` | `lib/constants.js` | `<MDW_USER_DATA>/logs`（Docker `/data/logs`） | 存取日誌 `access-*.jsonl` 與 `analytics-aggregates.json` |
| `INDEX_DIR` | `lib/constants.js` | `<MDW_USER_DATA>/index`（Docker `/data/index`） | 索引快取：`search-index-cache.bin`（+ 舊 `.json`）、`dict-index-cache.bin`、`section-index-cache.bin`、`dict-section-index-cache.bin`。v4.19.0 以前放在 `LOG_DIR`，升級時自動搬移；設成與 `LOG_DIR` 相同即維持舊行為 |
| `MAX_LOG_BUFFER` | `lib/constants.js` | `600` | 記憶體系統日誌環狀緩衝上限筆數 |
| `MAX_STATIC_CACHE_ENTRIES`| `lib/static-cache.js` | `200` | 靜態資源記憶體 LRU 快取上限筆數（單檔 > 5MB 不入快取，直接串流） |
| `STATIC_CACHE_TTL_MS` | `lib/static-cache.js` | `5,000`（5s） | 靜態資源快取有效時間（TTL） |
| `POOL_SIZE` | `lib/worker-pool.js` | `max(2, CPU-1)` | Markdown SSR 渲染 Worker Thread 池大小 |
| `INDEX_POOL_SIZE` | `lib/worker-pool.js` | `max(2, min(4, CPU-1))` | Bigram 索引 Worker Thread 池大小 |
| `RENDER_QUEUE_MAX` | `lib/worker-pool.js` | `POOL_SIZE * 8` | Markdown 渲染工作佇列上限（超限即時回 503 防 OOM） |
| `INDEX_QUEUE_MAX` | `lib/worker-pool.js` | `INDEX_POOL_SIZE * 16` | 索引工作佇列上限（超限即時回 503 防 OOM）。比 Render 的 ×8 寬，因為索引任務耗時長、允許更長的排隊深度 |
| `WORKER_TIMEOUT_MS` | `lib/worker-pool.js` | `30,000`（30s） | Worker 單工逾時（入列即計時，逾時抽離並重啟 Worker） |
| `LARGE_FILE_MIN_BYTES` | `server.js` | `1,048,576`（1MB） | 觸發虛擬化章節分塊渲染的檔案大小門檻 |
| `SECTION_INDEX_MAX_CACHE` | `server.js` | `20` | 章節索引**記憶體讀取 LRU** 上限（維持熱資料快速命中） |
| `SECTION_INDEX_DISK_MAX` | `server.js` | `5,000` | 章節索引**磁碟鏡像**上限；須遠大於 vault 大檔數（目前 ~321），否則全量掃描無法持久化 |
| `SECTION_INDEX_SAVE_DEBOUNCE_MS` | `server.js` | `20,000`（20s） | 章節索引寫盤去抖時間；把連續建置合併為單次寫入 |
| `SECTION_INDEX_TRACE` | 環境變數 | 未設定（關閉） | 設為 `1` 時逐檔輸出 `DEBUG` 快取命中追蹤；預設關閉以免 289 筆逐檔訊息灌滿 600 筆環狀緩衝 |
| `MAX_ANALYTICS_KEYS` | `lib/analytics.js` | `5,000` | Analytics 記憶體 Map 最大 key 數（防記憶體爆炸） |
| `USER_IDLE_MS`／`ADMIN_IDLE_MS` | `lib/session.js` | 30 天／7 天 | session 閒置多久過期（使用就延長）；管理員另有絕對上限 `ADMIN_ABSOLUTE_MS` 30 天 |
| `MAX_ATTEMPTS` | `lib/auth.js` | `5` | 管理員密碼錯誤次數上限（超限觸發鎖定） |
| `LOCK_DURATION` | `lib/auth.js` | `900,000`（15m） | 登入失敗鎖定時間（15 分鐘） |
| `SEARCH_CACHE_MAX` | `server.js` | `30` | 全文搜尋結果快取最大筆數 |
| `VAULT_INDEX_DEBOUNCE_MS` | `server.js` | `20,000`（20s） | 檔案庫變更後觸發索引重建的沉降防抖延遲時間 |
| `SITEMAP_CACHE_TTL_MS` | `server.js` | `7,200,000`（120 分鐘） | Sitemap 快取保護期（期滿強制重新掃描，確保磁碟異動及時反映） |
| `MAX_RECENT_REQUEST_TIMES` | `server.js` | `5000` | HTTP 指標環狀緩衝保留的近期請求時間戳上限（防指標記憶體無限成長） |
| `MAX_LOGIN_ENTRIES` | `lib/auth.js` | `10,000` | 登入失敗紀錄 Map 上限（超限逐出最舊項目） |
| `MAX_RATE_LIMIT_ENTRIES` | `lib/auth.js` | `10,000` | API 限流紀錄 Map 上限（超限逐出最舊項目） |
| `server.requestTimeout`| `server.js` | `30,000`（30s） | HTTP 請求整體處理逾時（防止 Socket 永久懸置） |
| `server.headersTimeout`| `server.js` | `10,000`（10s） | HTTP 標頭接收逾時（防止 Slowloris 攻擊） |

### 前端常數（app.js）

| 常數 | 值 | 說明 |
|------|-----|------|
| `LARGE_FILE_MIN_BYTES` | `1,048,576`（1MB） | 同後端；決定是否進入虛擬化切片模式 |
| `SEARCH_RENDER_BATCH` | `300` | 搜尋結果分批渲染每批筆數（防 DOM 凍結） |
| `CACHE_MAX` | `10` | 經文渲染 LRU 快取最大筆數 |
| `STORAGE_KEYS` | 物件（26 組常數） | 全站統一 LocalStorage 鍵值常數池，消除散落字串（完整列表見 §7.1） |

---

## 12. Worker Thread 架構

mdWebview 使用兩組獨立的 Worker Thread Pool，各司其職，具備嚴格的並行防護與容錯機制：

### Render Worker Pool（`render-worker.js`）

- **用途**：Markdown 解析與 HTML 渲染（含腳注錨點、Wikilink 轉換、KaTeX；Mermaid 程式碼區塊照常輸出為 `code.language-mermaid`，由前端以 Pele 渲染）
- **工作模式**：job queue + callback map；主線程發送 `{jobId, body, filePath, lineOffset}`，Worker 回傳 `{jobId, html}`
- **池大小**：`max(2, CPU - 1)`
- **佇列長度上限（Backpressure）**：最大上限為 `POOL_SIZE * 8`，溢出時即時回應 HTTP 503 Service Unavailable，杜絕未飽和 Markdown 字串線性灌爆 RSS。
- **入列即計時與超時保護**：任務一進入佇列即啟動 30s 逾時計時器；若逾時且仍在排隊，主動自佇列抽離並 reject；若正在 Worker 運算則終止並重生 Worker。
- **連線中斷取消（Client Abort）**：支援 `req.on('close')`，使用者切換頁面或中斷連線時自動取消排隊中任務。
- **防 Crash Loop 退避重啟**：監控 Worker 異常 exit 事件，15 秒內若連續重啟超過 8 次自動觸發指數退避延遲，避免 Worker 崩潰風暴耗盡系統資源。

### Index Worker Pool（`index-worker.js`）

- **用途**：Bigram 全文倒排索引的建立與搜尋（共用 `lib/text.js`）
- **工作模式**：非同步 job 分發；支援 `section`（章節解析）、`index-build-file`（建立標點透明 Bigram 索引）、`search-scan`（內文掃描，支援 `ignorePunct` 寬鬆模式）任務
- **`search-scan` 游標分頁（v3.7.6）**：訊息新增 `skip`（先前分頁已交付的命中數）。Worker 以**跨所有 unit 的單一遞增計數器**依文件順序為命中編號，只輸出索引落在 `[skip, skip+cap)` 視窗內的命中；若視窗之後仍存在下一筆命中，即設 `truncated=true` 並提早結束。回傳信封不變（仍為 `{jobId, ok:true, result:{...}}`），`result` 為 `{ matches, truncated }`。`skip` 缺席或非法一律視為 `0`、`truncated` 為 `false`，因此未分頁的舊呼叫端行為與過去完全相同。`maxPerFile` 語意已由「每檔硬性上限」改為**頁大小**（辭典全文仍為 1500），不再是天花板。
- **池大小**：`max(2, min(4, CPU - 1))`
- **單飛重建互斥旗標（Single-flight Rebuild）**：檔案變更防抖與管理員強制重建共用單飛旗標（`searchIndex.building` 與 `searchIndexRebuildPending`），杜絕並行重建引發 2× 峰值記憶體與 `.bin` 暫存檔寫入衝突。
- **二進位索引緩衝區防禦**：載入 `.bin` 磁碟快取時嚴格驗證緩衝區位元組長度與條目數量邊界，防範損毀檔案觸發 OOM。
- **兩個獨立索引**：
  - 主庫索引（`md/` 目錄）
  - 辭典索引（`dicts/` 目錄）—— 獨立、有獨立 LRU 快取，不受主庫驅逐
- **辭典檔案大小對帳**：前端 `state.fileSizes` 同時承載主庫與辭典路徑。為避免辭典被移除後其 `dict:` 項目永久殘留（並使 `fileSizes.size` 隨時間單向成長），`fetchDictHeadwords()` 以 `state.dictFileSizePaths` 追蹤上一輪辭典路徑集合，逐項對帳後僅刪除已不存在或大小非有限的 `dict:` 項目，主庫路徑不受影響。

---

## 13. 安全性設計

| 機制 | 實作位置 | 說明 |
|------|---------|------|
| **Footnote XSS 雙重消毒 (P0-1)** | `render-worker.js` / `md-worker.js` | 註腳 id 採用 `escapeAttr()`、文字標籤 `escapeHtml()`；註腳內文與組裝後容器全面經 `sanitizeDangerousTags()` 過濾 `<script>`、`<style>`、`<iframe>`、`onerror` 等危險屬性 |
| **畸形 Host 標頭與懸置防禦 (P0-2)** | `server.js` 路由入口 | `new URL` 全面包覆 try/catch（失敗即回 400 Bad Request）；全域 router 設有最終例外捕捉（500）；啟用 `server.requestTimeout = 30s`、`headersTimeout = 10s` 與 `clientError` 事件監聽立即銷毀異常 socket |
| **嚴格 TRUST_PROXY 驗證 (P0-3)** | `lib/utils.js` `getClientIP()` | 只有在 **TCP 對端本身是受信任代理** 時才採信轉發標頭：`TRUST_PROXY=true` 僅信任 loopback／RFC1918／link-local／IPv6 ULA 對端（cloudflared、Docker bridge、同機 nginx），亦可填 IP／CIDR 清單（如 `TRUST_PROXY=172.18.0.0/16`），`all` 為舊行為（不建議）。標頭優先序：`CF-Connecting-IP` → `X-Forwarded-For` 由右往左第一個非代理節點 → `X-Real-IP`；不再採信 `True-Client-IP`。直連源站的公網對端無法以標頭偽造 IP；若啟用信任卻收到來自未列名對端的轉發標頭，會於 console 警告一次，避免所有訪客被合併成同一 IP |
| **登入鎖定預先計次** | `server.js` `/api/admin/login` | 失敗次數在非同步 PBKDF2 雜湊**之前**即累加，並列請求無法在第一筆雜湊完成前繞過 5 次上限；成功登入才清除計數 |
| **讀取端點限縮 (.md / 非隱藏 / 媒體白名單)** | `server.js` `handleFile`、`handleRender`、`resolveMdPath`、`handleCrawlerSsr`、`handleMedia` | 文字端點只服務 `.md`，任何路徑段以 `.` 開頭（`.obsidian`、`.git`）一律 403；`/api/media` 只服務圖片與 PDF，且庫外候選路徑在 `stat` 前即剔除，不再洩漏庫外檔案是否存在 |
| **禁止系統目錄作為內容根** | `lib/utils.js` `isForbiddenContentRoot()` | `/api/admin/settings` 拒絕將 `mdRoot`／`dictionaryPath` 設為檔案系統根目錄、`/etc`、`/proc`、`/usr` 等系統目錄或 `APP_ROOT` 本身（回 400 `FORBIDDEN_ROOT`） |
| **首次設定一次性設定碼** | `server.js` `getSetupToken()`、`/api/admin/setup` | 尚未建立管理員時，`/api/admin/setup` 必須附上 `setupToken`：取自 `ADMIN_SETUP_TOKEN` 環境變數，未設定則每次啟動隨機產生並僅印在 console（`docker logs`），不寫入設定檔與日誌。錯誤或缺少回 403 `INVALID_SETUP_TOKEN`，避免部署後空窗期被搶先建立管理員 |
| **App Shell 不回 304** | `lib/static-cache.js` `serveStatic()` | `index.html` 每次回應都帶新的 CSP nonce，因此不送 ETag、不回 304；否則瀏覽器會沿用舊 HTML（舊 nonce）卻套用 304 的無 nonce CSP，導致重新整理後 inline 設定腳本被封鎖 |
| **前端 DOM 白名單消毒** | `app.js` `setSanitizedHTML()` / `sanitizeRenderedHtml()` | 所有渲染結果（`/api/render`、分塊、md-worker、快取）以瀏覽器解析器在惰性 `<template>` 中解析，依元素／屬性／URL scheme 白名單過濾後直接搬移節點（不再序列化），並防止文件 id 覆蓋 App 元素（DOM clobbering）。伺服器端 regex 過濾保留為第一道與爬蟲 SSR 用，補上 `&colon;`、`&Tab;`、無分號數字實體、控制字元與 `formaction`/`srcdoc` 等繞過；wikilink 改用 `href="#"`；Mermaid 改為 `securityLevel: 'strict'` |
| **SSR 模板注入以函式替換** | `server.js` `handleCrawlerSsr`、`lib/static-cache.js` `getIndexHtml` | 所有 `html.replace(pattern, 內容)` 一律改用 `() => 內容`，避免經文或設定中的 `$$`、`$&`、`` $` ``、`$'` 被當成替換樣式（KaTeX 區塊公式 `$$x$$` 曾被吃成 `$x$`）；JSON-LD 改用 `safeJsonForScript()`，標題含 `</script>` 也無法跳出；canonical／og:image 等屬性內的 URL 一律 `escapeHtmlString()` |
| **設定 API 先驗型別再寫入** | `server.js` `POST /api/admin/settings` | 字串欄位與 `suggestList` 先整批驗型別（錯誤回 400 `INVALID_FIELD_TYPE`），`defaultTheme` 限白名單；`null` 視為未提供（匯入備份不再存成 `"null"`），避免半途 TypeError 造成記憶體與磁碟設定不一致 |
| **分塊渲染先回 304** | `server.js` `handleRenderChunk` | `If-None-Match` 在讀檔與渲染之前比對；`fh.read` 實際讀取位元組數不足（檔案在 stat 後被截斷）即視為檔案不存在，不渲染補零內容 |
| **JSON body 位元組正確解碼** | `lib/auth.js` `readJSONBody` | 以 Buffer 收集後一次解碼，跨 chunk 的中文不再變亂碼；上限以位元組計；非物件 JSON 視為 `{}`；登入雜湊比較全面 `timingSafeCompare`，非字串帳密回 400 |
| **辭典關閉即不可讀** | `server.js` `resolveRoot` | `dict:` 前綴改走 `getDictionaryPath()`，辭典功能關閉時一律 404 |
| **X-Forwarded-Host 僅信任代理** | `lib/utils.js` `getBaseUrl` | 未設定 `siteUrl` 時，`X-Forwarded-Host`／`-Proto` 只採信受信任代理對端，Host 需符合主機名格式，避免汙染 `lastKnownBaseUrl` 與背景 Sitemap |
| **Console 日誌防偽造** | `lib/logger.js` `sanitizeConsoleLine` | 解碼後的訊息輸出到 console 前，CR／LF／控制字元／U+2028 一律轉為跳脫序列，`?q=%0A[ERROR]…` 無法在 `docker logs` 偽造新行 |
| **容器以非 root 執行** | `Dockerfile`、`docker-entrypoint.sh` | `npm ci --omit=dev`；entrypoint 以 root 啟動時只把設定檔、logs 與 index 目錄交給 `node` 使用者（不改動經文庫／辭典的擁有者），再以 `su-exec node` 降權執行，node 仍為 PID 1 可收 SIGTERM |
| **Analytics 匯出同源保護 (P0-4)** | `server.js` `handleAnalyticsExport` | 所有匯出路徑強制執行 `verifySameOrigin(req)` 同源檢查，杜絕 CSRF 跨站竊取日誌 |
| **Analytics 匯出標頭專用認證** | `server.js` `handleAnalyticsExport` | 匯出端點**只接受 `X-Admin-Token` 標頭**，明確拒絕 `?token=` 查詢字串認證；前端改以已驗證的 `fetch` 取得 Blob 後觸發下載，避免 session token 進入瀏覽器歷史、複製連結、反向代理與監控日誌 |
| **設定檔靜態存取封鎖** | `lib/static-cache.js` `serveStatic()` | 除比對 `CONFIG_PATH` 解析路徑外，另以 `basename === 'config.json'`（不分大小寫）無條件拒絕，即使 `CONFIG_PATH` 指向他處（如 Docker `/data/config.json`）而 `APP_ROOT/config.json` 存在，亦不會外洩管理員帳號、PBKDF2 雜湊與 salt |
| **90 天 Analytics 淘汰修剪 (P1-3)**| `server.js` `cleanOldLogsJob` | 每日 bucket 超過 90 天自動淘汰 (`pruneDailyBuckets`)；對 `ips`、`searches`、`dictSearches`、`dictLookups` 全面套用 `pruneAnalyticsMap`，避免長期運行記憶體洩漏 |
| **非阻塞非同步磁碟 I/O (P1-6)** | `server.js` `scanDirAsync` / `getMdRoot` | `scanDirAsync` 改用非阻塞 `fs.promises.stat`；`getMdRoot()` 加入記憶化快取（變更時失效），避免巨量檔案庫阻塞主事件迴圈 |
| **CSP（內容安全策略）** | `SECURITY_HEADERS` | `default-src 'self'`；per-request nonce 允許唯一的 inline config script |
| **HSTS** | `SECURITY_HEADERS` | `max-age=31536000; includeSubDomains` |
| **X-Frame-Options** | `SECURITY_HEADERS` | `SAMEORIGIN`，防 Clickjacking |
| **Path Traversal 防護** | `serveStaticFile()` | 黑名單（`.git`、`server.js`、`config.json` 檔名與解析路徑）+ 白名單副檔名 + `path.relative` 逃逸偵測 |
| **Symlink 逃逸防護** | `isRealPathWithinMdRoot()` | `fs.realpath()` 解析後比較真實路徑是否在 `mdRoot` 內 |
| **密碼雜湊** | `lib/password.js` | scrypt（PHC 字串，`SCRYPT_LN` 可調成本）；舊 PBKDF2 雜湊仍可登入，登入成功時自動升級 |
| **Session 管理** | `lib/session.js` | 存在 `users.db` 的 cookie session（`__Host-mdw_sid`／`mdw_sid`，HttpOnly、SameSite=Lax；`COOKIE_SECURE=auto`）；一般 30 天、管理員 7 天沒用才過期；敏感操作要求 10 分鐘內重新驗證 |
| **IP Rate Limiting** | `checkApiRateLimit()` | 每 IP 30 req/s 滑動視窗；超限 HTTP 429 |
| **請求大小與次數上限**（2026-12-22） | `lib/media-lookup.js`、`lib/share-quotes.js`、`lib/search-guard.js`、`lib/folder-api.js` | `/api/media` 的路徑最長 1,000 字元、往上找最近 20 層加根目錄；選句先在行號附近找，要翻全文時分段執行，每人 10 分鐘最多 20 次；`/api/search-file`、`/api/dict-search` 與全文搜尋同樣上限 500 字、20 個詞，辭典逐檔掃描同時最多 6 個；資料夾清單同一份經文清單只整理一次。測試 `tests/test-request-limits.test.js` |
| **註冊後由信箱主人設定密碼**（2026-12-22） | `lib/accounts.js` `needsPasswordSetup`、`handleVerify` | 註冊只收 Email、不收密碼；按下確認信後設定密碼才啟用、才登入（`PASSWORD_REQUIRED`）。舊版註冊時填過密碼、還沒確認的帳號也一樣；未確認的 Email 再次註冊會寄新的確認信 |
| **爬蟲版頁面防阻斷**（v5.2.9，#347） | `lib/ssr-guard.js` | 偽裝 Googlebot 的請求不經 `/api/` 限速：每 IP 每秒 5、突發 20（429）、同時渲染 4 篇＋排隊 16（503）、渲染結果快取。實測同一 IP 150 個大檔請求時 `/api/health` 由 15.4 秒降到 0.8 秒（見 §2） |
| **朗讀斷句 Worker 上限**（#347） | `lib/tts.js` `acquireSegmentSlot()` | 不需登入的 `/api/tts/doc` 等端點對大檔開斷句 Worker：同時最多 2 個、排隊 32，滿了回 503 `TTS_BUSY` |
| **匿名狀態白名單**（#347） | `lib/public-settings.js` `PUBLIC_SETTINGS` | 匿名 `/api/admin/status` 與首頁 `__APP_CONFIG__` 只給白名單欄位（原本是排除清單，會帶出 `suggestList` 黑名單），以後新增的設定預設不公開 |
| **無上限 Map 封頂**（#347） | `lib/tts.js` 念錯回報、事件、listener | 超過上限時丟掉最舊的，大量來源也不會無限成長 |
| **edge-tts 參數** | `lib/tts.js` `requestEdgeSpeech()` | 改用 `--text=…`，句子以「-」開頭也不會被當成選項 |
| **XSS 防護** | `escapeHtmlString()` | 所有 SSR 注入的設定值均 HTML 轉義 |
| **Bot token 遮蔽** | 存取日誌中介 | URL 中的 `?token=`、OAuth 回調的 `code=`、`state=` 在記錄前自動遮蔽（`server.js` `parsed.search.replace(/([?&](?:token\|code\|state)=)[^&]*/gi, '$1[REDACTED]')`，#347） |
| **認證稽核軌跡** | `Logger` tag `Auth` | 登入成功／每次失敗（含次數）／15 分鐘鎖定／登出皆記錄；**僅記錄使用者名稱與 IP，絕不記錄密碼、雜湊、salt 或 session token** |
| **單機模式授權（deploy target）** | `lib/auth.js` `requireAdmin()` | 非 `web` 部署無管理員帳號，改以「來源是否為迴環」授權。`web` 模式行為完全不變（仍須 session），且 `requireAdmin` 先檢查 `isAuthenticated` 再檢查單機，兩者不得互相放寬 |
| **迴環判定不可偽造** | `lib/auth.js` `isLoopbackRequest()` | 取 `req.socket.remoteAddress`，**不取** `getClientIP()`。後者在 `TRUST_PROXY` 下信任 `X-Forwarded-For`／`CF-Connecting-IP`，遠端可送 `X-Forwarded-For: 127.0.0.1` 冒充本機並取得維護權限。接受 `127.0.0.0/8`、`::1`、`::ffff:127.0.0.0/8`；無 socket 或位址一律 `false`（fail-closed） |
| **`MDW_ALLOW_LAN` 不放大權限** | `lib/constants.js` `IS_LOOPBACK_ONLY` | 該旗標僅允許「別台裝置閱讀」，維護端點永遠限迴環。`IS_LOOPBACK_ONLY = IS_SINGLE_USER` 為無條件值，明確的 `HOST` 環境變數亦不得關閉它 |
| **單機模式不建立憑證** | `server.js` 路由層 | `POST /api/admin/setup` → 403、`POST /api/admin/password` → 409。避免在使用者設定檔寫入永遠不會被檢查的帳密，或讓使用者誤以為已受密碼保護 |
| **固定埠與 origin 完整性** | `server.js` `listenWithFallback()` | 單機包裝應傳固定埠而非 `PORT=0`。`localStorage` 以 origin 為界，隨機埠等同每次啟動清空使用者偏好。`MDW_PORT_SCAN=1` 時埠被占用依序嘗試 `+1…+10`；**未啟用掃描且埠被占用則明確失敗**，不靜默改用其他埠 |

### 13.1 日誌子系統設計決策

以下為日誌／提示（Toast）子系統的關鍵設計決策，多數源自一次全站稽核，且皆有對應回歸測試
（`tests/test-logging.test.js`、`tests/test-toast.test.js`）：

| 決策 | 內容 | 理由 |
| --- | --- | --- |
| **單一 URL 解碼點** | `Logger.info/warn/debug/error` 一律將**原始**訊息交給 `pushToLogBuffer()`，由後者單次 `safeDecodeURI()`。console 顯示才使用解碼版本 | 過去兩處各解碼一次，`%2520` 會被解碼兩次；`extractAnalyticsQuery` 的 `q=([^&\s]+)` 遇到解碼後的空白即截斷，分析資料失真 |
| **存取記錄尾綴先剝除** | `extractAnalyticsQuery` / `extractAnalyticsPath` 先以 `/ -> \d{3}(?: \(\d+ms\))?$/` 移除 `" -> 200 (12ms)"` 尾綴，再用 `/q=([^&]*)/`、`/path=([^&]*)/` 取值 | 值本身可能含空白（如 `q=一切 法`、`path=NLM/金剛經論釋記 /x.md`）；舊寫法 `[^&\s]+` 會把值截斷成第一個詞 |
| **`Logger.error` 簽章防呆** | `error(tag, msg, err, reqOrIp, extra)` 的 `err` 為第 3 參數。若傳入 request 形狀物件（具 `headers`/`socket` 且非 `Error`），自動平移至 `reqOrIp` | 統一簽章降低誤用；誤放時若不平移，訊息會變成 `"[object Object]"` 且 IP 遺失 |
| **`analyticsStore` 以 getter 匯出** | `module.exports` 使用 `get analyticsStore()` 而非直接匯出值 | 該變數於模組載入時為 `null`，稍後才由 `initializeAnalyticsStore()` 賦值；以值匯出會讓取用端永遠拿到 `null` |
| **啟動視窗條目緩衝** | store 尚未就緒時，`queueAnalyticsStoreEntry()` 將條目推入 `pendingAnalyticsEntries`（上限 2000，超出丟棄最舊），初始化完成後由 `flushPendingAnalyticsEntries()` 補送 | 過去啟動期間的條目僅寫入 jsonl、不進聚合；backfill 只在版本升級時觸發，不能倚賴它回收 |
| **事件序號 `seq`** | `assignAnalyticsEventSeq()` 於寫入緩衝前指派單調序號，並隨 jsonl 持久化；`getAnalyticsEventId()` 僅在 `seq` 存在時納入 identity | 相同 `(timestamp, level, tag, ip, message, path, query, durationMs)` 會產生相同 sha256，被 `processedIds` 去重而漏計（實測 0.24%~0.64%）。序號持久化確保「重讀同一行得到相同 id」，backfill 不會重複計數；舊資料不含 `seq` 者維持原雜湊，向後相容 |
| **lazy logger accessor** | `lib/analytics.js`、`lib/config.js`、`lib/static-cache.js` 以 `getLogger()` 於實際記錄時才 `require('./logger')`，失敗則退回 `console` | `logger.js` 反過來 require `analytics`，且這些模組在 `server.js` 中先於 logger 載入；頂層 require 會導致 `setInMemoryLogBufferRef is not a function` 而崩潰 |
| **優雅關機** | `setupGracefulShutdown()` 僅在 `require.main === module` 時註冊 `SIGTERM`/`SIGINT`；具冪等守衛、5 秒強制結束計時器（`unref`），並於結束時呼叫 `terminateWorkerPools()` | 過去無任何關機處理常式，`terminateWorkerPools` 從未被呼叫；進行中的寫入與未儲存的聚合會靜默遺失 |
| **Toast 時長下限** | `showToast()` 對 `type === 'error'` 套用 `TOAST_ERROR_MIN_MS = 4000` 下限（僅墊高，不縮短呼叫端指定的更長值；`0`/`Infinity` 持久型不受影響） | 錯誤訊息常內插 `err.message`，2200ms 預設值不足以閱讀 |
| **Toast 訊息層級去重** | `showToast()` 比對畫面上同 `type` + 同解析後文字的節點，存在則重用並重置計時器 | 一個 mounted window 可能同時拒絕多個 chunk，產生多則完全相同訊息 |
| **Toast 無障礙** | `#toastContainer` 具 `role="status" aria-live="polite" aria-atomic="true"`；`type==='error'` 的節點另加 `role="alert"` | 過去全站無任何 live region，螢幕閱讀器不會朗讀任何提示。`textContent` 寫入已結構性阻絕 HTML 注入，故不影響 XSS 防護 |
| **Toast 堆疊與手機版面**（v5.3.0，#374） | `#toastStack` 手機滿寬（左右 12px＋安全區），一般 toast 最多 3 則、新的在下、長訊息最多 3 行；新版本提示固定在堆疊最下面的 `#toastActions`（自己的 `role=status`，在 live 區外）；`layoutToastStack()` 量出底部朗讀列、前後科膠囊、辭典前後條、後台儲存列與 iOS 鍵盤（visualViewport），把整疊抬到上面；`warn` 統一為 `warning`；刪除劃線、移除閱讀紀錄附「復原」（停 6 秒）；減少動態時只淡入淡出 | 手機上新版本提示原本一字一行、toast 會蓋住前後科膠囊；部分操作（離線檔、邀請碼作廢、解除鎖定）原本畫面上沒有回饋 |
| **日誌分類** | 前端 `filterLogEntries()` 的分類包含 `all`/`error`/`security`/`http`/`search`/`render`/`bot`；`Auth` 同時歸入 `error` 與 `security`，`Config` 歸入 `security` | 新增伺服器 tag 需在用戶端分類中可達；`security` 以子字串比對，可涵蓋 `AuthDB`、`ConfigSave` 等衍生 tag |

---

## 14. CI/CD 與自動化維護工作流程

專案配備 GitHub Actions 現代化持續整合與部署管線，提供多架構容器化發布與全自動鏡像生命週期維護：

```mermaid
flowchart TD
    GitPush["Git Push / Tag\n(main, dev, v*.*.*)"] --> BuildPush["⚙️ docker-image.yml\n(Build and Push Docker Image)"]
    BuildPush --> SetupEnv["QEMU + Docker Buildx\n(linux/amd64, linux/arm64)"]
    SetupEnv --> PushGHCR["發布映像檔至 GHCR\n(ghcr.io/jmedzen/mdwebview)"]
    PushGHCR --> WorkflowRunTrigger{"workflow_run\n(構建成功？)"}
    
    CronTrigger["⏰ 每週日定時排程\n(cron: 0 3 * * 0)"] --> CleanupGHCR
    ManualTrigger["🎛️ 手動觸發\n(workflow_dispatch\n可選 dry_run / keep_n)"] --> CleanupGHCR
    WorkflowRunTrigger -- "是" --> CleanupGHCR["🧹 cleanup-ghcr.yml\n(Cleanup Old GHCR Images)"]
    WorkflowRunTrigger -- "否" --> EndSkip["略過清理"]

    CleanupGHCR --> CheckPolicy["dataaxiom/ghcr-cleanup-action@v1\n多架構智能清理策略"]
    CheckPolicy --> Rule1["保護常態標籤：exclude-tags (latest, main, dev)"]
    CheckPolicy --> Rule2["版本保留限制：keep-n-tagged (最新 5 個版本)"]
    CheckPolicy --> Rule3["清除未標記與孤立層：delete-untagged / partial / ghost"]
    CheckPolicy --> Cleaned["GHCR 儲存空間瘦身完成\n（無 dangling/orphaned manifests）"]
```

### 工作流程詳細說明

#### 1. 容器映像檔構建與發布 (`.github/workflows/docker-image.yml`)
- **觸發條件**：
  - Push 至 `main` 或 `dev` 分支
  - 發布符合 SemVer 規範的 Git Tag（`v*.*.*`）
  - 手動 `workflow_dispatch`
- **架構特點**：
  - 透過 QEMU 與 Docker Buildx 進行跨架構原生編譯，產出 `linux/amd64` 與 `linux/arm64` 雙架構映像檔。
  - **Tagging 策略**：
    - `main` 分支對應 `latest` 與 `main` 標籤。
    - `dev` 分支對應 `dev` 標籤。
    - Git Tag 對應語意化版本號（如 `v3.6.0`、`3.6.0`）。
  - **快取機制**：採用 GitHub Actions 快取後端（`type=gha`），顯著縮短二度建置耗時。

#### 2. GHCR 舊映像自動修剪維護 (`.github/workflows/cleanup-ghcr.yml`)
- **解決挑戰**：
  - Docker 雙架構映像在 GHCR 中會以 Manifest List 索引多個子架構層（未標記的 untagged manifests）。
  - 若使用原生 API 或一般套件刪除工具，容易留下孤立的子架構層或誤傷有效映像。
- **採用技術**：`dataaxiom/ghcr-cleanup-action@v1`（專為 GHCR 與 Multi-Arch 設計）。
- **清理策略**：
  - **保留最新版本數**：`keep-n-tagged: 5`（預設保留最新的 5 個版本）。
  - **核心標籤豁免**：`exclude-tags: 'latest,main,dev'`，確保首頁部署與核心指標永不被刪除。
  - **深層清理**：啟用 `delete-untagged`、`delete-ghost-images`、`delete-partial-images` 與 `delete-orphaned-images`，徹底清除殘留的中間層與斷頭清單。
- **三重觸發**：
  1. **全自動流水線（`workflow_run`）**：在「Build and Push Docker Image」成功完成後無縫自動接續執行。
  2. **定時排程（`schedule`）**：每週日 UTC 03:00（台北時間 11:00）執行全面深度維護。
  3. **手動測試（`workflow_dispatch`）**：可手動執行，支援勾選 `dry_run`（僅預覽輸出將刪除的 Digest 清單而不執行真實刪除）與自訂保留數量。
- **權限容錯**：配置 `token: ${{ secrets.GHCR_PAT || secrets.GITHUB_TOKEN }}`，優先使用預設工作流程 Token，必要時亦可透過倉庫 Secret `GHCR_PAT` 擴充權限。

---

## 15. 前端高並發與競態防護設計

針對使用者快速連續切換大型經文、非同步搜尋以及長時間閱讀場景，前端 `app.js` 實作以下容錯守衛機制：

| 機制 | 實作位置 | 解決問題與架構細節 |
|------|---------|-------------------|
| **世代守衛 (Generation Guard, P1-9)** | `openFile` / `tryOpenVirtualFile` | 每次進入 `openFile` 自增 `state._openToken`。所有非同步 `await` 返回後及 DOM 置換前，檢驗 `token === state._openToken`。徹底防止點擊慢速未快取檔案 A 後立即點擊已快取檔案 B，造成 A 晚返回覆蓋 B 的競態破壞。 |
| **返回首頁全面失效** | `goHome()` | 於切換畫面**之前**即自增 `state._openToken` 並 `abort()` + 清空 `_openFileAbort`，使所有在途開檔（含無法真正中止的回應本文解碼階段）在後續 token 檢查時一律被丟棄，不會回頭改寫已隱藏的閱讀器或排程閱讀進度儲存。 |
| **虛擬分塊雙重識別檢查** | `ensureChunk()` / `teardownVirtual()` | 每個虛擬文件持有自己的 `abortController`；分塊請求帶上 `signal`，`teardownVirtual()` 時統一 `abort()`。且於 `await res.text()` **之後**再次檢驗 `state.virtual === v`，才允許建立/插入 DOM，徹底封堵「舊文件分塊插入新文件內容區」的競態窗口。 |
| **請求取消與假錯誤消除 (P1-10)** | `openFile` / `fetch` Catch | 連續點擊時主動觸發前次 `_openFileAbort.abort()`；`catch` 區塊首行加入 `if (err.name === 'AbortError') return;`，避免中斷請求在畫面短暫彈出「載入失敗」假錯誤。 |
| **快取內容重新驗證** | `openFile` / `cacheGet` | 不再直接回傳 LRU 快取；改以快取 ETag 發出條件式 `/api/render` 請求（`If-None-Match`），`304` 才掛載快取、`200` 以新內容取代，確保同一工作階段內檔案編輯即時反映；若快取本體已遭淘汰但 ETag 仍在，則清除 ETag 後重新無條件請求。 |
| **安全 URI 解碼 (P1-11)** | `safeDecodeURIComponent` | 檔案名稱含 `%` 或特殊跳脫符號時，避免直接呼叫原生 `decodeURIComponent` 丟出 `URIError` 中斷流程。 |
| **全域與頁內搜尋取消 (P1-15)** | `performGlobalSearch` / `doPageSearchVirtual` | 支援輸入清除或換詞時即時中止前次搜尋請求，釋放伺服器運算與網路頻寬。 |
| **二分搜尋消除排版卡頓 (P1-16)** | `saveReadProgress` | 避免在萬行經文中對每一行呼叫 `getBoundingClientRect()` 引發嚴重的 Layout Thrashing，改用已快取行號錨點執行二分搜尋（只需 10~15 次量測）。 |
| **大陣列展延堆疊防護 (P1-17)** | `buildVirtualTocItems` / `generateTOC` | 移除 `Math.min(...largeArr)`，改採單次迴圈遍歷，徹底防範大經文目錄深度觸發 RangeError: Maximum call stack size exceeded。 |
| **閱讀進度還原不干擾深度跳轉 (v3.7.6)** | `restoreReadProgress` / `isVirtualizedFile` | 先以 `isVirtualizedFile(data.filePath)` 早退（`dict:` 一律為真，否則比對 `LARGE_FILE_MIN_BYTES`），因為辭典檔永遠走虛擬路徑卻不在主樹 `state.fileSizes` 中，舊的「只看大小」判斷會誤判而補送絕對 `scrollTo`。兩個延遲計時器（150 ms 與 500 ms）各自以 **`openFile()` 之後**才捕捉的 token（`openFile` 本身會遞增 `state._openToken`）加上 `state.currentFile !== data.filePath` 為守衛，並於觸發時重新查詢 `#content` 元素。實測 A/B：舊守衛產生 2 次針對過期 `scrollTop` 的殘留捲動（停在 1234567），修正後為 0 次且正確還原；一般非辭典檔案兩種版本還原結果相同。 |
| **虛擬深度跳轉自我修正對齊 (v3.7.6)** | `scrollToLineVirtual` | 以「要求行」的 anchor 為 `scrollTarget`（非第一個 highlight），並以最多 4 次嘗試的對齊迴圈量測 `target` 與 `#content` 的相對位置、收斂至 ≤ 2 px，無進展即中止；守衛為 `state.virtual !== v`、`jumpToken = state._openToken` 快照與 `target.isConnected`。使用專屬 `v._lineJumpRaf`（不與 `setupVirtualScroll` 的 `v._scrollRaf` 節流閘門共用），`teardownVirtual()` 負責取消。 |
| **辭典分頁走訪失效守衛 (v3.7.6)** | `dictFulltextNextPage` / `runDictSearch` | 在途分頁請求以 `state.dictAbortController === controller` 判定所有權，回應落地前再比對 `state.dictFulltextCache === cache` 且 `cache.query` / `cache.files` 與送出時相符，否則直接丟棄（避免新查詢／新檔案集在途時被舊頁復活）；`state.dictFulltextCache` 於 5 處（空查詢、查詢詞變更、模式切換、單檔勾選、全選）與 `dictFulltextScrollTop` 一起重置。 |
| **Service Worker 離線回退 (P2-1)** | `sw.js` Fetch Handler | 當處於完全離線且快取未命中時，回傳明確的 HTTP 504 Gateway Timeout Response 而非丟出未處理的拒絕錯誤；安裝後發送 `SKIP_WAITING` 實現無縫即時生效。 |
| **Service Worker 同源快取隔離** | `sw.js` `activate` | 版本升級時僅刪除前綴為 `mdwebview-shell-` 與 `mdwebview-content-` 的舊快取，不再無差別清空 `caches.keys()`；同一 origin 上其他應用程式（或其他部署路徑）的快取得以完整保留。 |

---

## 16. CSS 樣式系統與響應式斷點設計

專案採用原生現代 CSS 變數（Custom Properties）與 Flexbox/CSS Grid 系統，樣式經過三階段重構進行了深度的語意化收斂，將原本散落各處的媒體查詢區塊整併為 **8 個區塊、7 組語意明確的核心斷點條件**，並消除無效死規則，確保 CSS 語法階層與大括號嚴格平衡。

### 16.1 媒體查詢斷點分層矩陣

| 斷點條件 | 定義區塊 | 核心職責與適用範圍 |
|---------|---------|-------------------|
| `@media (max-width: 768px)` | L2569 | **主要行動端佈局**：App Shell 轉為單欄、頁首緊湊化、左側目錄/搜尋/大綱抽屜化、全螢幕毛玻璃遮罩（Backdrop）、浮動查詞操作面板自適應、使用者偏好設定彈窗雙欄轉單欄流動佈局 |
| `@media (max-width: 520px)` | L2931 | **小型螢幕微調**：各類操作按鈕（font-size 調整、複製連結、查詞）縮減內距與邊框，避免在 5.5 吋以下手機出現橫向捲軸 |
| `@media (max-width: 480px)` | L2947 | **極窄手機體驗**：頁首標題自動隱藏或省略（text-overflow）、彈窗關閉按鈕放大觸控熱區、各級標題字級動態縮減 |
| `@media (max-width: 360px)` | L2998 | **超微型裝置自適應**：針對極小手持設備（如 Galaxy Fold 封面螢幕）進行最後一哩字級微調 |
| `@media (max-width: 768px)` (Admin) | L3303 | **管理員後台專屬響應式**：後台面板轉為全螢幕覆蓋模式（100vw × 100vh）、流量分析與硬體圖表表格自動包裹水平滾動容器（`overflow-x: auto`）、系統設定表單轉為流動彈性網格 |
| `@media (max-width: 768px)` (Media) | L7259 | **媒體燈箱行動端工具列**：調整燈箱工具列與 `env(safe-area-inset-*)` 安全區域的相對位置，避開瀏海與虛擬 Home Indicator |
| `@media print` | L3005 | **列印與輸出格式**：隱藏全站導覽列、抽屜、懸浮按鈕、彈窗與背景裝飾；正文轉為高對比黑白排版與自動分頁控制 |

### 16.2 行動端佈局優化與品質保證準則

1. **雙抽屜互斥與單一焦點原則**：
   在 768px 以下行動端，左側檔案樹大綱抽屜與右側辭典抽屜嚴格互斥，展開任一側時自動收合對側並升起 z-index 85 毛玻璃遮罩，防止多層面板交疊導致操作錯亂。
2. **彈窗自適應與彈性流動網格**：
   偏好設定彈窗與後台管理彈窗在桌機端維持居中卡片式呈現（最大寬度 720px~960px）；在 768px 以下自動擴展為全螢幕或自適應 95% 寬度，按鈕群使用 `flex-wrap: wrap` 與 `gap` 排列，杜絕固定寬度破版。
3. **消除無效樣式與嚴格括號平衡**：
   重構過程中全面消除了歷史遺留的重複規則（如重複宣告的 `.seo-stats-box` 與 `.logo-text` 衝突），並由單元測試 `tests/test-css-theme.test.js` 與 `tests/test-mobile-layout-audit.test.js` 嚴格監控 CSS 語法閉合度與行動斷點完整性。

### 16.3 側邊欄拖曳調整寬度把手（v3.7.8）

桌機端左右兩側面板皆可拖曳邊緣調整寬度，各由一條獨立的 CSS 規則定義：

| 把手 | 規則 | 所在面板 | 拖曳範圍 |
|------|------|---------|---------|
| `#resizeHandle` | `.resize-handle`（§10） | 左側 `#sidebar`（檔案樹／搜尋／大綱） | 220–500px |
| `#dictResizeHandle` | `.dict-resize-handle` | 右側 `#dictSidebar`（辭典） | 240–560px |

兩者刻意維持**實作獨立**而非合併為單一規則，因為響應式行為互異：辭典把手在 768px 以下以
`display: none !important` 強制隱藏（行動端改走抽屜模式），左側把手則隨側邊欄一同隱藏。

視覺規格（v3.7.8 起，兩側一致）：

- 熱區寬度 **6px**；視覺指示條 **4px × 96px**、圓角 4px。
- 指示條平時 `opacity: 0`（不干擾閱讀），`:hover` 與拖曳中的 `.active` 才顯現。
- 顯示時套用 `background: var(--accent)` 與 `box-shadow: 0 0 10px var(--accent-dim)` 形成光暈，
  使把手在深／淺色主題下皆清楚可辨；五套主題各自帶入自身強調色。
- 高度由 32px 提升至 96px（3 倍），解決過往指示條過短、難以察覺此處可拖曳的可用性問題。
- 加大熱區**不影響**面板寬度運算：`setupResizeHandle()` / `setupDictResizeHandle()`
  以 `sidebar.offsetWidth` 為基準，未對把手寬度做任何硬編碼假設。

行動端（≤768px）與列印（`@media print`）皆完全隱藏把手，不提供拖曳調整（見 §16.1）。

### 16.4 首頁垂直溢出防護（v3.10.2）

**症狀**：iPhone 首頁最上方的蓮花 🪷 完全消失，且在畫面上任何方向的滑動都無法讓它出現。

**成因**：`.welcome-screen` 同時使用 `height: 100%` 與 `justify-content: center`。內容一旦超過容器高度，flex 置中會讓**上下兩端同時溢出**——下方溢出仍可向下捲動，但上方溢出落在捲動原點之上，該處沒有任何捲動空間，因此永遠搆不到。

這是 v3.10.1 安裝引導卡片（約 163px）造成的回歸：它把原本勉強塞得下的首頁推過了臨界點。

**實測數據**（375×667，模擬 3 項推薦清單 + 安裝卡片顯示）：

| 項目 | 修前 | 修後 |
| :--- | ---: | ---: |
| 內容總高 | 702px | 819px |
| 容器可視高 | 619px | 619px |
| 蓮花 `top` | **−33px** | **66px** |
| 被裁切高度 | 81px | 0px |
| `scrollTop = 0` 後 | 仍為 −33px | 正常可見 |

修後於 375×667、390×844、393×852 三種尺寸驗證，蓮花 `top` 分別為 66 / 64 / 72px，均完整可見且容器可正常捲動。

**修法**：

```css
.welcome-screen {
  min-height: 100%;      /* 原為 height: 100% */
  padding: 24px 16px;
  box-sizing: border-box;
  justify-content: center;   /* 保留，內容較矮時仍置中 */
}
```

改為 `min-height` 後，容器高度隨內容成長，溢出交給父層 `.content` 的 `overflow-y: auto` 處理；內容較矮時置中效果完全不變。

**防護措施**：`tests/test-welcome-overflow.test.js`（4 項）斷言 `.welcome-screen` 不得使用 `height: 100%`、必須使用 `min-height: 100%`、保留置中，並確認安裝卡片位於 `#welcomeScreen` 內以隨首頁一起捲動。測試的失敗訊息直接寫明後果，避免後人以「看起來比較簡潔」為由改回固定高度。

> ⚠️ 同類陷阱：任何 `display: flex` + 固定高度 + `justify-content: center` 且內容可能超出的容器，都有相同的「頂端不可及」問題。此類容器應改用 `min-height`，或改用 `justify-content: safe center`（需留意瀏覽器支援度）。

### 16.5 觸控、動態、陰影與字級的全站規範（v5.3.x）

2026-12-01 依 20 條 UX／動畫原則檢查後（#356、#357–#366）定下的全站規則，新元件請照用：

- **觸控 44×44**（`style.css` §T，只在 `@media (pointer: coarse)`）：手機、平板上每個可點目標至少 44×44，桌機滑鼠版面不變。外觀要小的鈕（色點、小圓鈕、科判展開鈕）用透明的 `::after` 擴大點擊區。虛擬捲動的列高要跟著改：`app.js` `TOC_ROW_H`、`kepan-sidebar.js` `ROW_HEIGHT` 在觸控裝置是 44。只有 ≤340px 的極窄手機，朗讀列幾顆鈕維持 40。測試 `tests/test-touch-targets.test.js`。
- **減少動態**（§RM）：系統開「減少動態」時全站動畫與轉場直接到終點；JS 捲動一律用 `smoothBehavior()`（減少動態時回 `'auto'`）。
- **緩動曲線**（`:root`）：進場 `--ease-out`、退場 `--ease-in`、狀態切換（hover、顏色）`--ease-std`；退場用 `animateOut()`／`cancelLeave()`（app.js DOM Helpers）。
- **右上角的選單**（安住一境、朗讀、使用者選單）：一律在自己的按鈕下方 12px、右邊對齊按鈕，放不下才往回推（離畫面邊至少 8px）；寬 360px、圓角 14px，開著時按鈕同一種底色。位置由 `placeUnder(btn, panel)`（app.js DOM Helpers）寫入 `--menu-top`／`--menu-right`。新的右上角選單也照這樣做。
- **陰影四級**（§2b）：`--elev-1`～`--elev-4`（小元件／卡片與下拉／選單與浮動面板／對話框）。淺色主題多疊一層近距離暗影；深色主題（夜藍、苔夜、Gruvbox）加一圈亮邊，浮層底色稍微提亮。帶顏色的光暈、內陰影、側欄抽屜側影不在四級內。
- **字級階梯**：介面字級收斂到 12／14／16／18（手機最小字見 §24b），零碎的 13、15 等由測試擋下。
- **圖示**：帳號選單、偏好設定分頁、辭典面板的表情符號改成同一套線條 SVG（`tests/test-staging-icons.test.js`）；標題列辭典鈕是「辭」字。主題色票下方寫名稱（52×44）。後台與卡片的圖示位置由 `ui-icons.js` 把 emoji 換成線條 SVG：新加的 emoji 要一起補進 `EMOJI_TO_ICON`（`tests/test-ui-icons.test.js` 會檢查；🪷 是品牌標誌，保留）。

---

## 17. PWA 安裝引導（v3.10.1）

讓使用者知道可以把站台「加到手機桌面」。設計原則是**不在第一次造訪就打擾**，且任何提示都必須有禮貌的退出方式。

### 17.1 顯示時機

同時滿足以下條件才會出現首頁安裝卡片：

| 條件 | 判斷依據 |
| :--- | :--- |
| 不是獨立視窗模式 | `isStandaloneMode()`：`matchMedia('(display-mode: standalone)')` 或 `navigator.standalone === true` |
| 尚未安裝 | `localStorage` 無 `mdWebview-install-done` |
| 未被暫時婉拒 | 距上次「以後再說」超過 3 天（`mdWebview-install-dismissed`，常數 `INSTALL_SNOOZE_DAYS`） |
| 已建立使用意圖 | `recentFiles.length >= 2` **或** 存在 `LAST_READ_PROGRESS.filePath` |

「已建立使用意圖」是核心門檻：讀過至少兩篇、或至少有一篇讀到一半，才代表這人真的在用，此時建議安裝才有意義。

**靜默期為何是 3 天**

`INSTALL_SNOOZE_DAYS = 3` 是產品決策，集中宣告於 `app.js` 的 §17 區塊開頭；`isInstallSnoozed()` 與測試皆引用此常數，避免天數散落多處失去同步。

原本定為 30 天，但那對多數讀者等同「永遠不會再看到」，安裝率被壓得過低。3 天大致涵蓋一次連續閱讀的節奏，過了就換個時機再提一次；若使用者仍不需要，第二次婉拒後態度已明確，此時再拉長也無意義。

### 17.2 平台分流

| 平台 | 行為 |
| :--- | :--- |
| Chromium（Android／桌機） | 攔截 `beforeinstallprompt` 存入 `_deferredInstallPrompt`，按下安裝時呼叫 `prompt()` |
| iOS／iPadOS | Safari 不支援 `beforeinstallprompt`，改顯示三步驟圖文教學 Modal |
| 已安裝 | 所有提示永久停用，設定入口也一併隱藏 |

iPadOS 的判定需特別處理：其 UA 與 macOS Safari 相同，因此額外檢查 `navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1`。

### 17.3 三個入口

1. **首頁卡片**：`#installCard`，位於 `#welcomeScreen` 內，隨首頁一起捲動。
2. **圖文教學 Modal**：`#installGuideOverlay`，三個步驟各帶行內 SVG 圖示。
3. **設定常駐入口**：`#installSettingsSection`（偏好設定「備份與管理」分頁），永久保留，讓改變主意的使用者隨時找得到。

### 17.4 兩個實作陷阱

**`.install-card[hidden]` 需要 `!important`**

`.install-card` 使用 `display: flex`，會覆蓋 `[hidden]` 的預設 `display: none`。因此必須明寫：

```css
.install-card[hidden] { display: none !important; }
```

**文案避開技術術語**

使用者不需要知道「PWA」、「Service Worker」、「離線快取」。卡片只說「加到手機桌面，點一下就能讀」。

### 17.5 測試

`tests/test-pwa-install-prompt.test.js`（23 項）涵蓋：卡片與 Modal 結構、三步驟與行內 SVG（禁止外部 `<img src=>`）、`hidden` 預設值、「以後再說」寫入 3 天（並鎖住 `INSTALL_SNOOZE_DAYS === 3`）、iPadOS 判定、iOS 走教學 Modal、Chromium 攔截 `beforeinstallprompt`、`appinstalled` 事件、`setupInstallPrompt()` 於 `init()` 內被呼叫、`goHome()` 觸發卡片、`.install-card[hidden]` 的 `!important`、`prefers-reduced-motion` 支援。


---

## 18. 為何 app.js / server.js 不做模組化重構

> **本章是 v3.10.4 的決策記錄，保留原量測數字作為當初判斷的依據**（當時 `app.js` 11,296 行、`server.js` 5,640 行、246／86 個函式）。
> 現況已不同：`app.js` **18,349 行、605 個函式**，`server.js` **6,539 行、121 個頂層函式**，`lib/` 也從 10 個長到 **31 個模組**——但模組化的做法是「把**新功能**寫進 `lib/`」，不去拆舊的兩個大檔，所以本章結論仍然成立。

v3.10.4 曾完整評估「把過長的 `app.js`（11,300 行）與 `server.js`（5,600 行）分段抽成 `lib/` 模組」。結論是**不建議**，原因如下，記錄於此以免日後重複評估。

### 18.1 量測結果

以作用域分析逐函式計算對全域狀態的依賴（已排除 `fs`/`path`/`os`/`http` 等原生模組）：

| 檔案 | 行數 | 頂層函式 | 頂層綁定 | ≥40 行函式的平均全域依賴 |
| :--- | ---: | ---: | ---: | ---: |
| `app.js` | 11,296 | 246 | 66 | —（單一閉包，無法分割） |
| `server.js` | 5,640 | 86 | 231 | **6.0 個** |

### 18.2 app.js：結構上不可分割

`app.js` 是**單一 IIFE**，246 個函式共用同一個閉包，包含 `state`、`storage`、`$`、`showToast`、`escHtml`、`apiFetch` 等 66 個頂層變數。要抽出任何區塊，必須把這些依賴逐一參數化——等同重寫整個檔案。

| 候選區塊 | 行數 | 實際耦合 |
| :--- | ---: | :--- |
| §21 Admin Panel | 2,419 | `state`×40、`showToast`×37、`escHtml`×35、`storage`×12 |
| §6.5 Media Lightbox | 354 | `state`×79（跨 26 個欄位）、`showToast`×17 |
| §6 Markdown Viewer | 1,748 | 虛擬化引擎，與 §8 TOC、§9 搜尋共用節點 |

此外，`lib/` 是**後端專用慣例**（10 個模組全部 `module.exports`），瀏覽器端無法 `require()`。前端唯一可行的跨檔模式是像 `i18n/search-variants.js` 那樣掛 `window`，但會引入全域命名衝突與載入順序依賴。

**替代方案**：`app.js` 於 v3.10.4 修正了失真的區塊標記（見 §9.1 與下表），使 11,300 行的檔案可正確導覽，而不必承擔重寫風險。

### 18.3 server.js：沒有低耦合的大型區塊

原本的評估假設可抽出 4 個大區塊（約 3,038 行）。實際量測後全數推翻：

| 原目標 | 原估依賴 | 實際依賴 | 判定 |
| :--- | ---: | ---: | :--- |
| `getSystemHardwareStats` | 1 | **24** | 是聚合器，非獨立模組 |
| `buildSearchIndexAsync` | 3 | **16** | 與索引狀態深度綁定 |
| `listenWithFallback` | 1 | **16** | 依賴啟動期設定 |
| `handleAnalyticsExport` | 3 | **20** | 依賴 analytics 全套狀態 |
| `getSectionIndex` | 2 | **11** | 依賴三層快取狀態 |

`getSystemHardwareStats` 是最典型的例子：它讀取 `searchIndex`、`dictIndex`、`httpMetrics`、`sessions`、`searchMetrics`、`sectionIndexMetrics`、`workerPool` 等約 20 個全域狀態並組成單一回應物件。抽到 `lib/` 需注入全部依賴，反而比留在原處更難維護。

真正無狀態的只有 4 個小工具函式（`getDockerMemoryLimit`、`getDirSizeAsync`、`getCpuUsagePct`、`isDockerContainer`），合計 76 行、佔 1.4%，抽取收益不足以合理化改動。

### 18.4 已完成的替代改善

既然「搬程式碼」不可行，改為修正**失真的區塊標記**（純註解，零行為變更）：

| 檔案 | 問題 | 修正 |
| :--- | :--- | :--- |
| `app.js` | §6.5 標記涵蓋 1,668 行，但燈箱程式碼僅 354 行；其後 1,327 行是 `setupEventListeners()` | 將事件綁定獨立為 §20，§6.5 縮回 354 行 |
| `app.js` | §21 單一標題涵蓋 2,419 行、44 個函式 | 細分為 §21.1–§21.6 六個子群並建立索引 |
| `app.js` | 頂部索引缺 §6.5、§16.5、§18.5 | 補齊並標註非遞增順序 |
| `server.js` | §19 標記涵蓋 557 行，但硬體程式碼僅 291 行；其後是 8 個 admin handlers | 拆為 §19（工具）、§19 (續)（聚合器）、§19.5（admin 維護） |
| `server.js` | §12 標記僅 18 行（只有狀態常數），函式本體在 500 行之後 | 標記為「狀態與常數」，並在函式本體處補 `§12 (續)` |

修正後，兩個檔案的所有區塊標記**與實際內容一致**，且 `git diff` 確認零程式碼變更、406 項測試全數通過。

### 18.5 若日後仍需縮短檔案

唯一可行路徑是**架構級重構**：把 20 多個全域狀態收進單一 `AppContext` 物件，再按功能切分模組。代價是改動幾乎整個 `server.js`、13 個 server 測試需重寫、風險集中於全站唯一入口。建議在有大規模功能變更時一併進行，而非單獨為「縮短檔案」而做。

---

## 19. 使用者帳號（v3.12.6）

線上網站（`MDW_DEPLOY_TARGET=web`）才有帳號；單機模式不開資料庫，維持本機免登入。

### 19.1 資料與 session

- 帳號存在 `users.db`（預設與 `config.json` 同目錄，`USERS_DB_PATH` 可改），用 Node 內建 `node:sqlite`，不加依賴。結構版本記在 `PRAGMA user_version`，遷移只加不減，所以退回舊映像仍能啟動。
- 密碼用 scrypt（N=2^17, r=8, p=1）存成 `$scrypt$ln=17,r=8,p=1$salt$hash`。舊 `config.json` 管理員的 PBKDF2 憑證在第一次登入時搬進 `users` 表並改存 scrypt；`config.json` 的 `admin` 欄位保留一個版本以便退版。
- Session token 放 HttpOnly cookie，資料庫只存 SHA-256。一般使用者 30 天、管理員 7 天沒使用才過期，每 5 分鐘最多寫一次 `last_seen_at`。登入、重設密碼、改密碼都會換新 token 或登出其他裝置。
- `X-Admin-Token` 標頭仍可帶 session token（`/api/admin/login` 的回應附 token），給命令列工具與測試用；帶標頭的請求不會被跨站偽造，沿用寬鬆同源規則。瀏覽器一律走 cookie，會改資料的 cookie 請求必須通過嚴格同源檢查並使用 JSON。

### 19.1.1 登入只有一個入口（2026-12-22）

選單與登入框都只有「登入」，沒有另外的「註冊」按鈕。`account-ui.js` 先送 `POST /api/auth/lookup`，依 `next` 走下一步：

| `next` | 情況 | 畫面 |
| :--- | :--- | :--- |
| `password` | 有帳號 | 同一張卡片出現密碼欄 |
| `register` | 沒有這個 Email | `guideToRegister()`：換到「建立帳號」，Email 帶過去。沒有要勾的條款、邀請碼與 Turnstile 時直接寄確認信，否則只問缺的那幾樣 |
| `verify` | 建過帳號、還沒按確認信（還沒有密碼） | `guideToConfirmMail()`：重寄確認信，不問密碼 |
| `google` | Gmail（後台有開 Google）沒有帳號或還沒確認，或只綁 Google 的帳號 | `guideToGoogle()`：帶去 Google；邀請制的新讀者先填邀請碼 |
| `closed`／`not_found` | 暫停註冊／帳號名稱找不到 | 在卡片上說明 |

確認信的連結打開「設定密碼」（Email 只給看），密碼只在這裡設定一次。前端打開卡片不到 2 秒就要寄信時，`antiBotFields()` 會等滿再送，免得被伺服器當成機器人而沒有寄。流程測試：`tests/test-single-login-entry.test.js`（假 DOM 接真伺服器，不需瀏覽器）。

### 19.2 防濫用

| 項目 | 規則 |
| :--- | :--- |
| 登入 | 同一「帳號＋來源 IP」連續失敗 5 次後鎖 1、2、4… 分鐘（最多 15）；同一 IP 15 分鐘 20 次失敗暫停；設定 Turnstile 時失敗 3 次後要人機驗證 |
| 登入（分散式） | 同一帳號不分來源 15 分鐘內累計 25 次失敗要求 Turnstile，100 次暫停該帳號密碼登入；別人亂試只會鎖到他自己的 IP，鎖不到本人。失敗日誌只記帳號編號，不記輸入的帳號欄 |
| 敏感操作 | 改登入 Email、綁定／解除第三方登入、刪帳號都要「10 分鐘內重新驗證過」（登入本身算一次）；前端 `withReauth()` 遇到 `REAUTH_REQUIRED` 會先跳驗證視窗再重試，綁定前以 `GET /api/me/reauth` 先確認 |
| 信箱列舉 | 註冊、忘記密碼、重寄驗證信對「有／沒有這個信箱」回應文字相同，且一律不等寄信完成就回覆（背景寄信）。例外是登入框的 `POST /api/auth/lookup`：站長 2026-12-08 同意它說出有沒有帳號，換取新讀者直接被帶去建立帳號，另有每 IP 限速 |
| 信件連結 | 每種用途保留最新 3 封未使用連結（改 Email 只留 1 封）；限速寄不出去時不建新連結；重設密碼成功後其餘重設連結一起作廢 |
| 密碼規則 | 8–256 字元（`lib/password.js`）；擋最常見密碼與純連號／重複字元；管理員（含首次建立、改密碼、重設）至少 12 字元 |
| 管理員 session | 一般「沒用 7 天才過期」，另加絕對上限 30 天（`ADMIN_ABSOLUTE_MS`），到了要重新登入；一般使用者沒有絕對上限 |
| 註冊 | 隱藏欄位、填表少於 2 秒、Turnstile、每 IP 每小時 3 次、全站每小時上限（後台可調）、拒絕的信箱網域 |
| 寄信 | 每個信箱每小時 3 封、每 IP 每小時 10 封；回應一律相同，不洩露帳號是否存在 |

### 19.3 條款頁面

寄信（`MAIL_PROVIDER`、`MAIL_API_KEY`、`MAIL_FROM`）與 Turnstile（`TURNSTILE_SITE_KEY`、`TURNSTILE_SECRET_KEY`）的值由 `lib/integrations.js` 提供：環境變數有值就用環境變數（後台顯示為鎖定），否則用後台網頁填寫、存在 `app_settings` 的 `integrations.*`。金鑰類以 AES-256-GCM 加密，金鑰檔是資料庫旁的 `secrets.key`（600，第一次儲存時產生；記憶體資料庫用行程內金鑰）；解不開時視為未設定並提示重填。API 只回傳末四碼。

第三方登入（`lib/oauth.js`）的金鑰也走同一套：Google（Client ID、secret）、Facebook（App ID、secret）、Apple（Services ID、Team ID、Key ID、私鑰）各欄位由 `integrations.get()` 取值（環境變數優先；Apple 私鑰另可用 `APPLE_PRIVATE_KEY_PATH` 指到檔案，優先順序為 環境變數內容 → 網頁設定 → 檔案）。每家另有開關 `oauth.<provider>.enabled`（沒設定過視為開啟，與舊行為一致）；登入畫面與入口只認「金鑰齊全且開關開著」（`oauth.isEnabled()`）。`POST /api/admin/auth-providers/settings` 先驗欄位格式（Google Client ID 結尾、Facebook App ID 純數字、Apple Team／Key ID 10 碼、私鑰必須是 EC 私鑰），再用「假授權碼換 token」向服務商確認金鑰（Google／Apple 回 `invalid_client` 拒絕儲存、`invalid_grant` 通過、`redirect_uri_mismatch` 提醒回調網址沒登記；Facebook 用 client_credentials），不會消耗任何真實登入；若會讓目前這位沒有密碼的管理員失去所有登入方式就拒絕（`WOULD_LOCK_OUT`）。`POST /api/admin/auth-providers/check` 用已存的金鑰再確認一次。

後台「🔑 帳號系統」的「開站設定」列出六步：對外網址、連接 Resend、寄測試信、設定 Turnstile、實際通過一次 Turnstile、開啟第三方登入（後兩步與 Turnstile 兩步是選用；`setupProgress()`，前三步是開放註冊的必要條件，未完成時分頁上亮紅點；第一次建立管理員後直接打開這個分頁）。`POST /api/admin/mail/settings` 先用 `GET https://api.resend.com/domains` 驗金鑰（200＝完整權限並比對寄件網域狀態、401 `restricted_api_key`＝只能寄信、其他 401／403＝拒絕儲存）；`POST /api/admin/turnstile/settings` 先送假 token 給 siteverify 驗 secret（`invalid-input-secret` 拒絕儲存）。兩者都要 10 分鐘內重新驗證過身分，連不上外部服務時照存並提醒。`POST /api/admin/turnstile/verify` 讓管理員在後台實際完成一次 Turnstile，伺服器以目前的金鑰驗證並比對網域。寄信卡片另有寄件網域的 DNS 檢查（`GET /api/admin/mail/dns`）：必要的是 DKIM（`resend._domainkey` TXT）與「寄信授權」（`send` 子網域有指向 `*.rmta.net` 的 CNAME，或舊版的 `v=spf1 include:amazonses.com` TXT，兩種都認），DMARC 選用。Resend 只開寄信時沒有 MX，所以不檢查 MX；有 `send` 的 CNAME 但缺 `rsend` 時只提醒。金鑰有完整權限時另外顯示 Resend 自己回報的網域驗證狀態，寄信專用金鑰查不到就只看 DNS。

使用者的帳號設定畫面不提供「下載帳號資料」與「刪除帳號」按鈕（v3.12.9 移除）；要刪除帳號或取得資料的人，透過隱私權政策裡寫的聯絡方式提出，由管理員在後台「使用者」刪除。`GET /api/me/export` 與 `DELETE /api/me` 仍保留在伺服器端。

隱私權政策與使用條款的文字存在資料庫的 `app_settings`（不放在程式碼），由後台「🔑 帳號系統」編輯，發布在 `/privacy` 與 `/terms`。勾選「重大變更」時，已註冊者下次登入要重新同意。

### 19.4 尚未包含（下一階段）

- **偏好設定的跨裝置同步**：書籤、閱讀歷程與劃重點已可同步（`/api/me/sync`，見 §14b／§17b），但主題、字級、版寬等偏好仍只存在本機 `localStorage`。
- **Apple 刪除帳號時的 token 撤銷**：Google／Facebook 已實作 revoke，Apple 的 `revoke` 端點未接。
- **劃重點的瀏覽器限制**：§17b 用 CSS Custom Highlight API，Safari 17.2 以前與部分舊版瀏覽器不支援，該情況下改以底線樣式退化顯示。


### 19.5 活躍使用者統計（v5.2.7，#333）

- **資料**：`users.db` v6 遷移新增 `user_activity(user_id, hour)`（每位使用者每小時一列，`hour`＝Unix 毫秒 ÷ 1 小時），`INSERT OR IGNORE`。寫入時機：登入成功與 session 續期（`lib/session.js` 呼叫 `db.recordActivity()`，同一小時只留一列）。遷移時從 session、最近登入、閱讀歷程、書籤、劃重點、偏好、早安圖紀錄回填，所以升級當下就有歷史。保留 400 天，刪帳號時一併刪除。
- **API**：`GET /api/admin/users/activity?days=14`（管理員，`lib/accounts.js` → `db.activityStats({ tz, days })`）：過去 24 小時／7 天／30 天的活躍人數（日活躍、週活躍、月活躍，各附前一段比較與其中的管理員人數）、使用者總數，以及最近 N 天每日活躍人數。切日用報表信的時區（預設 `Asia/Taipei`）。
- **畫面**：後台「使用者」卡片頂端四格數字（日活躍、週活躍、月活躍、黏著度＝日活躍 ÷ 月活躍）＋14 天長條圖，淺色／暗色、手機、iPad 版面都有。只算登入的使用者；訪客的人數看「數據分析」的獨立訪客 IP。
- **名單**（#341、#344）：`GET /api/admin/users/activity/list?window=day|week|month&limit=&offset=`（`db.listActiveUsers()`，最近 24／168／720 小時，只列 `status='active'`，每頁最多 200）分別列出日／週／月活躍的帳號。日期切法用 `lib/time-buckets.js` 的 `dateKey`／`validTz`。
- **期間一致**（#342）：每日圖改用 `lib/time-buckets.js`，與網站流量、朗讀統計同一套切日（有日光節約的時區不會漏掉 23 小時那天）。

### 後台區塊狀態燈與收合（v3.12.7）

後台每張 `.config-card[data-card]` 的標題前有一顆狀態燈（`.status-light`：綠 ok、黃 warn、紅 bad、灰 off＝沒有需要監控的狀態），標題旁有一行簡短說明（同時是燈的 tooltip），最右側有展開／收合箭頭，收合狀態存在 `localStorage['mdwebview.adminCollapsed']`。`enhanceAdminCards()` 補上這些元素；燈號由 `setAdminCardLight(key, level, text, part)` 設定，同一張卡片有多個 `part` 時取最嚴重的（例如「帳號資料庫與備份」同時看資料庫與備份）。「系統設定／搜尋優化」兩個分頁的燈從表單欄位即時計算（`refreshAdminConfigLights()`），「使用者」「帳號系統」兩個分頁的燈在各區塊載入或儲存後依 API 回傳的真實狀態更新。新增區塊時在 `index.html` 的 `.config-card` 加 `data-card="key"`，再於對應的載入函式呼叫 `setAdminCardLight`。

### 成功／錯誤訊息的主題色（v3.12.8）

每個主題都定義 `--success`、`--success-bg`、`--danger`、`--danger-bg`。`.form-success`、`.form-error`、`.diagnose-result`、`.setup-result.error`、`.danger-btn`、`.logout-btn` 都改用這組變數：訊息本文一律是 `--text-primary`，綠／紅只用在邊框、左側色條、圖示與短字，所以淺色、深色、禪意（米色）主題都看得清楚。註冊、重寄驗證信、忘記密碼送出後，登入卡片會整張換成 `#accountAuthDone`：寄到哪個信箱、接下來三個步驟、沒收到怎麼辦，以及「知道了／重寄驗證信／回到登入」。後台產生的邀請碼顯示在 `.invite-new`，大字等寬，附「複製」按鈕。

### 右上角整合選單（v3.12.10）

原本右上角的「繁／简」、帳號、齒輪三顆按鈕合成一顆 `#userMenuBtn`，右上角只剩搜尋、辭典（有啟用時）與這顆選單。按鈕外觀：已登入顯示名字首字（`.signed-in`），網頁版未登入顯示人形，單機版或帳號系統不可用時顯示齒輪（`.no-accounts`）。點開 `#userMenuPanel`：帳號狀態（未登入有「登入／註冊」，登入後顯示名字、Email 與「管理員」標籤）、繁體／简体、五個主題色塊、偏好設定、我的帳號、後台系統設定（管理員；單機版顯示為「系統設定」）、登出。`updateUserMenu()` 在登入狀態或部署模式改變時更新選單，任何時候呼叫都安全；繁簡與主題分別由 `updateUserMenuScript()`、`updateUserMenuTheme()` 跟 `applyDisplayScript`／`applyTheme` 同步。Esc、點選單外面會關閉，上下鍵在項目間移動。舊的「管理員登入」視窗（`#adminLoginOverlay`）已移除：所有登入都走 `#accountAuthOverlay`；後台逾期或還原資料庫後呼叫 `openLoginOverlay()`，會以 `afterLogin: 'admin'` 開帳號登入，管理員登入後直接回到後台。`/api/admin/login` 仍保留給命令列工具。

### 偏好設定的「我的帳號」「意見回饋」分頁（v5.21.11）

兩者原本是選單裡的獨立項目、各開一個視窗，現在是偏好設定（`#userSettingsOverlay`）的第五、六個分頁：`#pane-account`（`account-ui.js` `showAccountPane()`）、`#pane-feedback`（`feedback-ui.js` `showPane()`）。選單只留「偏好設定」。

- 開啟與切換在 `settings-tabs.js`：`openUserSettingsOverlay(tab)` 可指定分頁，不指定就停在上次那一頁；切到某頁時呼叫 app.js 傳進來的 `onShow[tab]`。
- 分頁鈕在 `updateUserMenu()` 依有沒有帳號功能顯示（單機模式隱藏）；沒登入時分頁裡是登入鈕，從「意見回饋」登入後會回到該分頁（`afterLogin: 'feedback'`）。
- **站長回覆**（2026-12-30）：後台「讀者回饋」可回覆（`feedback.reply`，migration v15；存回覆就算已處理）。讀者在同一個分頁看到自己送過的 50 則與回覆；沒看過的則數放在 `/api/me` 的 `feedbackReplies`，登入後提示一次、分頁上有記號（`feedback-ui.js` 的 `onAccount`），打開分頁就算看過。不寄信。
- 在「意見回饋」分頁時底部的「完成」收起，避免寫完按到它以為已送出；寫到一半換頁或關掉視窗，內容還在。
- 重新驗證、登入視窗疊在偏好設定上時，Esc 只關最上層（`global-keys.js` `onEscape`）。

### 書籤與歷程抽屜（v3.12.12）

右上角選單多了字級列（`#userMenuFontDec`／`#userMenuFontSize`／`#userMenuFontInc`，走 `applyFontSize()`，調整時選單不關）與「書籤與歷程」（`#userMenuLibraryBtn`，右側顯示書籤數）。點了打開右側抽屜 `#libraryDrawer`（寬 `min(400px, 100vw)`，≤520px 全寬，z-index 960，遮罩 `#libraryScrim` 955）。抽屜有兩個分頁：

- **書籤**：依資料夾分組（辭典條目歸「辭典」，根目錄檔案歸「根目錄」），資料夾可收合；可切換「最新加入／名稱 A→Z」排序；每筆有刪除鈕，刪除後同步側欄書籤清單。每筆同樣顯示閱讀進度條與右側百分比（v4.2.1 起與「歷程」一致）。
- **歷程**：依「今天／昨天／更早」分組，每筆顯示閱讀進度條與百分比；頂端「繼續閱讀」按鈕呼叫 `restoreReadProgress(true)` 回到上次位置。

兩個分頁共用同一組進度呈現 helper（v4.2.1）：`libraryProgressPct(item)` 把 `pct` 收斂成 0–100 的整數（缺值、`null`、`NaN`、字串一律回 `null`，不誤顯示 0%），`libraryProgressBarHtml(pct)` 產生 `<span class="library-bar"><i style="width:N%"></i></span>`。抽成共用函式是因為進度會經 `library-sync.js` 跨裝置同步，伺服器只做粗粒度驗證，回來的值可能越界（例如 130）或帶小數（37.4），兩邊各自拼字串就會一邊把進度條畫出容器、一邊顯示「37.4%」。書籤頁原本把進度塞在「加入於 … · 讀到 37%」的副標題裡，遇到沒有 `time` 的舊書籤就完全看不到進度，現在一律走進度條；舊書籤沒有自己的 `pct` 時仍借用對應歷程的進度。

兩個分頁共用頂端的篩選框（比對標題與路徑）。目前分頁、排序、收合的資料夾存在 `mdWebview-user-library`。`addRecentFile()` 會記 `ts`，並保留舊的 `pct`、`line`；`saveReadProgress()` 透過 `updateRecentProgress()` 寫入目前檔案的進度。舊紀錄沒有 `ts`，會放在「更早」且不顯示百分比。Esc、點遮罩或關閉鈕會關抽屜，Tab 鍵只在抽屜內循環；側欄書籤或最近清單改變時，若抽屜開著會一起重畫。

### 書籤與歷程同步（v4.1.0）

> v4.1.3：書籤也記閱讀進度（`pct`、`line`，資料庫遷移 v3 於 `bookmarks` 加 `position`、`line`），隨同步送出；從書籤開啟時跳回該行。舊書籤沒有進度時借用歷程的進度。

登入後，書籤與歷程（最近 20 筆）會跨裝置、跨瀏覽器同步。localStorage 仍是第一手資料，離線照常使用；沒登入或單機模式不同步。

- **規則**（`library-sync.js`，瀏覽器與伺服器共用的純函式）：每筆以路徑為 key，帶毫秒時間戳；同一路徑時間戳大者勝（last-write-wins），刪除留墓碑（保留 90 天）。合併可交換、可重送。未來時間戳最多截到伺服器時間 +60 秒。
- **伺服器**：`POST /api/me/sync`（`lib/library-store.js`）。body `{cursor, bookmarks[], history[]}`，回傳 `cursor` 之後的異動。每次寫入取得該使用者遞增的 `seq`（`bookmarks`、`read_progress` 表，migration v2），所以拉取不受裝置時鐘影響。限制：請求本文 1 MB、每種資料每次 500 筆、每帳號 2000 筆書籤、保留最近 200 筆歷程、總列數（含刪除墓碑）書籤 4000、歷程 400，超過的新列不收（回傳 `rejected`）、每使用者每分鐘 60 次（超過回 429 + `Retry-After`）。需要登入與同源；同源 + JSON 的 `sendBeacon` 可用。
- **瀏覽器**（`app.js` §14b）：所有本機異動都經 `persistLibrary('b'|'h')`，與快照比對後記入待送出（`mdWebview-sync-meta`：`uid`、`cursor`、墓碑、待送出清單）。異動後 4 秒節流送出；分頁隱藏／`pagehide` 用 `sendBeacon`（不行就 `keepalive` fetch）；回到前景、`online`、每 90 秒拉取；其他分頁改了 localStorage 時由 `storage` 事件重讀並重畫。localStorage 不可用（Safari 私密模式）時 meta 暫存在記憶體。
- **第一次登入**：把這台裝置原有的資料全部標記為待送出，與帳號合併，不會遺失。同一台電腦換另一個帳號登入時，上一個帳號留在本機的資料會被清掉，不會併進新帳號。
- **登出**：先送出待同步異動，成功才清掉本機書籤與歷程；送不出去（離線）就保留本機資料。
- **跨裝置繼續閱讀**：同步後若歷程第一筆比本機的上次閱讀新，「繼續閱讀」改用那一筆（以行號定位）。
- **依行首文字重新定位**（v5.3.0，#373）：書籤除了行號，另記讀到那一行開頭約 16 字與前後文（先去掉標點與空白），存在既有的 `bookmarks.anchor` 欄位隨同步送出（不需資料庫遷移）。從書籤／繼續讀開啟時，若行號仍是書籤記的那個，就用 `highlights.js` `resolveReadingLine()` 在目前經文重新找：增刪行、換新標點版、斷行不同都能回到原處，文字小改容許近似比對，找不到沿用舊行號（`app.js` `readingAnchorForLine()`）。大檔（分段載入）與簡體顯示時不記、不重新定位。舊書籤下次閱讀時自動補上。測試 `tests/test-bookmark-reading-anchor.test.js`。
- 偏好設定（主題、字級等）目前不同步。

### 每一篇的進度同步（2026-12-23）

歷程只留最近的紀錄，總目錄、資料夾總覽與入門次第靠 `read-map.js` 的每篇進度；登入後這份也跟著帳號走。

- **瀏覽器**：`read-map.js` 記錄與合併，`read-map-sync.js` 收送。每筆 `{p, l, t, d}`，`d` 是還沒送上帳號。閱讀時每 60 秒最多送一次、只送有變動的篇；離開頁面用 `sendBeacon` 補送；登入、回到前景與每 5 分鐘拉取。同一瀏覽器的多個分頁寫入前先合併，不互相蓋掉。
- **合併**（`join()`，瀏覽器與伺服器共用）：位置以較新的為準；任一台讀完就算讀完。
- **伺服器**：`lib/read-map-store.js`，資料表 `read_map`（migration v10，一人一篇一列，每人 5000 篇，超過刪最舊的）與 `read_map_state`（異動序號）。每次最多收 500 筆、回 1000 筆，每人每分鐘 60 次。游標與書籤同步分開，舊版前端才不會跳過這份資料。
- **換帳號、登出**：規則同書籤。第一次登入把本機原有進度送上去；換另一個帳號時清掉本機的；登出前送完才清，送不出去就留著。
- 清除歷程不會清掉每篇進度。`/api/me/export` 包含 `readMap`，刪除帳號時一併刪除。
- 測試 `tests/test-read-map-sync.test.js`。

### 選字彈窗（v4.10.0）

選取經文後出現的小選單（`app.js` `setupSelectionPopup`，樣式在 `style.css` §27 與「選字彈窗的色點」）。

- **桌機**：一列，每個按鈕上圖示、下文字：「劃線」四色點｜複製、辭典、搜尋、分享｜更多。選單在選取上方，放不下才放下方。
- **觸控**（`.touch`）：放在選取下方（避開系統原生選單），上排「劃線」色點，下排五個按鈕（複製、辭典、搜尋、分享、更多），按鈕至少 40px 高。
- **更多**：複製（附出處）、在本篇中尋找。預設桌機往上、觸控往下展開，空間不夠就換邊。
- **複製**：複製畫面上的字（簡體顯示時就是簡體）。**附出處**打開「引用複製」面板（見下節）。
- **分享**（v4.12.1 起）：直接複製帶行號的連結 `?file=…&line=N`（不叫系統分享面板），並把網址列與畫面定位到那一行；提示「已複製第 N 行分享連結」。原先放在「更多」的「複製本行連結」併入這顆按鈕。
- **在本篇中尋找**：打開 Cmd+F 同一個頁內搜尋框並帶入選取文字（去掉頭尾標點），大檔走 `/api/search-file`（v4.10.1 起辭典檔 `dict:` 也支援，之前辭典頁頁內搜尋一律 404），所以三個入口比對方法一致。
- 點已劃線處時，同一個彈窗只留色點、複製、取消劃線。點彈窗內按鈕不會重新計算選取（`mouseup` 忽略彈窗內目標），Esc 關閉。

### 引用複製（cite-copy.js、lib/cbeta-cite.js）

選字「更多 → 複製（附出處）」打開的面板，選項與格式照 CBETA 線上閱讀的「引用複製」：經名前／後、校勘、品名、標點、段落、書目格式／行首資訊、校勘一行／分行，另加「附本站連結」。選項存 `localStorage` 的 `mdWebview-cite-options`。

- 經藏檔沒有頁欄行與校勘，所以 `POST /api/cite`（`{ path, line, text, pre }`）由伺服器向 CBETA API（`cbdata.dila.edu.tw/stable/juans`）取該卷 HTML，去掉標點後比對出起訖行與範圍內的校勘。**只送經號與卷號**，不送讀者選的字。
- 卷由檔案裡的「卷第N」標示推定，前後各看幾卷（最多 6 卷）；重複的句子用前後文 40 字分辨。
- 快取在 `INDEX_DIR/cbeta-cache`（30 天，最多 3000 卷，可隨時刪）；CBETA 連不上時用舊檔，再沒有就只寫冊數與經號。版次（如 2026.R3）取自 cbetaonline，一天查一次。
- 檔名開頭不是 CBETA 經號的檔案，出處是「《篇名》〈小標題〉…(第 N 行)」。
- 限速：每個來源每分鐘 40 次，全站每分鐘向 CBETA 最多 90 次。正式站要能連到上述兩個主機。
- 心智圖的「複製（附出處）」維持原格式。

### 劃重點（v4.6.0）

選取經文後，選字彈窗最前面有四個色點（朱、黃、綠、藍），點一下就在字下畫一條有色細線（「朱筆底線」樣式）。點已劃線的地方，同一個彈窗換成「改色／複製／取消劃線」。

- **隸屬書籤**：劃線一定掛在書籤下。劃線時檔案還不是書籤就自動加入；移除書籤（或清除全部書籤）會先確認，再一併刪除其下劃線。抽屜「書籤」分頁的每本書籤下有可收折的「N 處劃線」清單（展開狀態存在 `mdWebview-user-library` 的 `hlOpen`），可開啟到原處（短暫標底色）、複製、刪除；篩選框也比對劃線文字。
- **畫法**：CSS Custom Highlight API（`CSS.highlights` + `::highlight(mdw-hl-r|y|g|b)`，`app.js` §17b `paintHighlights`），不改動 DOM，所以不影響繁簡轉換、虛擬捲動、頁內搜尋。`#markdownBody` 的 MutationObserver 在內文重畫、載入新段落、繁簡改寫時重新定位（去抖 150ms）。不支援的瀏覽器（Safari < 17.2、Firefox < 140）劃線仍會存下，只是看不到底線。
- **定位**（`highlights.js`，瀏覽器與伺服器共用的純函式）：每處記 `line`（起始行）、`off`（行內位移）、`q`（原文，簡體顯示時取繁體原文；上限 500 字）、`pre`／`suf`（前後文各 24 字）、`c`（顏色）。文字索引是 `#markdownBody` 所有文字節點依序接起來的原文，行號取自 `.line-anchor[data-line]`。找回順序：全篇相同文字（以前後文吻合度與離原位置距離挑一處）→ 原位置前後 2500 字內近似比對（容許約 1/4 字不同）→ 以前後文夾出中間那段 → 找不到。
- **經文改版**：找到新位置就更新 `line`／`off`／`q`（會同步）；找不到就標「找不到原處」（只存本機 `mdWebview-highlights-lost`，不同步、不刪資料），內文上方出現提示列，抽屜裡該劃線標紅。大檔（虛擬捲動）只判斷已載入段落範圍內的劃線；簡體顯示時只畫線，不改寫資料也不判定遺失（被切開的文字節點可能只剩簡體）。
- **檔案搬移／刪除**：主樹載入後（`reconcileMovedLibraryFiles`），書籤或劃線指向的檔案不在了，先找同檔名、再找同經號（如 T0251），恰好一個候選就把書籤與劃線一起搬過去；找不到就保留，抽屜顯示「此文件已不在文庫」，劃線仍可展開、複製、刪除。
- **同步**：同書籤的規則，本機異動走 `persistLibrary('l')`（以 id 為 key，墓碑 `tl`、待送出 `dl`）。`POST /api/me/sync` 多一個 `highlights[]`（每次最多 200 筆，每帳號 5000 處）；資料庫遷移 v4 新增 `highlights` 表（`user_id, id, path, data(JSON), updated_at, deleted_at, seq`）。`/api/me/export` 與偏好設定匯出入都包含劃線。

### 紀錄寫篇名與所在科（2026-12-20，UI/UX 報告第 3 項）

- 打開一篇時 `rememberDocTitle()`（library-lists.js）把 frontmatter `title` 記成歷程與書籤的 `fileName`（不動 `ts`，下次同步一起帶上）；書架、書籤與歷程、今日複習因此寫「《瑜伽師地論》本地分（卷一．Tape 10）」而不是檔名。手機書架清單寫完整篇名（最多兩行）。
- `section-label.js`（`window.MdwSectionLabel`）從畫面上的標題（`.line-anchor[data-line]`）找某行所在的科或小標題，科判階梯取最後一段（「辰一 顯色」）。本篇筆記卡片寫所在科（行號在 title）；畫劃線時 `rememberAll()` 把每處劃線的所在科記在 localStorage `mdw-section-where-v1`（只在本機、不同步，最多 3000 筆），今日複習卡與搜尋頁「我的筆記」用它，沒記到照舊寫行號。測試 `tests/test-section-label.test.js`。

### 每日經句：換一句與早安圖（v4.13.0）

- 首頁經句下 `#homeVerseShuffle`「換一句」（`/api/daily-verse/random`，只換自己畫面）與 `#homeVerseShare`「分享早安圖」。畫面上這句存在 `state._homeVerseCurrent`；換一句或分享連結指定的句子放 `state._homeVerseOverride`，優先於伺服器時段挑的那句。經句代號 `home.verseId()` = `verseKey` 的 SHA-1 前 10 碼，清單順序變了也不變。
- 繪圖程式 `share-card.js`（UMD，前後端共用，只用兩邊都有的 Canvas 2D API；字距、直書標點自己畫）。版型 A 晨光留白／B 沉浸全幅（依圖片下半部亮度調漸層深淺）／C 經籤直書／I 晨鐘大字／J 象牙拱門／N 上圖下文／P 左右分割／Q 三段式（N、P、Q 圖片不蓋半透明、字區獨立，Q 問候為英文、Dancing Script 手寫體，字檔隨程式附在 vendor/fonts/，不靠網路下載）（I、J 用 900 粗體，Docker 建置時一併下載；紙紋、金粉、蓮瓣等質感工具在 share-card.js）；尺寸 portrait 1080×1350、og 1200×630。
- 問候語開關（v4.18.3，分享面板）：時間問候（預設，依傳送者本機時間）／法安／自在／吉祥（不分時間）。「時間問候」模式的分享連結不帶問候，預覽圖用「吉祥」，避免跨時區的收件人看到傳送者的早安／晚安；其餘三種會帶 `g=`。
- 伺服器 `lib/share-card-server.js`：`@napi-rs/canvas` 延遲載入（失敗 = 不能畫，`/api/share-card.jpg` 回 503，前端改用 `share-card.js` 在瀏覽器畫）；字型從 `SHARE_CARD_FONT_DIR`、`config.json` 旁 `fonts/`、程式目錄 `fonts/`（Docker 建置時下載 Noto Serif TC 500/700）註冊；圖庫 `pic-card/`（`PIC_CARD_DIR`）遞迴掃 jpg/png/webp（只收真檔案；heic／avif／gif 等格式、symlink、超過 8 層的資料夾不收，記在 `skipped`），每分鐘最多重掃一次（`listPics(env, { force: true })` 立刻重掃）；後台「推薦閱讀 → 每日經文 → 早安圖圖庫明細」用 `describePics()` 列每張圖的大小、寬高（讀檔頭，不解碼）、修改時間與可用與否（`problem`：empty／too-large／outside／header…），由新到舊，「重新掃描」按鈕；挑圖 = `mix32(hash32(id|日期)) % 張數`（FNV-1a 再過 MurmurHash3 的 fmix32 打散；單用 FNV-1a 取餘數，固定的一批經句 × 連續日期會讓某些圖固定偏多偏少約 ±3.5%）；每張機率一樣，新增的圖最多一分鐘後進清單、機率 1/(N+1)；`tools/sim-pic-pick.js` 模擬挑圖並印每張圖的次數（`tests/test-share-card-pic-pick.test.js` 同一批函式當回歸測試）。解碼圖快取 8 張、成品 JPEG 記憶體快取 80 張；同一張背景圖同時多個請求只解碼一次（`imagePending`，v4.23.0）。v4.24.0：畫圖搬到工作執行緒 `lib/share-card-render-worker.js`（單一執行緒，閒置時 `unref()`；死掉下一張自動重開，連續 3 次失敗或 `SHARE_CARD_WORKER=0` 改在主執行緒畫；字型是行程共用的 GlobalFonts，主執行緒註冊即可），解碼／縮圖／畫圖本身在 `lib/share-card-draw.js`（工作執行緒和主執行緒備援共用）。磁碟快取在 `cacheDir()` = `SHARE_CARD_CACHE_DIR` 或 `INDEX_DIR/share-card`：`bg/` 是大背景圖縮成剛好蓋滿 1620×2025 的 JPEG q90（`bgVariantSize()`，檔名 = 原圖路徑＋mtime＋大小的雜湊），`out/` 是成品 JPEG（檔名 = share-card.js 內容與字型的雜湊＋全部參數的雜湊，所以改版型後自動失效），上限 `SHARE_CARD_CACHE_MB`（預設 200），超過時依 mtime 刪到 80%（讀到時會 touch）。`render()` 依序：記憶體 → 同一張正在畫 → 磁碟 → 畫；`timing.cache` = hit／shared／disk／miss，Server-Timing 另有 `read`、`thread`。
- 分享連結 `/?verse=<id>&d=&g=&l=`：`handleVerseShareLink()` 照常回首頁，但 og/twitter 標籤換成這句與 `/api/share-card.jpg?size=og`；前端 `applyVerseLinkFromUrl()` 顯示那句後把參數清掉。
- 分享面板 `#shareCardOverlay`：桌機三張並排點選，兩側 ‹ › 箭頭（`#shareCardPrev`／`#shareCardNext`，v4.18.2）、滑鼠滾輪與左右鍵換上一個／下一個版型（`stepShareLayout()`），手機底部抽屜 scroll-snap 左右滑；「傳到 LINE」用 `navigator.share({ files })`（電腦改下載），另有存圖片、複製圖片、「複製連結」（`/?verse=<id>…`，貼到 LINE 由 og:image 出橫式預覽卡）。面板（v4.23.0）只載 `size=preview` 小預覽：選中的那張先載，其餘依離選中版型的距離、同時 2 張（`SHARE_PREVIEW_PARALLEL`），換到還沒載的版型會排到最前（`bumpSharePreview()`）；全尺寸只預取選中的那一張，分享、存圖片、複製圖片一律用全尺寸。選的版型記在 `mdWebview-share-card-layout`（v4.13.1 起拿掉「只傳圖片／圖片＋連結」切換，不再有 `-mode`）。

### 早安圖 QR 碼（v4.18.0）

- 分享面板「附 QR 碼」開關（`#shareCardQr`，本機 `mdWebview-share-card-qr`，**預設不附**）。打開時直式卡片多一個 QR 小籤，連回原文；og 連結預覽圖永遠不畫（預覽本身就能點）。
- 直式輸出放大 1.5 倍：`ShareCard.PIXEL_SIZES.portrait = 1620×2025`，版面座標仍是 `SIZES` 的 1080×1350，`draw()` 依畫布寬度 `ctx.scale()`。圖庫的圖最好放大到 2 倍以上（例如 2688×1792）才不糊。
- QR 小籤與 A 版「吉祥」印同大（版面 64 = 實際 96 px），米色不透明底、深色格子、無字；格子以實際像素整數畫（`drawQrBadge()` 先 `setTransform(1,0,0,1,0,0)`），25×25 格時每格 3 px。位置：A 吉祥印右邊；B、I、J 右下；C、P 左下；N 右側跨在圖文交界；Q 右上角（取代紅色短線）。
- 產生器：`vendor/qrcode/qrcode.js`（qrcode-generator 2.0.4，MIT）。伺服器由 `share-card.js` `require`；瀏覽器只有自己畫（伺服器不能畫）又要附 QR 時才 `loadQrLib()` 動態載入。容錯 M。
- 網址（`lib/share-qr.js qrUrl()`）：`HTTPS://<主機>/V<經句代號前 7 碼><版型>`、`…/Q<選句代號前 7 碼><版型>`，協定與主機名大寫，整串大寫英數 → QR 英數模式，`mbt.mahabodhi.co` 為 25×25。主機取後台「網站網址」（`siteUrl`），沒設就用當下的網址。
- 轉址 `handleShareQrRedirect()`：每日經句在合併後的經句清單用代號開頭比對；有經文路徑就在那一篇找行號，沒填就用出處經名找同名的經（`candidateFiles()`，最多 6 篇），結果快取 10 分鐘；找不到轉 `/?verse=<id>`。選句用 `getShareQuoteByPrefix()`，隱藏或不存在回首頁。一律 302、`no-store`。記 `ShareCard` 事件 `qrScan`（後台動作表、日報／週報「掃 QR 進站」）。
- `/api/share-card.jpg` 與 `/meta` 多 `qr=1` 參數；meta 回 `qrUrl` 給瀏覽器備援繪圖。

### 選字製作早安圖（v4.17.0）

- 登入的讀者選字 → 選字彈窗「⋯ 更多」第一項「製作早安圖」（`#selectionCardBtn`）。只在有帳號系統的網站顯示（`accountsEnabled()`；單機模式沒有）；沒登入標「登入後可用」，點了開登入框，登入成功（`authUi.afterLogin = 'quoteCard'`）接著做；選取超過 60 字變灰並標字數。
- `POST /api/share-card/quote`（登入、同源、JSON）：`lib/share-quotes.js extractQuote()` 到原檔行號附近（前 3 後 40 行，找不到再找全文）比對，只比字（`\p{L}\p{N}`）、簡繁字組 fold；**卡片文字取自原檔**（去 Markdown 記號、註腳、引號，帶一個句末標點），不是前端送的字串。上限 60 字（八款版型實測 60 字內都排得下）。同一人同一篇同一段字拿回同一個代號；每人每小時 30、每天 200（管理員不限）。
- 資料表 `share_quotes`（users.db v5）：id（10 位十六進位）、user_id（刪帳號時設 NULL，已分享的連結照常可用）、path、line、text、source（檔名去經號）、text_key、created_at、hidden_at。
- 公開網址只帶代號：`/api/share-card.jpg?q=`、`/api/share-card/meta?q=`、分享連結 `/?file=<經文>&line=<行>&quote=<id>&d=&g=&l=`（`handleQuoteShareLink()` 換 og；讀者直接看到那一行）。沒有任何網址能畫出任意文字。後台隱藏後圖片、meta、預覽都失效，也不能再建立同一段。
- 卡片頁尾「站名 · 經文選句」（`share-card.js` `label`，只收「每日經句／經文選句」）；`fitText()` 縮到最小字級還放不下時截斷補「…」。
- 面板沿用 `openShareCard(subject)`，標題「用這段經文做早安圖」；事件帶 `quote` 不帶 `verse`。統計鍵 `qev:<事件>`（選句佔多少）與 `quote:<id>`（分享出去的選句排行）；後台「🌅 早安圖分享」下方「讀者選字製作的早安圖」清單（可隱藏／恢復），日報／週報「讀者選字製作」。

### 早安圖記錄與統計（v4.15.0）

- 事件寫成 tag `ShareCard` 的日誌，`entry.share = { ev, layout?, verse?, pic?, stage? }`（`Logger` 的 `extra.share`，只留認得的欄位）。定義、彙整與經句代號換經文都在 `lib/share-stats.js`。
- 前端 `sendShareEvent()` → `POST /api/share-card/event`：`open` 打開面板、`line`（系統分享選單成功）、`lineFile`（電腦版改存檔）、`save`、`copyImage`、`copyLink`、`shuffle` 換一句、`error`（`stage` = preview／line／save／copyImage／shuffle）。`og`、`visit` 前端不能送（400）。背景圖由伺服器依經句＋日期 `pickPic()` 算，不收前端的值。
- 伺服器自記：`visit` = 有人打開 `/?verse=` 分享連結（爬蟲照 `isBotEntry` 排除）；`og` = `/api/share-card.jpg?size=og` 被抓（多半是 LINE／FB 預覽機器人：照算早安圖，但不算請求數與訪客 IP，`isShareServerEntry()`）；`error` stage render／meta／verse。面板內直式預覽不記（每次打開面板都會自動畫 5 張）。舊的 ShareCard ERROR 日誌（沒有 share）算一次 render 失敗。
- 聚合：每筆事件換成鍵 `ev:<事件>`；分享出去的動作（line、lineFile、save、copyImage、copyLink）另加 `layout:`、`verse:`、`pic:`；失敗加 `err:<stage>`。存在 `analytics-aggregates.json` 每日摘要與 lifetime 的 `share` 映射（舊檔沒有也能正規化，不需升 `ANALYTICS_STORE_VERSION`），歸檔舊日誌時一樣以單日最大值冪等合併。
- 趨勢圖（v4.16.4）：`shareCard.trend` 與 `dailyTrend` 同格（1d = 小時，其餘 = 日；7 天以前的日子用每日摘要，以 UTC 日計），每格 open／sends／visit／og 與各分享方式；`shareCard.hours` = 原始日誌（最多 7 天）依時區分 0–23 時的 open／sends（allTime 為 null）。後台 `renderShareCharts()` 以共用 `renderInteractiveChart()`（v4.19.1，與全站流量趨勢圖同畫風與互動）畫三張圖：打開／分享出去／進站折線、幾點打開與分享長條、分享方式堆疊長條。報表信 `chart id = share`：日報 = 昨天 24 小時長條，週報 = 7 天折線；這段期間沒有早安圖資料就不畫、不附圖。
- 顯示：`/api/admin/analytics` 多一個 `shareCard` 摘要（events、sends、sendRate = 分享出去／打開面板、layouts、verses 附經文、pics、errors）；後台流量統計「🌅 早安圖分享」區塊；CSV 匯出 `[早安圖分享]`；日報／週報「🌅 早安圖」（與前期比較、版型、經句與背景圖 Top 5）。

### 每日／每週報表信（v4.3.0）

後台「📬 報表」分頁設定，透過「🔑 帳號系統」的 Resend 寄出（`lib/reports.js`）。

- **期間**：以設定的時區（預設 `Asia/Taipei`）切日。日報 = 昨天 00:00–24:00，與前一天比較；週報 = 到昨天為止的 7 天，與再前 7 天比較。預設日報每天 08:00、週報每週一 08:00 寄出，收件人留白時寄給所有有 Email 的啟用中管理員。
- **內容**：流量（閱讀、獨立訪客 IP、請求、熱門文章 Top 10、請求最多的 IP）、關鍵字（熱門搜尋 Top 15 與前期數字、「新」標記、上升最多、查無結果、檔名篩選次數、辭典搜尋與查閱）、使用者（總數、新註冊名單、登入人數與方式、活躍會員、閱讀同步、最常閱讀的會員、安全與帳號異動事件、14／28 天新註冊與登入趨勢）。
- **資料來源**：流量讀 `logs/access-*.jsonl`（保留 7 天，可算到小時）；原始日誌已刪除的日子改用 `analytics-aggregates.json` 的每日摘要，以 UTC 日整天計入並在信中標示「概估」。搜尋「查無結果」靠日誌訊息的 `-> 0 matches`；`[tree-filter]` 是側欄檔名篩選，另外計數、不進關鍵字排行。使用者資料讀 `users.db`。
- **圖表**：`lib/report-chart.js` 產生場景（矩形、折線、多邊形、圓點、數字文字），`toSvg()` 給後台預覽，`toPng()` 自己點陣化（3×3 超取樣反鋸齒、內建筆畫數字字型、`zlib` 壓縮）給信件以 `cid:` 內嵌（Resend `attachments[].content_id`），因為 Gmail、Outlook 不顯示 SVG。中文標題與圖例都放在信件 HTML，不進圖片；排行榜是 HTML 表格長條，所有信箱都看得到。
- **排程**：`reports.start()`（`accounts.init()` 內呼叫，測試環境不啟動）每 5 分鐘檢查 `dueReports()`。寄出前先把期別寫進 `app_settings` 的 `reports.lastSent.<kind>`，重啟不重寄、失敗也不自動重試（避免每 5 分鐘寄一次），可在後台手動補寄。第一次啟動時把當期記為已寄，不會一上線就補寄舊報表。最近 30 筆寄送紀錄存在 `reports.history`。
- **API**（管理員）：`GET /api/admin/reports`（設定、收件人、下次寄送、紀錄）、`POST /api/admin/reports/settings`、`GET /api/admin/reports/preview?kind=daily|weekly`（回傳 `{subject, html}`，圖用 SVG data URI，後台以 sandbox iframe 的 `srcdoc` 顯示）、`POST /api/admin/reports/send`（`{kind, to?}`；`to` 有值時只寄這個地址當測試）。

---

## 20. 科判側欄（v4.20.0）

長老講記把科判寫在標題裡（`## 甲一、本地分（分二科）  乙一、略辨地名（分二科）  丙一、徵`），《瑜伽師地論》本地分深達四十層，Markdown 的 h1～h6 與「本頁大綱」都表達不了。講記所在資料夾若是科判系列，側欄的「大綱」分頁換成「科判」。

- **判定與抽取**（`lib/kepan.js`）：只看同一層的 `.md`（子資料夾如「卷分QA」不算），有「總目錄」就依其中連結排序，否則自然排序。抽出的科數少於 `MIN_NODES`（30）就不算科判系列，避免一般文章的「甲、乙」被誤判。層級依字序判斷；字序有重複用字（「辰」在地支與千字文都有），原文也有誤植（「巳」寫成「己」、「已」），所以以「編號能否接續上一科」決定層級，接不上時就近接續並記入 `problems`。本地分 504 篇講記抽出約 23,400 科，約 0.1 秒。
- **傳輸**（`/api/kepan`）：每科一個陣列 `[父, 層級字號, 科名, 披尋記頁, 檔案索引, 原檔行號]`，`heads[檔案索引] = [[行號, 該行最深的科], …]`。行號與 `/api/render` 的 `data-line` 錨點相同（含 frontmatter），前端依此對應捲動位置。
- **側欄規則**（`kepan-sidebar.js`，「錨定版」）：樹不在閱讀時換根；一次只看一「地」（丙層），跨地才換並短暫提示「已進入…」，選單選第一項（整棵樹，v4.27.5 起固定寫「全文（不分組）」）則不自動換；地標列的進度只寫百分比。只沿目前閱讀位置那條主幹展開，其餘自動收起（使用者手動打開或收起的會保留）。前 5 層每層縮 14px，更深每層 3px，四十層仍留得下科名。可展開的科是帶框的 ＋／− 按鈕，末端科是書頁圖示。
- **快速搜尋**（v4.21.0）：下拉選單下方的搜尋框，在整個科判系列裡找科判字（「丙一」）或科名（去空白與標點後比對，空白分隔的多個關鍵字須全部符合）。結果暫時取代樹，每筆附所屬的地、上一層科與層數；目前所在那一地的結果排前，科判字完全相同的排最前，最多列 200 筆。↑↓ 選、Enter 前往（預設第一筆）、Esc 清除；注音等輸入法選字中（`compositionstart`～`compositionend`、`keyCode 229`）不搜尋也不跳轉。點選後清除搜尋、回到樹並把該科所在主幹展開（解除使用者收起的上層），同時打開講記捲到該科。純函式 `normalizeQuery()`、`searchNodes()`。
- **閱讀框**：頂端固定地標列（卷、《披尋記》頁、層數、全論位置；v4.27.2 起不再另列粗體的目前「地」，完整路徑已含該科）與從根到末端科的完整路徑（每層附「第幾／共幾科」）；底部前一科／後一科依科判順序跨卷換檔。講記中一行多層的科判標題改繪成由淺到深的階梯，行號錨點節點原封保留。
- **接線**：`generateTOC()` 開頭呼叫 `MdwKepan.onDocumentRendered(state.currentFile)`；`goHome()` 呼叫 `onDocumentClosed()`；跨卷跳轉用 `window.mdwOpenFile(path, line)`。換檔期間舊文件的捲動事件不算數，載入後由側欄自己再捲到目標行一次（標題改繪會改變高度）。
- **讓開地標列**（v4.21.1）：地標列是 `position: sticky` 且會換行、隨所在的科變高，跳轉一律扣掉它的實際高度。側欄點科、前後科用 `jumpScrollTop()`（先 `setHere()` 重繪列再量高）；`app.js` 的 `safeScrollToElement()`、`scrollToLine()`、`scrollToLineVirtual()` 用 `stickyTopInset()`，搜尋跳行後列才換高度時由 `ResizeObserver` 再對齊一次（1.5 秒內、使用者未動手）。捲動定位判定線 `spyLine()` 取本篇最高列高 + 28px，不隨列高來回跳。測試：`tests/test-kepan-jump-offset.test.js`。
- **地標列外觀**（v4.21.2）：底色 `--bg-secondary`、下緣 `--border` 實線加柔影（`--shadow-color`），和正文分開；陰影不佔版面高度，跳轉偏移照舊讀實際高度。
- **前一科／後一科**（v4.22.0）：`#kepanNav` 沿用辭典前一條／後一條的浮動膠囊（`.entry-nav` / `.entry-nav-btn`，置中固定於底部），中間不寫目前科名，兩顆按鈕直接寫前後科的「科判字 科名」，長名以刪節號截斷，完整科名在 `title`；首科、末科按鈕停用並寫「已是第一科／已是最後一科」。正文底部留 88px 免遮住。純函式 `navTargets()`、`navLabel()`。
- **膠囊捲動時淡出**（2026-12-20 學習者 UX 第一批）：`#kepanNav` 捲動時加 `is-quiet`（透明、不可點），停下 `NAV_QUIET_MS` 600ms 後回來；膠囊內有焦點不淡出。觸控時前後科鈕與地標列路徑點擊區 44px（路徑容器上下墊 10px，`::after` 擴大不被 overflow 裁掉）。測試 `tests/test-learner-ux-batch1.test.js`。
- **手機地標列收成一行**（2026-12-20，UI/UX 報告第 1 項）：（只跟著讀者自己的觸控或滾輪捲動；點科名、搜尋跳轉的平滑捲動中途不收合，否則補寫 scrollTop 會打斷捲動、停在半路，2026-12-22 修）≤768px 往下捲超過 `COMPACT_TOP_PX` 時 `#kepanBar` 加 `is-compact`，只留目前的科與「第 N／M 科」；往上捲 24px 以上、回到頁頂或點一下就展開。地標列是 sticky、在版面裡，高度一變正文會跟著移，所以黏在頂端時把高度差補回 `scrollTop`（`COMPACT_LOCK_MS` 內的捲動事件不算讀者捲動）。同一項：檔首手寫的「← 前一篇 · 目錄 · 後一篇 →」由 reader-footer.js 標 `doc-manual-nav-head`，手機收起；頁頂路徑與日期在 600px 以下併成一格。測試 `tests/test-learner-phone-reading.test.js`。
- **多講輪與合輯**（v4.25.0）：同一部經論講過多次時，各輪各自一棵樹（`groupFiles()`、`buildFolder()`）。講記 frontmatter `round: "1996 法雲寺"` 決定分組（同一輪寫同一值；沒寫 round 的各自一組）；總目錄 frontmatter `kepan:` 為 `true`（一定是科判系列，每棵樹只要 `MIN_NODES_FORCED` 5 科）、`false`（不顯示科判）、`per-file`（多場講學的合輯，每篇一棵樹，彼此不連結），沒寫就自動判定（≥ 30 科）；單篇 `kepan: false` 不算（例：講義原文）。單篇 `kepan: true`（v4.27.15）則相反：**這一篇一定要有科判**，門檻降到 `MIN_NODES_SINGLE` 1 科（有標題就成立），不受科數限制；判定在 `buildFolder()` 逐棵樹做（`g.names.some(...)`），所以同 `round` 的講記任一篇宣告就整棵承認（對讀者而言那是同一部講記），但不會波及其他輪、也不會突破總目錄的 `kepan: false`（那條在更前面就 `return` 了）。都沒寫 round 時整個資料夾一棵樹（舊行為），總目錄頁顯示第一輪的樹。單篇講記常從中間某層講起（如丙一），上面幾層以虛擬根補齊，不記成誤植。`/api/kepan` 回傳該檔所屬那棵樹，另加 `key`（資料夾＃講輪）、`round`、`rounds`（[{label, file, n}]，兩輪以上才有）、`roundIndex`、`alt`、`scopeDepth`、`chapters`。
- **另講對照**（`linkRounds()`）：兩輪「從根到該科的科名」相同就是同一科；各輪開頭分法常不同，所以另用「上一科＋本科」短鍵，在兩輪都只出現一次時也算。比對前去掉括號補充、「分N科」與句尾科數（「序分(分二科)」＝「序分二」）。`alt[本輪科] = [[輪次, 檔名, 行號, 該輪科], …]`。前端（`altFor()`、`roundTarget()`）在地標列顯示「另講」（本科沒有就用最近有對照的上層科），側欄上方有講輪切換鈕（`#kepanRounds`），切換時有對照就到那一科、否則到該輪開頭；前後科、搜尋、範圍選單都只在本輪。
- **章節式標題**（`parseChapterHeading()`、`buildChapterTree()`）：「第一章／第一節／第一項／甲、／一、」依位階建樹（攝論 1996 年講記），一組講記裡章節標題 ≥ 5 且多於甲乙科判時採用；範圍層級 `pickScopeDepth()` 取最淺而至少 4 科的一層（本地分仍是丙層、攝論 1996 是章），章節標題不改繪階梯。
- **講次選單**（v4.27.0；v4.27.1 介面改稱「講次」、拿掉自動摘要，`describeRounds()`）：講次不再是一排「年份＋地點」膠囊，而是以「講的內容」分組的下拉選單（`#kepanRoundPick` → `#kepanRoundMenu`）。每次的 `topic` 取自篇名（`topicOfTitle()` 去書名前綴、句尾括號、Tape 編號；一到三篇列篇名，四篇以上整部連講用書名，v4.27.4；「．問答」附篇不另列）。兩次對得上的科占小的一次一半以上且大小相差不到四倍，或篇名範圍相同（v4.27.3 起不論各次是否全同，如金剛經三次科判分法不同仍併為一組），併為「同一內容 N 講」一組（`payload.roundGroups` [{topic, rounds}]），同組才以年份地點區分，各列科數與篇數。使用者不要自動內容摘要；frontmatter `round_note` 可手寫一行說明。
- **審計第一批**（v4.27.7）：≥1 MB 講記走虛擬捲動時也接上科判（`tryOpenVirtualFile()` 呼叫 `onDocumentRendered`，新掛片段經 `onChunkMounted` 改繪標題；定位用 `window.mdwVirtualTopLine`／`mdwScrollToLine`）。地標列路徑預設只留最後幾層（`pathKeep()`：手機 2、桌機 3），前面收成「⋯ 上 N 層」可展開，偏好存 `mdw-kepan-path-open`。範圍選單依上層分組（`scopeOptions()`，`<optgroup>`）。測試 `tests/test-kepan-ux-batch1.test.js`。
- **審計第二批**（v4.27.8）：同一部經裡沒有科判標題的篇，`buildFolder()` 給 `{ none, dir, title, others }`，`/api/kepan` 以 `{ kepan: null, nearby }` 回傳；側欄 `setTabMode('none')` 同時留「大綱」「科判」分頁，科判分頁列出本經有科判的講次（`#kepanNone`）。範圍不再叫「地」（搜尋「目前範圍內 N」、選單提示「切換科判範圍」）。講次按鈕 `roundPickerLabel()`：一段內容一行「講次 … 共 N 講」，多段內容分「內容」「講次」兩行。測試 `tests/test-kepan-ux-batch2.test.js`。
- **審計第三批**（v4.27.9）：第一次讀到某部科判系列時從「檔案」分頁自動換到「科判」（`mdw-kepan-seen`，搜尋分頁不搶）；觸控時＋／−可按範圍放大；樹頂一次性操作提示（`#kepanHint`，`mdw-kepan-hint-done`）；「另講」改「其他講次：」，樹上有對照的科加小點；顯示時以 `shortTitle()` 拿掉「(分N科)」；拿掉側欄重複的「科判」標題；開檔後第一次定位不提示「已進入」；鍵盤 `[` `]` 前一科／後一科；搜尋結果層數改小字。進度仍只寫百分比（師父先前決定），滑過說明是全部幾科中的位置。測試 `tests/test-kepan-ux-batch3.test.js`。
- **全集資料夾**（v5.3.x，#379）：沒有總目錄設定、也沒有 `round` 的資料夾（`11-近代/演培法師` 49 部書、太虛、印順、韓清淨…），`splitWorks()` 依序切成「作品」：CBETA 檔頭（全集＋No.，`cbetaWorkId()`）不同，或這篇第一個「甲」科與目前作品衝突（甲N 已存在且科名不同、或已有更後面的甲）就另起一部；跨卷接續仍算同一部。每部 ≥ 5 科就成樹（整個資料夾合計仍要 ≥ 30 科），`key`＝`資料夾#檔名`、`title`＝該書篇名、沒有 `rounds`；沒有科判的書回 `null`（不再給「本經其他講次」）。`splitGlued()` 把黏在同一行、沒有空白的多層科判（`甲一 序分乙一 通序丙一 敘事由`）拆開，只在每段都像科判、層級逐段加深、切點不在括號（夾註）裡時才拆。科名去掉前導全形空白。`/api/kepan` 格式不變。測試 `tests/test-kepan-collection.test.js`；用整個真實語料比對修正前後，74 個科判資料夾中 59 個完全相同、15 個全是改善（演培法師 1 棵 695 問題 → 17 棵共 8 問題）。
- **搜尋框旁的按鈕**（#384）：科判分頁搜尋框右邊「心智圖」「?」兩顆鈕，桌機 40×40、觸控 44×44、間距 8px；輸入框與 ✕ 清除鈕包在 `.kepan-search-field` 裡（✕ 不再壓到心智圖鈕）。搜尋提示是「搜尋科名、科判字」，完整例子（如 丙一）在 title 與說明卡。測試 `tests/test-kepan-sidebar-buttons.test.js`。
- **整頁心智圖**：見 §20.1。
- **測試**：`tests/test-kepan.test.js`（抽取規則、資料夾快取、`/api/kepan` 端對端、側欄純函式、接線靜態檢查）、`tests/test-kepan-rounds.test.js`（講輪分組、kepan 開關、另講對照、章節式標題、前端講輪函式）。

### 20.1 整頁心智圖（科判與大綱，v5.3.x，#378、#381、#383）

`kepan-mindmap.js`（`window.MdwMindmap`）。上半部是純函式（`node --test` 直接 require），下半部是瀏覽器接線。科判、大綱兩種來源共用同一套（`M.src = 'kepan' | 'outline'`）。

- **入口**：科判分頁搜尋框旁的心智圖鈕、閱讀框地標列的「心智圖」、大綱分頁標頭的「心智圖」鈕（`#tocMindmapBtn`，至少兩個標題才出現），都用 `data-mm-open`（可帶 `data-mm-src`）；鍵盤 <kbd>M</kbd>（有科判優先開科判，沒有就開大綱）。全螢幕對話框。
- **資料**：科判＝側欄已載入的樹（`MdwKepan._state`）；大綱＝大綱分頁的 h1–h6（一般檔取 DOM 標題行號，大檔取段落索引；app.js `window.mdwOutline`、事件 `mdw:outline-ready`、`mdw:outline-here`）。開頭唯一的 `# 篇名` 當根。都不另外存檔。
- **範圍**：預設 3 層（手機 2 層）＋目前閱讀路徑；一次最多畫 `MAX_VISIBLE` 800 科；超過 `BIG_TREE` 3,000 科的樹從目前所在那一段開始；麵包屑「聚焦此科」。節點是 HTML、連線是 SVG，`layout()` 非遞迴（5,000 層鏈不爆堆疊）。
- **數字科號**（2026-12-22）：科號寫成 `3-4-1-2` 的科判常深過六層，較深的科在檔案裡是自成一段的粗體 `**3-4-1-1　科名**（段號 25）`。`numbered-outline.js` 把它們補進大綱：這篇要有帶連字號科號的 `#` 標題，粗體的科號要接在目前還沒結束的上層之下（所以「科判總覽」的粗體清單不會變成第二棵樹），層級＝上層＋1、不限六層。一般檔由 `fromDom()` 讀畫面，伺服器用 `fromLines()` 讀原檔，兩邊同一份規則；大檔由 `/api/section-index` 的 `numbered.heads` 附上。`#` 用完、深淺幾層都停在 `#####` 的科也依科號分上下層。`**3-1-2｜段號 12**` 是段號標籤，不是科（寫成 `###### 3-1-2｜段號 12` 時是大綱裡的一節，掛在所屬的科底下；標了 `**經**` 的段落才算經文）：`lib/numbered-passages.js` 把一科底下每個段號的經文都放進末端科（兩節以上每節開頭寫「段號 N」），註、論等以粗體字頭或引言開頭的段落歸解釋。這種科判（`payload.full`）的末端科預設顯示全文，不收成三行。測試：`tests/test-numbered-outline.test.js`。
- **末端經文**：`/api/kepan/sutra`（`lib/kepan.js sutraAt()`：`>` 引言 → 連續粗體行 → 標題下第一段，遇標題停；`>` 前面先有附註或說明時的判斷見 `lib/kepan-passages.js`），畫到才抓，每批 `SUTRA_BATCH` 120 科。科判預設全文、大綱預設收成前三行，框內鈕切換。
- **操作**：單擊選取，動作列「閱讀此科／聚焦此科／朗讀此科／分享」（大綱用「節」）；雙擊有子科者展開收起、末端科直接閱讀；展開收起後「這一科＋子科」整塊置中。滑過或鍵盤移動時突顯根到該科的路徑（不放大）。導覽「上一科／下一科」（<kbd>[</kbd> <kbd>]</kbd>）依閱讀順序走、每步置中。圖大於畫面時有縮圖（可點可拖）。另有「文字大綱」巢狀清單給螢幕閱讀器。
- **朗讀**（#381，取代原本的讀過標記）：「朗讀此科」從這一科讀到閱讀順序上下一科之前（app.js `window.mdwTts` 的 `speakRange`，沿用 `stopLine`；下一科在別檔就讀到本篇結尾，別檔的科會先開檔）。正在讀的科有 🔊 與外框並自動置中，讀者拖動、縮放後 `FOLLOW_IDLE_MS` 8 秒內不搶畫面；工具列「朗讀中：科名／暫停／停止」（手機是圖上方浮條），狀態由 `mdw:tts-state` 事件推送。朗讀統計的啟動方式多一個 `mindmap`。舊的讀過紀錄 `mdw-kepan-read-v1`、`mdw-outline-read-v1` 啟動時清掉。
- **縮放**（#383）：圖右側直立一組 ＋／比例／−（`#mmZoom`，貼右緣垂直置中），以畫面中心縮放，每次 ×`ZOOM_STEP` 1.25，跨過 100% 先停在 100%，範圍 `ZOOM_MIN` 0.2–`ZOOM_MAX` 2.5（與 Ctrl＋滾輪、雙指相同）；比例鈕回 100%；鍵盤 + ／ = ／ - ／ 0（搜尋框內不作用）。純函式 `zoomStep()`。
- **解釋開關**：工具列「解釋」（大綱心智圖叫「整節」），預設關，偏好 `mdw-mindmap-v1` 的 `exp`／`oexp`。打開後末端科的文字區（`.mm-sut`）裡經文 `.mm-s` 下面多一段 `.mm-x`：`/api/kepan/sutra?explain=1&ends=…`，`ends` 與 `lines` 一一對應，是同篇下一科的行號（前端 `nextLines()`，0＝檔尾）；`lib/kepan.js explainAt()` 跳過經文那一段（`sutraSpan()`，與 `sutraAt()` 共用）、略過「第 N 講」等非科判標題、表格與程式碼框，最多 `EXPLAIN_MAX` 600 字。折疊時只留經文；經文關、解釋開時折疊的是解釋。外框 class：`mm-nosut`（藏經文）、`mm-explain`、`mm-notext`（兩者都關，末端科收窄）。
- **第二批修正（2026-12-02）**：①換資料（`adopt()`）時清掉依 id 快取的節點 `M.els`、連線、選取、動作列——原本從科判講記換到只有大綱的文章，同一個 id 沿用上一部的框（v5.4.1 仍重現，render 中途出錯，動作列停在上一部的科）；②滑過時 `.is-sel`／`.is-here`／`.is-speak` 的框不再被 hover 陰影蓋掉；③文字區量起來不超過三行（直排量寬度）加 `.is-short`、不顯示折疊鈕（經文與解釋都看得到時一定留著）；④顏色每一層都分色：純函式 `colorIndex()`＝父色＋兄弟序號（第一個子科沿用父色），六色循環；⑤Esc：說明卡、手機「⋯」、搜尋框有字依序先收，否則離開；焦點不在心智圖裡也由 document 接住，焦點回到打開前。
- **空白處雙擊縮放**：在畫布空白處雙擊（手機雙點）以點的位置為中心放大兩格（`tapZoom()`＝`zoomStep` 兩次，約 ×1.56），Shift＋雙擊縮小；到上下限出現「已放到最大／已縮到最小」。判斷在畫布的 `click`（滑鼠與觸控同一條路，不靠 `dblclick`）：兩下相隔 `TAP2_MS` 350ms、相距 `TAP2_PX` 24px 內（純函式 `isEmptyDoubleTap()`），拖曳後放開（`moved`）或雙指（`multi`）都不算一下。畫布 `touch-action: none`，瀏覽器不會把整頁放大；減少動態時不滑動。科上的雙擊仍是展開／收起。
- **直排與偏好**：直排（`.mm-vert`，由上往下長、同層由右往左、`writing-mode: vertical-rl`）是預設；偏好 `localStorage mdw-mindmap-v1` 只在讀者按成橫排時記 `hz`（舊版的 `vert` 鍵不再看）。科判與大綱的經文開關分開（大綱用 `otext`）。
- **與正文同步**：科判側欄 `setHere()` 發 `mdw:kepan-here`、大綱發 `mdw:outline-here`，圖上標出目前位置。
- **分享**：短連結結尾 `M`（科判，`&mm=1`）或 `O`（大綱，`&mm=2`）（`lib/share-link.js parsePath()`），開頁後在 `mdw:kepan-ready`／`mdw:outline-ready` 時自動打開並選取那一科。
- **UI**：觸控 44px（展開、折疊鈕以 `::after` 擴大）、字級 12／14／16／18、減少動態、深淺主題配色；列印時隱藏縮放鈕。
- **測試**：`tests/test-kepan-mindmap.test.js`（經文抽取、API 端對端、短連結 M、展開規則、橫排／直排版面、深鏈、大樹範圍、`speakRange`、`zoomStep`、直排預設、接線與 CSS）、`tests/test-outline-mindmap.test.js`。

**2026-12-23 視覺與可用性調整**：電腦版頁頂不再放路徑（`.file-path-row.is-doc` 的按鈕和經名同一排），資料夾與「在檔案樹中找到這一篇」在經名小卡（`title-card.js`）。內文標題就是經名時 `dedupeDocTitle` 加 `is-doc-title`，上方留白縮小。科判地標列剛開篇時加 `is-intro`（手機先收起路徑），「本篇從…講到…」由 `spanText()` 提供給小卡。手機往下讀時科判膠囊一直收著，往回捲、到頁頂頁尾、或畫面裡有科名才出現。總目錄頁的科判樹照常可用，但不自動切到「科判」分頁，也不顯示膠囊。打開失敗的篇（`state.loadError`）不記歷程、不存進度。對讀時每一格收起 `.content-header`，兩格邊距相同，經文才對齊。

---

## 21. 後台介面結構（v4.31.0）

後台不是獨立頁面，而是 `index.html` 裡的全頁外框 `#adminShell`（v4.4.0 起取代舊的橫向分頁列），由 `app.js` 控制，樣式在 `style.css` §31a–§31f。從右上角選單的「後台系統設定」進入；網址帶 `#admin/<頁面>` 可直接開某一頁（`adminPageFromHash()`／`setAdminHash()`，只動屬於後台的雜湊）。v4.31.0 的四階段改版（#176–#179）統一了區塊、標籤、開關列與儲存方式，並把用語改成「網站網址」「經文庫」「匯出」。

### 21.1 外框

- **左欄導覽** `#adminNav`：分組的 `.admin-nav-item` 按鈕。每個按鈕的 `data-page` 是頁面名稱、`data-pane` 指向 `ADMIN_PANES` 裡的一個分頁容器、`data-cards` 列出這一頁要顯示的卡片（空白＝整個分頁）、`data-save` 表示這是設定頁（會出現底部儲存列）、`data-web-only` 表示單機模式藏起。
- **右側一頁一件事**：`showAdminPage(page)` 切分頁容器、只留 `data-cards` 列出的 `.config-card[data-card]`（其他加 `admin-page-hidden`），更新標題 `#adminPageTitle` 與麵包屑 `#adminPageCrumb`，再依分頁呼叫 `runAdminPaneLoader()` 載入資料。分頁裡有未儲存欄位時不重新載入，以免蓋掉使用者剛打的字。
- **手機**（≤ 768px）：`#adminShell[data-view]` 在 `list`（分組清單）與 `page`（單頁，左上 `#adminBackBtn` 返回）之間切換。
- **狀態燈**：卡片的 `.status-light`（`ok`／`warn`／`bad`）彙整到導覽項目的 `.admin-nav-light`；總覽的「待處理」清單（`collectAdminTodos()`）列出所有 warn／bad 卡片，點了直接到那一頁。
- **⌘K／Ctrl+K 搜尋**：每次打開時從畫面現場建索引（頁面、卡片標題、欄位名稱），單機模式藏起的頁面不列；公開網站另有「在使用者中搜尋」。
- **底部儲存列** `#adminSaveBar`：設定頁共用。使用者碰過的欄位記下原值，與原值不同才算未儲存，導覽項目加 `has-unsaved`。儲存時依 `data-save` 找對應的處理：`ADMIN_SAVE_FORMS`（送出表單）、`ADMIN_SAVE_BUTTONS`（按卡片裡藏起來的舊儲存鈕，`.admin-legacy-save`）或 `ADMIN_SAVE_ACTIONS`（登入方式：只存改過的那幾家）。寄信、Turnstile、登入方式的按鈕寫「儲存並檢查」，條款寫「發布」。立即生效的動作（寄測試信、各家登入開關）加 `data-no-dirty`，不觸發儲存列。別頁還有未儲存時，列會改成「回去儲存」。

### 21.2 頁面一覽

| 分組 | 頁面（`data-page`） | 分頁容器（`data-pane`） | 卡片 | 儲存 | 主要 API |
| :--- | :--- | :--- | :--- | :---: | :--- |
| — | 🏠 總覽 `overview` | `overview` | 全部 | — | `/api/admin/hardware`、`/api/admin/analytics`、`/api/admin/accounts-overview`、`/api/admin/tts/jobs`（朗讀預先生成卡片） |
| 網站 | 🌐 網站與經文庫 `site` | `config` | `site,internal` | `config` | `GET/POST /api/admin/settings`、`/api/admin/diagnose-path` |
| 網站 | 🎨 閱讀預設 `reading` | `config` | `reading` | `config` | 同上 |
| 網站 | 🏡 首頁頁尾與公告 `homepage` | `config` | `footer`、`announce` | `config` | 同上 |
| 網站 | 📖 推薦閱讀 `suggest` | `suggest` | 整頁（推薦、熱門、每日法語、每日經文、早安圖、選句） | `suggest` | `/api/admin/settings`、`/api/admin/daily-verses`、`/api/admin/share-card`、`/api/admin/share-quotes` |
| 網站 | 🎧 聽經目錄 `listen` | `listen` | 整頁 | —（頁內自己的「儲存」） | `/api/admin/listen/*`、`/api/admin/tts/jobs`（§25.3） |
| 網站 | 🔍 搜尋引擎與分享 `seo` ※ | `seo` | 整頁 | `seo` | `/api/admin/settings`、`/api/admin/seo-stats`、`/api/admin/rebuild-sitemap` |
| 讀者與登入 ※ | 👥 使用者 `users` | `users` | `users` | — | `/api/admin/users…`、`/api/admin/users/activity`（§19.5） |
| 讀者與登入 ※ | 📝 註冊與邀請碼 `registration` | `users` | `registration`、`invites` | `registration` | `/api/admin/registration`、`/api/admin/invites` |
| 讀者與登入 ※ | 🔑 登入方式 `sso` | `accountsys` | `sso` | `sso` | `/api/admin/auth-providers…` |
| 讀者與登入 ※ | 📄 條款與隱私 `legal` | `accountsys` | `legal` | `legal` | （`lib/accounts.js`） |
| 外部服務 ※ | 🚀 開站設定 `setup` | `accountsys` | `setup` | — | 引導寄信與 Turnstile |
| 外部服務 ※ | ✉️ 寄信 `mail` | `accountsys` | `mail`、`maildns`、`mailtest` | `mail` | `/api/admin/mail…` |
| 外部服務 ※ | 🛡️ Turnstile 人機驗證 `turnstile` | `accountsys` | `turnstile`、`turnstiletest` | `turnstile` | `/api/admin/turnstile…` |
| 外部服務 | 🔊 朗讀（TTS）`tts` | `tts` | `tts`、`ttsvoices`、`ttsrules`、`ttscache`、`ttsjobs` | `tts` | `/api/admin/tts/*`（§24.7） |
| 外部服務 | 📖 讀音校正 `ttslexicon` | `tts` | `ttslexicon`（內建佛經讀音表、自訂字典、讀者回報、讀音訂正後補生成） | `tts` | `/api/admin/tts/lexicon`、`/api/admin/tts/preview`、`/api/admin/tts/reports`、`/api/admin/tts/refresh` |
| 營運 ※ | 📊 數據分析 `analytics` | `analytics` | 整頁 | — | `/api/admin/analytics`、`/api/admin/analytics/export` |
| 營運 ※ | 📬 報表信 `reports` | `reports` | 整頁 | `reports` | `/api/admin/reports…` |
| 系統 | 🖥️ 系統狀態 `hardware` | `hardware` | 整頁（含重建索引等維護動作） | — | `/api/admin/hardware`、`/api/admin/rebuild-*`、`/api/admin/clear-cache` |
| 系統 | 🚨 安全與攔截 `security` ※ | `users` | `bots`、`lockouts`、`events` | — | `/api/admin/bot-stats`、`/api/admin/lockouts`、`/api/admin/auth-events` |
| 系統 | 📜 日誌 `logs` | `logs` | 整頁 | — | `/api/admin/logs` |
| 系統 | 💾 備份與還原 `backup` | `backup` | `cfgbackup`、`db` | — | 設定匯出入、`/api/admin/db-backups…` |

※ 帶 `data-web-only`，單機模式（`MDW_DEPLOY_TARGET` 非 `web`）不顯示。「外部服務」分組的 `data-web-only` 改標在開站設定、寄信、Turnstile 三個項目上，因為朗讀頁單機版也要用（單機版只藏起訪客與限額的欄位）。

### 21.3 新增後台頁面或卡片時

1. 卡片放進對應的 `.admin-tab-pane`，帶唯一的 `data-card`；新頁面在 `#adminNav` 加一個 `.admin-nav-item`。
2. 新分頁容器要加進 `ADMIN_PANES`，並在 `runAdminPaneLoader()` 加載入函式。
3. 設定頁加 `data-save`，並在 `ADMIN_SAVE_FORMS`／`ADMIN_SAVE_BUTTONS`／`ADMIN_SAVE_ACTIONS` 其中之一登記；存檔成功呼叫 `markAdminSaved(key)`。
4. 新外觀寫在 `.admin-shell` 底下，不要改名舊 class（`config-card`、`hardware-card`、`suggest-section`…）：頁面切換、狀態燈、⌘K 都靠它們找卡片。
5. `tests/test-admin-shell.test.js` 會檢查每個導覽項目都對得到分頁與卡片、每張卡片都屬於某一頁、儲存列的登記完整。

---

## 22. 資料流總覽：一份經文從磁碟到畫面

```mermaid
flowchart LR
    subgraph Disk ["磁碟"]
        MD["經文庫 settings.mdRoot / MD_ROOT"]
        DICT["辭典 DICTIONARY_PATH"]
        DB["users.db"]
        PIC["pic-card/ · sutra-quote/"]
        IDX["index/*.bin"]
    end
    subgraph Server ["server.js + lib/"]
        Watch["fs.watch + lib/watch-filter.js\n（只有 .md 異動才觸發重建）"]
        Tree["/api/tree"]
        Render["/api/render · render-chunk\nrender-worker.js"]
        Search["Bigram 索引\nindex-worker.js"]
        Kepan["lib/kepan.js → /api/kepan"]
        Share["lib/share-card-server.js\n→ /api/share-card.jpg"]
        Sync["lib/library-store.js\n→ /api/me/sync"]
    end
    subgraph Browser ["瀏覽器"]
        App["app.js 閱讀器"]
        KS["kepan-sidebar.js"]
        HL["highlights.js 劃重點"]
        LS["library-sync.js 書籤／歷程"]
        SC["share-card.js 備援繪圖"]
    end
    MD --> Watch --> Search
    MD --> Tree --> App
    MD --> Render --> App
    MD --> Kepan --> KS
    DICT --> Search
    Search <--> IDX
    Search --> App
    PIC --> Share --> App
    Share -. "伺服器不能畫 (503)" .-> SC
    App --> HL --> Sync
    App --> LS --> Sync
    Sync <--> DB
```

- **經文庫與目錄**：`getMdRoot()` 解析經文庫根目錄（§0.2）；`/api/tree` 回傳樹，`fs.watch` 異動時失效。檔案監視事件先經 `lib/watch-filter.js`：附件（PDF、圖片…）的改寫不觸發整庫索引重建（重建尖峰約 4GB，alpine 的 musl malloc 不太還記憶體）。
- **閱讀**：小檔走 `/api/render`，≥ 1MB 走 `/api/section-index` + `/api/render-chunk` 虛擬化（§4）。爬蟲走 SSR（§3）。
- **全文搜尋**：主庫與辭典各一份 Bigram 倒排索引，建置在 Index Worker，存成 `INDEX_DIR` 下的 `.bin`（§5、§12）。v4.30 起 posting 用 `Uint32Array`、重建前先釋放舊索引以降低尖峰。
- **科判**：`lib/kepan.js` 從講記標題抽科判樹；v4.30.0 起動態科判也掃不帶 `#` 的純文字干支行（行首「干支＋數字」，科名不得含逗號句號，跳過程式碼區塊），見 §20。
- **劃重點與書籤**：本機存在 `localStorage`，登入後以 `POST /api/me/sync` 同步（游標為使用者遞增 `seq`，last-write-wins＋墓碑）；規則在根目錄的共用純函式檔，瀏覽器與伺服器跑同一份（§19「書籤與歷程同步」「劃重點」）。畫線用 CSS Custom Highlight API，每個顏色常駐一個 `Highlight` 物件（v4.30 修正改色、再劃、刪除後不重畫的問題）。
- **早安圖**：伺服器以 `share-card.js` + `@napi-rs/canvas` 在工作執行緒池畫圖、成品存 `index/share-card/`；不能畫時回 503，瀏覽器改用同一份 `share-card.js` 畫（§19「每日經句：換一句與早安圖」起）。
- **帳號**：`lib/db.js`（`node:sqlite`）＋ `lib/session.js` cookie session；第三方登入、寄信、Turnstile 的金鑰可由環境變數或後台設定（§19、§10.1）。

---

## 23. 開發、測試、部署與分支流程

### 23.1 本機執行

```bash
npm ci
npm start            # = node server.js，預設 http://localhost:8330
```

- 需要 Node 24 以上（`node:sqlite`、`node --test`）。
- `PORT` 改埠；**本機已有正式實例在 8330 時，測試請用其他埠**（例如 `PORT=8401`），並用獨立的 `CONFIG_PATH`／`MDW_USER_DATA`，避免動到正式設定與帳號資料庫。正式實例不會熱重載程式碼。
- 埠被占用時預設直接失敗；`MDW_PORT_SCAN=1` 才往後找（`tests/test-port-selection.test.js`）。

### 23.2 測試

```bash
npm test             # = node --test tests/*.test.js
node --test tests/test-admin-shell.test.js   # 只跑一個檔案
```

- 測試多半是純函式測試與對 `app.js`／`index.html`／`style.css` 的靜態檢查（例如函式名不得重複、後台導覽對得到卡片），另有起子行程或載入 `server.js` 的端對端測試（如 `test-port-selection`、`test-single-user-mode`、`test-search-deeplink`）。
- 部分前端測試用 `tests/fixtures/make-test-corpus.js` 產生暫存語料，不依賴本機 `md/`。
- 需要真實經文檔的測試用 `tests/helpers/corpus.js` 的 `skipUnlessCorpus(...)`（路徑解析與伺服器相同：`MD_ROOT` > `config.json` 的 `mdRoot` > `md/`；`dict:` 走辭典目錄）：檔案存在照常跑，不存在記為 skipped 並寫明缺哪個檔（#355）。所以雲端沒有經文庫時整套應是 0 失敗；有失敗就是真的問題。
- 版本號唯一來源是 `package.json`：`lib/constants.js` 讀它，`index.html`／`sw.js` 只放 `__APP_VERSION__` 佔位符由伺服器代換。`tests/test-version-consistency.test.js` 檢查 `package.json` 與 `package-lock.json` 一致、且現行版本號沒有被寫死回原始檔；升版只改這兩個檔（例如 `npm version minor --no-git-tag-version`）。

### 23.3 Docker 部署

- `Dockerfile`：`node:24-alpine`，`npm ci --omit=dev`，另裝 `ffmpeg`（朗讀轉 AAC 用，§24），建置時下載 Noto Serif TC（早安圖用，失敗不擋建置），`EXPOSE 8330`，`HEALTHCHECK` 打 `/api/health`（帳號資料庫不可用回 503）。預設環境變數：`PORT=8330`、`CONFIG_PATH=/data/config.json`、`LOG_DIR=/data/logs`、`INDEX_DIR=/data/index`、`MD_ROOT=/data/md`、`DICTIONARY_PATH=/data/dicts`、`TRUST_PROXY=true`、`NODE_OPTIONS=--max-old-space-size=6144`。
- `docker-entrypoint.sh`：以 root 啟動時只把會寫入的路徑（設定檔與其目錄、logs、index、`users.db`、backups、`secrets.key`、朗讀的 `tts-cache/` 與 `tts-lexicon.txt`）交給 `node` 使用者，再 `su-exec node` 降權；經文庫與辭典的擁有者不動。
- `docker-compose.yml`：埠 `8330:8330`；掛載 `./data`、`./logs`、`./index`、`./md`、`./dicts`；金鑰放 `.env`（範本 `.env.example`），`NODE_MAX_OLD_SPACE_MB` 調 V8 heap。
- 映像由 CI 發到 `ghcr.io/jmedzen/mdwebview`（§14）：`dev` 分支 → `:dev`，`main` → `:latest`／`:main`，`v*.*.*` tag → 版本號。

### 23.4 分支流程

1. 功能或修正從 `dev` 開分支（如 `fix/…`、`perf/…`、`admin-ui/…`），PR 合回 `dev`。互相疊的 PR 依序合併，前一個合併後把下一個的 base 改成 `dev`。
2. 升版用獨立的小 PR（`chore/bump-X.Y.Z`，提交訊息「版本 A → B」），只改 `package.json` 與 `package-lock.json`。
3. `dev` 驗證過後，以 `dev → main` 的 PR 發布；`main` 推上去後 CI 產出 `:latest`。
4. 不直接推 `main`。

---

## 24. 朗讀（TTS）

> 狀態（2026-11-29，dev v5.2.7）：**朗讀功能已大致穩定**。六個階段（#212 後端、#213 前端播放、#214 後台與預先生成、#215 誦經模式等、#216 無障礙）之後陸續加上朗讀選單與朗讀本句（#228、#230）、音色資料夾與 ASR 補逐字稿（#223、#226、#248）、數據分析（#231，#298 改為 24 小時圖並加入報表信）、佛經讀音表與「讀音校正」頁（#237、#238）、三批體驗審計修正（#239–#241）、罕見字讀音（#244，§26）、介面審計（#262、#265、#269、#271）、讀音訂正後補生成（#280）、預先生成排隊修正（#281、#296）與句數進度（#334）、微軟 Edge 線上音色（#286）、停用音色仍可預先生成（#289）、後台總覽的預先生成卡片（#330），以及讀音表的多批擴充與聽經目錄全目錄讀音審核（#300–#322、#329、#335，見 §24.15）。
>
> 目前的重心不再是加功能，而是**讀音校對**（§24.15）與**預先生成**（§24.12）：新讀音照 §24.15 的規則加進讀音表，存檔後用「補生成」只重做受影響的句子。

### 24.1 定位與原則

- 朗讀由區域網路上的 **audio.cpp**（github.com/0xShug0/audio.cpp）生成，**一律由 mdWebview 代理**：瀏覽器不直接連 audio.cpp（避免 HTTPS 頁面呼叫區網 http 的 mixed content、CORS，以及把模型管理端點暴露給讀者）。
- 讀者端只能傳「路徑、位置、音色代號、句子序號」。伺服器網址、模型、audio.cpp 的 voice 名稱只在後台設定；**不接受任何 URL、voice 路徑、`voice_ref` 或任意文字**——朗讀的文字一律由伺服器從原檔取得。
- 同一句、同一音色只生成一次，全站共用（內容定址）。文件改版只重生改動的句子；搬移或改名不必處理。
- 對盲人與視障讀者的價值是「比 VoiceOver 更自然的音色、佛學名詞讀音正確、可長時間背景聽經、鎖屏控制」，設計原則是不和 VoiceOver 搶話、所有功能都能不看螢幕完成（前端階段實作）。

### 24.2 資料流

```mermaid
flowchart TD
    B["瀏覽器\n(路徑、位置、音色代號、句子序號)"] -->|"GET /api/tts/doc\nPOST /api/tts/resolve"| S["lib/tts.js\nloadDoc()：依 path+mtime+size+全站設定\n在記憶體快取斷句結果"]
    S --> SEG["tts-segment.js\nsegmentDoc / detectChapters / snapSelection\n(≥ 1MB 的檔在 lib/tts-segment-worker.js)"]
    B -->|"POST /api/tts/speak {ids}"| SP["handleSpeak()\n權限與限額 → 查 tts.db"]
    SP -- 已快取 --> R["回 ready + /api/tts/audio/<sha>"]
    SP -- 未快取 --> Q["enqueue()\n優先序 now > prefetch > warm > bulk\nsingle-flight（同 sha 合併）"]
    Q --> UP["requestSpeech()\nPOST <baseUrl>/v1/audio/speech\n{model, input, voice, seed, busy_timeout_ms}"]
    UP --> V{"200、audio/*、\n合法 WAV、時長合理？"}
    V -- 否 --> F["重試一次 → failed\n(不寫快取，30 秒內不再重試)"]
    V -- 是 --> T["transcode()：ffmpeg\n裁頭尾靜音 → 響度 -18 LUFS →\nAAC-LC 64k 單聲道 m4a (+faststart)"]
    T --> ST["lib/tts-store.js put()\ntmp/ → blobs/ab/<sha>.m4a\n登記 tts.db → 超過上限就 LRU 清理"]
    ST --> R
    B -->|"GET /api/tts/audio/<sha>\n(Range)"| A["handleAudio()\n強 ETag、immutable、206/416"]
```

### 24.3 audio.cpp 實測（2026-11-11，`http://192.168.2.66:8301`，Metal，模型 `drama3`，git `04a58777`）

| 項目 | 實測結果 |
| :--- | :--- |
| `GET /health` | `{"status":"ok","backend":"metal","models":2,"ui":true,"ui_management":true,"version":"dev","git":"04a58777","git_date":"2026-11-06"}` |
| `GET /v1/models`（`?include_params=true`） | `data[]`：`id`、`family`、`task`（`tts`／`asr`）、`mode`（`offline`）、`loaded`、`configured`、`path`；加參數後多 `params[]`（`name`、`type`、`default`、`min`、`max`、`description`）。`drama3` 有 `seed`、`temperature`、`top_p`、`top_k`、`max_tokens`、`text_chunk_size`（128），**沒有** `speed`、`language` |
| `GET /v1/audio/voices` | `{"voices":["demo_1_man","demo_2_man","demo_3_woman","demo_4_woman"]}`，只有名稱；`?model=` 回同樣內容；`/v1/audio/voices/<model>` 回 404。模型內建音色不會列出 |
| `POST /v1/audio/speech` | 200 `audio/wav`：PCM 16-bit、44.1 kHz、單聲道（每秒 88.2 KB）。回應標頭 `x-audiocpp-audio-duration-ms`、`x-audiocpp-wall-ms`、`x-audiocpp-rtf` |
| `response_format` | `mp3`、`opus` 都被忽略，仍回 WAV（這個 build 沒有 `mp3_encode` 模組）→ 由 mdWebview 用 ffmpeg 轉檔 |
| `speed` | 500 `{"error":{"message":"speed is not supported by this model","type":"server_error"}}` → 語速一律用前端 `playbackRate`（不進快取鍵） |
| `language` | 被忽略（輸出逐位元相同） |
| `seed` | 同文字、同音色、同 seed 的輸出逐位元相同 → 固定 seed 並納入快取鍵 |
| 錯誤 | 一律 `application/json`：`{"error":{"message","type"}}`。空字串 400、未知音色 400、未知模型 500、忙碌 503 `server_busy` |
| 併發 | 同一模型一次只跑一個請求；`busy_timeout_ms` 逾時回 503 |
| 串流 | `drama3` 是 offline 模式，不支援 → 逐句生成＋預取 |
| 輸入長度 | 模型自行每 128 字切塊，HTTP body 上限 2 GiB；我們自己限制每句 ≤ `maxSentenceChars` |
| 延遲 | 10 字 2.3 秒音檔／生成 2.1–2.4 秒；50 字 11.9 秒／7.1 秒；116 字 31.2 秒／16.8 秒。約「1 秒固定開銷＋音檔長度 × 0.5」，每字約 0.25 秒 |
| 冷啟動 | 閒置數分鐘後的第一個請求要 35–45 秒（之後恢復每句 2–4 秒），與音色無關；超過 `speak` 的 25 秒長輪詢時該句回 `pending`，前端再問一次即可。閒置 3 分鐘內仍是熱的（實測 90 秒後 3.0 秒、180 秒後 4.9 秒）→ 保溫機制見 §24.6 `keepWarm` |
| 音訊特性 | 開頭靜音 60–70 ms、結尾 140–215 ms；各句響度落差約 10 dB（RMS -29 到 -19 dBFS）→ 後製裁靜音並正規化到 -18 LUFS（實測落差降到 0.9 dB） |
| 轉檔後大小 | AAC 64 kbps 約為 WAV 的 9.5%（每秒約 8.3 KB）；轉檔每句 0.06–0.5 秒 |

換伺服器、模型或顯示卡後，用後台的「儲存並檢查」（`GET /api/admin/tts/health`）重新確認模型與音色；延遲數字需要重測。

### 24.4 標準句（`tts-segment.js`）

核心不變式：**斷句只看「空行分隔的段落」本身（散文更只看一行）**，結果與使用者選了什麼、從哪裡開始讀、整篇預先生成或單句即時生成完全無關。判斷條件都是檔案開頭的常數，並有對應測試（`tests/test-tts-segment.test.js`）。

1. **不產生單位**：YAML front matter、`//` 開頭的 CBETA 頁首、程式碼區塊、表格分隔列。
2. **正規化（逐行）**：去掉 Markdown 記號、註腳標號（`[^1]`、`[1]`、`[0001a01]`）、HTML 標籤、圖片；連結與 `[[檔名|顯示字]]` 只留顯示字；連續空白收成一個。一律用磁碟上的繁體原文（簡繁讀者共用快取）。
3. **行的分類**：
   - `skip`（不朗讀，但留在清單裡維持位置對照）：純編號、`[TOC]`、`No. 37 …`、`Tape66`、`PAGE 28`、Email、電話、沒有任何漢字或英數字的行；以及「版權／目錄／編輯說明／凡例／校勘／參考書目／索引」標題之下的內容（`readNonScripture` 關閉時）。
   - `heading`：`#` 標題；或「整段只有這一行、≤ 30 字、沒有 ，。；？！、符合 卷／品／分／章／會／門第Ｘ、卷上中下、序品，或『數字＋空白＋短語』」的文字行（`level: 0`；前三種為 `strict`，才當章節起點）。
   - `verse`：同段內連續的整齊行（每小句 4、5 或 7 字且等長）。多行合計 ≥ 4 小句；單行時有標點需 ≥ 4 小句、空白分隔需 ≥ 2 小句、且 ≤ 400 字。四小句一個單位，可跨行（`line`≠`endLine`）。
   - `mantra`：音譯專用字佔該行漢字 ≥ 22%，或有 ≥ 3 個「二合／引」標記且密度 ≥ 10%；或是**編號咒語**（見下）。整行是一個語義組，組內照散文規則切，但整行包在「」裡時空白仍是切點（不再每 36 字硬切）。
   - **編號咒語**（`mantraNumbers`，如 T1060 大悲咒 `南無喝囉怛那哆囉夜㖿(一)　南無阿唎㖿(二)…`）：一行有 ≥ 3 個 `(一)`／`（一）`／`(1)`／`（１）` 句號，第一個句號前已有字（條列是號碼在前，不算）、號碼 ≥ 2/3 逐一遞增、號碼之間的片段 ≥ 80% 沒有 ，。；：！？、。每個「…(N)」是一句（句號與緊接的結尾引號屬於該句；短句不併，「唵(七)」也自成一句）；最後一個句號後還有字（收尾的「娑婆訶」）自成一句，只剩引號就併入前句；超過句長上限的片段照咒語規則再切。句號留在畫面（位移照原行），口語化時連同注音與引號一起去掉，`readNotes` 開啟也不讀。
   - 其餘是散文（`sent`；以冒號結尾的是 `intro`）。
4. **散文切點（強 → 弱）**：5＝成對括號外的 。！？；（結尾引號黏在前句）；4＝問答引導冒號之後；3＝引號內的句讀、發端詞（爾時、是時、復次、佛告）之前；2＝，、與空白；1＝句尾助詞（也者矣焉哉）之後。先在強度 ≥ 4 處切開；超過 `maxSentenceChars` 的片段取「最高強度中最靠近中點」的切點對分；完全沒有切點時每 36 字硬切。硬切超過單位數 1% 的文件標 `guessed`（後台顯示「斷句為自動推測」）。
5. **不切開**：讀音字典的詞（最長匹配）、連續英數字、短夾注內部、UTF-16 代理對。引號配對只算同一行內真正成對的——段首未收的「視為不存在（CBETA 跨段引文慣例）。
6. **合併**：不足 8 字的片段併入同一行的下一句（行尾的併入前一句），不超過上限、不跨行。
   - **疊用的呼語不切開**（`RULES_VERSION` 4，#353）：同一段 1–6 字（不含句讀、引號、括號）緊接重複、中間只隔一個**全形「！」**（「世尊！世尊！」「如是！如是！」「善哉！善哉！」，三聲也算），`REPEAT_CALL` 把兩聲之間列為不可切處（併入 `protectedMask`，正式切點、超長再切、硬切都不會切在這裡）；偈頌四小句分組也不在兩聲之間斷。不同詞（止！住！）、問號（何以故？何以故？）、半形 `!` 照舊。全庫 13,390 處疊用呼語中原本 2,446 處被拆開，改後剩 30 處（都在預設不朗讀的夾注裡）。改斷句規則會換掉受影響句子的快取鍵，部署後要重跑預先生成補齊（這次約 4,833 句、588 檔）。
7. **口語化**（斷句之後、雜湊之前）：套讀音字典；`readNotes` 關閉時去掉夾注；咒語一律去掉「（引）（二合）」等注音括號、「(一)(二)」句號與引號；偈頌中的空白換成「，」。**會改變口語化文字的選項都是全站設定**，個人設定（音色、語速、停頓）不改變文字。

章節四層後備（`detectChapters`）：① `#` 標題 ≥ 4 個；② 有 `strict` 的卷品文字行（卷尾重複的標題或以「終」結尾的不開新章）；③ 段首發端詞且前一章已累積 ≥ 1500 字；④ 每 ≥ 2500 字的下一個段落邊界（單一段落超過 4000 字退到句子邊界）。任一章超過 5000 字就用下一層再細切。章節只用於惰性載入、「朗讀本節」的範圍與進度顯示。

選取吸附（`snapSelection`）：擴展到標準句 → 整組偈頌／咒語（≤ 600 字）→ 引導句納入後文（可跨段）、引文納入前面的引導句 → 引號平衡（只在同一段落內；補全後超過 200 字就放棄並標 `incomplete`）→ 不足 15 字補句（先往後）→ 不越過標題。

語料驗證（205 篇分層抽樣，句長上限 120）：章節層 1／2／3／4 各佔 35%／20%／9%／36%；句長中位數 18 字、P90 49、P99 106；硬切佔 0.6%，集中在無標點的文件；選取模擬 2,999 次，播放的句子 100% 與整篇斷句相同，改一個字只影響 1 句。`tests/test-tts-corpus.test.js` 對本機經文庫重跑這些不變式。

### 24.5 快取（`lib/tts-store.js`）

```text
TTS_CACHE_DIR（Docker：/data/tts-cache；否則 <MDW_USER_DATA>/tts-cache）
├── blobs/ab/<sha256>.m4a   內容定址音檔（沒有 ffmpeg 時是 .wav）
├── tmp/                    生成中的檔，驗證後 rename 進 blobs/（啟動時清空）
└── tts.db                  blobs 索引與每日統計（node:sqlite，WAL）
```

- **快取鍵** `sha256("v1\n" + 口語化文字 + "\n" + 模型 + "\n" + audio.cpp voice（`rev` > 1 時加 `#rev`）+ "\n" + seed + "\n" + 後製版本)`。後製版本是 `aac64-ln18-1`（有 ffmpeg）或 `wav-1`。**讀音字典版本、斷句規則版本、語速都不進鍵**。
- **不寫文件清單到磁碟**（與第一階段設計不同）：斷句每 MB 約 100 ms（v5.2.9 讀音表依首字建索引後，N0001 由約 850 ms 降到 230 ms，輸出逐字相同），結果以 `path＋mtime＋size＋全站設定` 為鍵放在記憶體 LRU（`DOC_CACHE_MAX` 預設 32 篇，且至少「聽經目錄部數＋12」〔`ensureDocCacheCapacity()`，#343〕；總共最多 80 萬個單位）；「這一句是否已快取」直接用 sha 查 `tts.db`。因此文件改版、搬移、改名都不需要任何對帳。
- `blobs` 表：`sha`、`ext`、`bytes`、`duration_ms`、`chars`、`voice`、`flags`（1＝試聽檔，GC 不刪；2＝臨時檔，GC 優先刪、24 小時後清）、`created_at`、`last_played_at`（每小時最多更新一次）、`plays`。`stats` 表：每日 `hits`、`misses`、`generated`、`failed`、`gen_ms`。
- **GC**：每次寫入後，用量超過 `cacheMb` 就刪到 95%：先刪臨時檔，再刪最久沒播的。
- 快取在第一次需要時才開啟；沒啟用朗讀的站不會多出資料夾。

### 24.6 設定（`config.settings.tts`）

| 欄位 | 預設 | 說明 |
| :--- | :--- | :--- |
| `enabled` | `false` | 「開放朗讀」：**只管讀者端**看不看得到朗讀入口（`/api/tts/status`、`doc`、`resolve`、`speak`、`report`、`event`、`/api/listen/ready`）。後台的音色、ASR、讀音字典、快取、預先生成、試聽一律不看它，只看伺服器網址與模型有沒有設定（`configured()`）：上線前可以先在後台準備好、前台維持關閉（#276） |
| `baseUrl`、`model` | — | audio.cpp 位址（只存 origin）與模型代號；環境變數 `TTS_BASE_URL`、`TTS_MODEL` 優先，後台顯示鎖定 |
| `voices` | `[]` | `[{ id, voice, rev, name, tags, rate, enabled }]`：`id` 是給讀者的代號（`v` 開頭），`voice` 是 audio.cpp 的名稱（不可含路徑；`edge-` 開頭是微軟 Edge 音色），`rev` 是參考錄音的版本（預設 1，見 §24.10）。`enabled`（開放）同樣只管讀者：讀者端用 `findVoice()` 只認開放的音色；後台的預先生成、估算、覆蓋率、補生成用 `findAdminVoice()`，停用的音色照樣能生成（#289）——慣例是新音色先停用、預先生成完再開放 |
| `voiceDir` | `''` | audio.cpp 的 `--voice-dir`，只做記錄與檢查（§24.10） |
| `autoTranscribe`、`asrModel` | `true`、`qwen3-asr` | 缺逐字稿的參考錄音自動用 audio.cpp 的 ASR 補上（§24.10） |
| `builtinLexicon` | `true` | 疊上內建佛經讀音表與罕見字表（§24.15、§26.2） |
| `defaultVoice` | — | 預設音色代號 |
| `seed` | `1234` | 固定 seed（進快取鍵） |
| `concurrency` | `1` | 同時送往 audio.cpp 的請求數（1–4） |
| `maxSentenceChars` | `100` | 句長硬上限（40–200；v5.2.6 起預設由 120 改 100）。調整後只有超過新上限的長句會重切、重生。沒有正式切點的長句先在引號內的逗號、再頓號與空白切，最後才在上限內最後一個句讀後硬切（#335，修正藥師經「三｜惡趣」切在詞中間） |
| `guestGenerate` | `false` | 訪客能否生成新音檔（否則只能播已快取的） |
| `perUserHour`、`perIpHour` | `600`、`900` | 每小時可生成的句數；快取命中不計；單機模式不限 |
| `cacheMb` | `20480` | 快取上限（MB）；`TTS_CACHE_MB` 優先 |
| `readNotes`、`readMantra`、`readNonScripture` | `false`、`true`、`false` | 全站口語化設定（夾注、咒語、非經文區段） |
| `warmup` | `true` | 即時請求之後，以較低優先序先生成後面 5 句 |
| `maxSelectionChars` | `3000` | 一次選取朗讀回傳的上限，其餘由前端沿句子序號續取 |
| `busyTimeoutMs` | `120000` | 傳給 audio.cpp 的 `busy_timeout_ms`。要比冷啟動（35–45 秒）長：推論時間超過這個值時，audio.cpp 會把排在後面的請求以「前一個請求疑似卡住」立刻回 503 |
| `pregenExclude` | `[]` | 不預先生成的經論（經文庫相對路徑，單篇或資料夾，最多 500 筆；#352）。`POST /api/admin/tts/settings` 儲存時去頭尾斜線、去重、拒絕 `..`／`dict:`／控制字元，加入資料夾時收掉它底下的單篇。估算扣掉並回 `excludedFiles`；排入的工作不含它們，範圍全被排除時回 400 `ALL_EXCLUDED`；排隊或暫停後才加入的經，`runOneJob` 做到時跳過；工作總句數與讀音訂正後補生成也扣掉。讀者即時朗讀不受影響，已生成的音檔不刪 |
| `keepWarm`、`keepWarmMinutes` | `true`、`30` | 保溫：最後一次朗讀活動後的 N 分鐘內，每次健康檢查（2 分鐘）若已閒置 100 秒且佇列是空的，就送一句「南無阿彌陀佛」給 audio.cpp（結果丟棄、不進快取）。讀者一開啟朗讀（`/api/tts/doc`）也會先暖機一次 |

匿名的 `GET /api/admin/status` 會把 `settings.tts` 拿掉（不洩漏區網位址）。讀音字典在 `TTS_LEXICON_PATH`（預設 `config.json` 旁的 `tts-lexicon.txt`），一行一條「詞｜替換」，只寫詞＝只保護不切開；10 秒內熱重載。

### 24.7 API

讀者端（不需登入；POST 需同源）：

| 路由 | 說明 |
| :--- | :--- |
| `GET /api/tts/status` | `{ enabled, available, canGenerate, generateBlocked: ''\|'login'\|'quota', voices: [{ id, name, tags, rate, sample }], defaultVoice, limits, format, sampleText }`。`available:false`＝朗讀服務暫時無法使用（已快取的照常播） |
| `GET /api/tts/doc?path=&voice=` | 大檔斷句忙碌（Worker 排隊滿）時回 503 `TTS_BUSY`。章節表 `{ layer, guessed, total, chapters: [{ i, title, part, line, from, to, chars, layer }] }` |
| `GET /api/tts/doc?path=&voice=&chapter=N`（或 `&line=N`，可加 `&offset=`） | 該章的句子 `[{ i, line, endLine, a, b, kind, text, g?, level?, sha?, cached?, ms? }]`，一次最多 600 句（`more:true` 時用 `offset` 續取）。`line` 找含該行的章（「從目前位置朗讀」） |
| `POST /api/tts/resolve` `{ path, voice, start: {line, off}, end: {line, off}, exact? }` | 選取吸附：`{ from, to, selFrom, selTo, flags, truncatedAt, sentences }`。`exact:true`（只讀我選的）時頭尾殘句是臨時句子（`temp:true`、`id:"x…"`，10 分鐘內有效） |
| `POST /api/tts/speak` `{ path, voice, ids: [句子序號或臨時 id…], priority: 'now'\|'prefetch', listener?, gen? }` | 一次最多 8 句，長輪詢最多 25 秒。每句 `state`：`ready`（附 `url`、`ms`）、`pending`（再問一次）、`cancelled`（被同一位讀者較新的 gen 撤掉；gen 沒變就再問一次）、`failed`、`skip`、`gone`、`login`、`quota`、`unavailable`。`listener` 是前端每個分頁的隨機 id、`gen` 是 `ttsRt.token`，見下方「換音色時撤銷排隊」 |
| `POST /api/tts/cancel` `{ listener, gen }` | 停止朗讀、換音色、取消離線下載時呼叫：撤銷這位讀者 gen 較舊的認領，回 `{ dropped }` |
| `GET\|HEAD /api/tts/audio/<sha>` | 只服務快取裡的檔。強 ETag、`Cache-Control: public, max-age=31536000, immutable`、`Accept-Ranges`、Range 206／416（`parseByteRange`） |

後台（需管理員）：`GET|POST /api/admin/tts/jobs`（預先生成工作：`{ scope, voice | voices[], pin }`；多個音色各建一個工作、依序跑；`scope:'listen:catalog'` = 聽經目錄裡顯示中的每部經，工作檔案是 `{ p, from, to, name }`，節錄只生成那段行號）、`POST /api/admin/tts/jobs/estimate`（同樣的參數，不建工作：每個音色的句數／已生成／還缺、缺的字數、預估時間與空間，重複句只算一次；速率取自 `store.rates()`，沒有紀錄時用預設值）與 `POST /api/admin/tts/jobs/<id>` `{ action: pause|resume|cancel|delete|retry }`（工作完成報告：`failures` 最多 200 句，含經名、行號、開頭字與原因，`truncated` = 聲音被截斷的句數；`retry` 以同樣範圍重排，已生成的跳過，只重做失敗的）、`GET|POST /api/admin/tts/settings`（`check:true` 時回 `probe`：健康狀態、TTS 模型、音色名稱；不回模型路徑）、`GET /api/admin/tts/health`、`POST /api/admin/tts/sample {voice}`（生成固定經句「應無所住，而生其心。」的試聽檔）、`GET|POST /api/admin/tts/lexicon`、`POST /api/admin/tts/preview {voice, text}`（套字典後試聽一句）、`GET /api/admin/tts/cache`（用量、每日命中與生成、佇列、ffmpeg 狀態）、`POST /api/admin/tts/cache/clear {scope:'all'|'path', path}`。

### 24.8 安全

- **SSRF**：對外只連 `baseUrl` 的五條寫死路徑（`/health`、`/v1/models`、`/v1/audio/voices`、`/v1/audio/speech`，以及只有管理員觸發的 `/v1/audio/transcriptions`），不跟隨轉址；`baseUrl` 只接受 http／https、不含帳密。模型管理端點不碰。
- **任意文字**：`speak` 只接受「已存在於該檔的句子序號」或伺服器自己發的臨時 id；`text`、`input`、`voice_ref`、`model`、`seed` 等欄位一律忽略。
- **路徑**：走 `resolveMdPath()`（只服務 `.md`、禁隱藏路徑、禁庫外、symlink 檢查）；音檔路由的 `<sha>` 必須是 64 個小寫 hex。
- **錯誤內容不進快取**：必須是 200、`Content-Type: audio/*`、合法 PCM WAV、時長在「每字 40–1500 ms」的合理範圍；轉檔後檢查是合法的 m4a。
- `tts-cache/` 在靜態檔的敏感資料夾黑名單內。

### 24.9 尚未實作（後續階段）

- 最近朗讀與收藏（`users.db`，跨裝置同步朗讀進度；目前進度只存在各裝置的 localStorage）。
- 大綱與科判**側欄**節點的「朗讀本節」（整頁心智圖已有「朗讀此科／此節」，§20.1；側欄樹本身還沒有）。
- 依科判的前後科跨篇接續（「讀完接下一篇」只接同資料夾的下一篇）。
- VoiceOver 實機檢核（第六階段的檢核表在 PR #216，需要真機）。
- 微軟 Edge 音色是非官方介面、沒有商用授權，微軟改介面就可能失效；正式長期使用的音色以 audio.cpp 的參考錄音為主。

### 24.10 音色管理（參考錄音）

`drama3`（Fish Audio Drama 3）是聲音複製模型：每個音色就是 audio.cpp 那一側的一段**參考錄音＋逐字稿**，mdWebview 只認名稱。

- audio.cpp 的音色庫是一個資料夾（`--voice-dir <資料夾>` 或設定檔的 `voice_dir`；沒指定時用內建的 `webui/native/demo_voices/`）：每個音色一個 `<名稱>.wav`，加上一個檔名就叫 `prompt_text`（沒有副檔名）的對照檔，一行一個 `<名稱>|<錄音的逐字稿>`。`GET /v1/audio/voices` 列出的就是這些名稱。
- mdWebview 這一側：後台從 audio.cpp 抓回名稱，管理員勾選要開放的，填中文顯示名、標籤、預設語速，並產生試聽。讀者只看得到代號（`v…`）與顯示名。
- **參考錄音不要原地覆蓋**：快取鍵只含名稱，同名換了錄音，舊快取仍會被當成同一個音色播出來，同一篇裡會忽然換聲音。換錄音時用新檔名（如 `huiyin_v2.wav`），或把該音色的 `rev` 加一（舊音檔會隨 LRU 自然淘汰）。
- **音色資料夾設定**（`settings.tts.voiceDir`，後台「朗讀服務」卡在伺服器網址下方）：只是記錄與檢查，mdWebview 不能改 audio.cpp 的啟動參數，換資料夾要自己重啟 audio.cpp。`inspectVoiceDir()` 在路徑於本機存在時列出參考錄音（wav／mp3／flac／ogg／opus／m4a），對照 `prompt_text`（`名稱|逐字稿`）標出缺逐字稿的音色（同名 `.txt` 存在但沒寫進 `prompt_text` 也會提示），以及 `prompt_text` 裡有但沒有錄音檔的名稱；後台再和 audio.cpp `/v1/audio/voices` 比對，標出還沒被 audio.cpp 列出的。只讀檔名與 `prompt_text`、最多 500 項；路徑必須是絕對路徑，只有管理員看得到。audio.cpp 在別台機器或容器內時看不到路徑是正常的。
- **缺逐字稿自動補（ASR）**（`settings.tts.autoTranscribe`，預設開；`asrModel` 預設 `qwen3-asr`）：打開後台朗讀頁（`GET /api/admin/tts/settings`）或按「立即補逐字稿」（`POST /api/admin/tts/voicedir/transcribe`）時，`startVoiceTranscribe()` 在背景把沒有同名 `.txt`、也不在 `prompt_text` 的 WAV 以 multipart 送 audio.cpp `POST /v1/audio/transcriptions`，結果寫成 `<名稱>.txt`（`wx`，不覆蓋），再由 `rebuildPromptText()` 依各 `.txt`（沒有就沿用舊行）重建 `prompt_text`：每個錄音一行、去掉已無錄音的舊名、舊檔留 `prompt_text.bak`、內容沒變不寫。單一工作、60 秒內不重跑；後台每 3 秒只更新資料夾那一塊。audio.cpp 會即時讀新的 `prompt_text`（實測不用重啟）。ASR 模型要在 audio.cpp 註冊（本機 `server-8301.json` 已設 lazy）。逐字稿可能有錯字或簡體字，後台提醒校對。
- **參考錄音已刪除的音色**：健康檢查（每 2 分鐘）與後台檢查會順便抓 `/v1/audio/voices` 存進 `upstreamVoices`（連不上時沿用上一次，換伺服器網址時作廢）。白名單裡 audio.cpp 已不再列出的音色由 `voiceGone()` 判定：`/api/tts/status` 不列出、`findVoice()` 不接受（不能生成）、預設音色改用第一個還在的；後台表格標「已不存在」排在最後，「移除」直接從白名單刪掉並存檔。
- **讀音校正／內建佛經讀音表**（後台獨立頁「讀音校正」＝`#admin/ttslexicon`，同一個 tts pane 的 `ttslexicon` 卡）：`lib/tts-lexicon-buddhist.txt` 每行「詞｜改讀為｜注音｜依據」，依據以教育部《重編國語辭典修訂本》為主（附條目 ID），辭典未收者依佛門誦讀慣例。`settings.tts.builtinLexicon`（預設開）時 `lexicon.entries(true)` 把內建表疊在自訂字典之下、長詞先換；自訂字典同一個詞有讀法就以自訂為準，「詞｜詞」＝停用該條，只寫詞（斷句保護）不擋內建讀法。替換只發生在 `spoken`，讀者畫面不變；`spoken` 進快取鍵，所以只有被換到的句子重新生成；`lexicon.version(on)` 含內建表雜湊與開關，文件斷句快取跟著重算。後台每條可試聽「校正後／原讀法」（preview 的 `raw: true` 不套字典）、停用／恢復。同日依聽經目錄 15 部經（含普門品）全面校對，補 34 條（乘 ㄕㄥˋ、維摩詰、稽首、毘、曇、伽、塞、頗、裓等），共 70 條，在這 15 部經裡套用 1822 處；咒語用字與傳承不一的讀法不自動改，列在 PR 待人工確認。2026-11-16 以 drama3＋qwen3-asr 逐條比對：南無、般若、伽、迦葉、闍、祇、給、犍等原本念錯的都改正（祇改用「旗」而非「奇」，因「奇」也讀 jī）。
- 音色從白名單移除或停用：已快取的音檔保留，但不再提供新生成。
- **參考錄音太長會截斷每一句**：audio.cpp 給 drama3 的 context 預設 2048 格（`fish_drama3.context_length`），參考錄音（每秒約 21.5 格）＋逐字稿（每字約 0.3 格）＋這一句的文字要先放進去，剩下的才是生成長度（每句再上限 1024 格≈48 秒）。用完時 audio.cpp 仍回 200，只在 log 寫 `generation budget reached`，所以 mdWebview 用 `estimateRefBudget()` 自己估（2026-11-17 實測：76 秒＋1178 字的參考錄音只剩約 85 格≈4 秒，每句都停在半句）。`inspectVoiceDir()` 每個音色附 `budget`（以句長上限的一句計），後台在「每句最多約 N 秒」小於句長上限時標警告；`requestSpeech()` 在長度碰到估算上限又明顯過短（每字不到 0.18 秒）時視為截斷、不進快取，試聽回 `REF_TOO_LONG`。context 不是 2048 時設環境變數 `TTS_DRAMA3_CONTEXT`。
- **剪成約 20 秒**（後台音色資料夾，超過 30 秒的 WAV 才有按鈕；`POST /api/admin/tts/voicedir/trim`，需要 ffmpeg 與 ASR）：`silencedetect` 找 12–28 秒間最接近 20 秒的停頓切開（沒有就切在 20 秒並淡出），原檔與舊 `.txt` 移到資料夾內的 `_原始錄音/`（audio.cpp 與本站都不掃子資料夾），剪好的檔用原檔名，接著 ASR 重做逐字稿並重建 `prompt_text`，白名單裡用這個錄音的音色 `rev` 加一讓被截短的舊快取失效。
- 讀者端不能上傳或指定參考錄音（`voice_ref` 不開放）。
- **微軟 Edge 線上音色（edge-tts）**：音色代號 `edge-<ShortName>`，固定提供 `EDGE_VOICES` 五個（曉曉 zh-CN-Xiaoxiao、曉伊 zh-CN-Xiaoyi、雲夏 zh-CN-Yunxia、雲揚 zh-CN-Yunyang、雲哲 zh-TW-YunJhe），和 audio.cpp 的音色在同一張白名單、同一個佇列與快取。`detectEdgeTts()` 找 Python 套件 edge-tts 的命令列工具（環境變數 `TTS_EDGE_TTS` 指定路徑或設 `off` 停用；Docker 映像裝在 `/opt/edge-tts`）；找得到時 `setUpstreamVoices()`／`probe()` 把五個代號併進 audio.cpp 的音色清單，後台表格就會多出這五列，找不到時 `voiceGone()` 判為已不存在。`requestSpeech()` 遇到 `edge-` 開頭改呼叫 `requestEdgeSpeech()`：`edge-tts --voice … --text … --write-media <暫存檔>` 拿到 MP3（24 kHz 48 kbps），ffmpeg 以 `-f mp3` 輸入後走同一套後製（沒有 ffmpeg 時存成 `.mp3`）。快取鍵是 `edge-tts＋名稱(#rev)＋後製版本`，不含模型與 seed。微軟有些音色對某些文字固定不回音訊（實測 zh-TW-YunJheNeural 對「受者」「般若波羅蜜如是甚深…」都是 `NoAudioReceived`，換時間重試結果相同）：`runJob()` 重試一次後以「edge-tts 沒有回傳音訊」標失敗。保溫只對 audio.cpp 音色。讀音表照樣套用（同音字替換與 TTS 引擎無關）。edge 音色仍受朗讀服務健康檢查（audio.cpp）管制。

### 24.11 前端（`app.js` §17c、`index.html` `#ttsBar`、`style.css` §27c、`sw.js`）

- **入口**：右上角「從目前位置朗讀」（`#ttsStartBtn`，從畫面上第一個可見的行開始；盲人最常用）；選字彈窗的「朗讀」（`#selectionReadBtn`）；內文每個標題旁的「朗讀本節」按鈕（`.tts-head-btn`，由 `decorateTtsHeadings()` 在渲染後插入到標題**前面**當兄弟元素，`float: right` 靠右對齊標題第一行（`alignTtsHeadButtons()` 量出 margin-top，`ResizeObserver` 在字級／行寬改變時重算），不另佔一行；不放在標題裡，標題的無障礙名稱保持乾淨，VoiceOver 從標題往前滑一下就是它；只有圖示、沒有文字節點，不影響劃線定位與大綱；`aria-label="朗讀本節：<標題>"`；大小跟著所在標題：按鈕 font-size＝該層標題字級（`:has(+ h1)`…），按鈕框就是喇叭圖形（`TTS_ICON.speakTight`，viewBox 裁到圖形含線寬，0.9em 見方），右緣在每層標題都貼齊內文右緣、中心對齊標題第一行；hover 底色用 box-shadow 外擴，`::after` 把點擊範圍補到至少 44px，不增加版面高度）。快捷鍵 Alt+R 播放／暫停、Alt+←／→ 上下句、Alt+↑／↓ 語速、Esc 收合面板（焦點在播放列時停止）；用 `e.code` 判斷，不碰 Ctrl／Cmd，輸入框內不生效，可在面板關閉。網站沒有啟用朗讀時（`/api/tts/status` 回 `enabled:false`）所有入口都藏起（`body.tts-enabled`）。
- **選取的位置**：前端把選取端點換成 `{ line, n }`（`n`＝該行中這一點之前的非空白字數），伺服器在該行的句子上對位（`resolveStrippedPos`）。畫面文字與正規化文字的空白、Markdown 記號不同，但非空白字的順序相同。選到半句時面板顯示「已延伸至完整句」，補讀的句子用較淡的 `mdw-tts-padded` 底色。
- **播放**：只有一個重複使用的 `Audio`，第一次在使用者手勢的同步呼叫內先播 `/api/tts/silence.wav`（0.1 秒靜音，用 `data:` URI 會被 CSP 擋下）解鎖，之後換 `src`。`ended` 時接下一句；句間停頓只在頁面可見時用計時器插入（背景時計時器會被凍結，直接接）。後 3 句用 `/api/tts/speak` 的 `priority:'prefetch'` 先生成，並 `fetch` 一次讓 Service Worker 存起來。換 `src` 後重設 `playbackRate`（iOS 會重設）並開 `preservesPitch`。
- **等待與失敗**（2026-11-16 體驗審計）：解鎖用的靜音檔播放時不清掉等待狀態，第一句生成中一律顯示「生成中…」，超過 8 秒（`TTS_SLOW_WAIT_MS`）改顯示「朗讀服務暖機或忙碌中」。一句失敗時 `ttsRecover()` 先自動重試（`TTS_RETRY_MS` 5／15／35 秒；最後一次要等過伺服器 30 秒的失敗記憶），仍失敗就略過並播報一次；前一句已放棄時後面的句子只再試一次；連續 3 句失敗、服務連不上或網路中斷才停（Media Session 改為暫停，鎖屏按播放即重試）。伺服器回 `login`（訪客不能生成）時錯誤列顯示「登入後繼續」而不是重試，登入成功後 `ttsResumeAfterLogin()` 從那一句接著讀；登入、登出都會重新取得 `/api/tts/status`。
- **長時間聽經**（體驗審計第二批）：切到背景／鎖屏時 `ttsPrefetch()` 改為備好約 2 分鐘的音檔（`TTS_BG_AHEAD_MS`，最多 24 句，每 8 句一批），下一章接上來後再補足；`visibilitychange` 轉 hidden 時立刻擴大一次。一般經文（非聽經目錄）每換一句把行號記進 `STORAGE_KEYS.TTS_RESUME`（每篇一筆、最多 60 篇、30 秒內同一行不重寫），整篇讀完才清掉；朗讀選單第一項「從上次位置繼續」、首頁 `#homeResume`「繼續聽：<經名>」（點擊內先解鎖再開經）。播放列與進度滑桿顯示「約剩 N 分鐘」（`ttsRemainingMs()`：已載入的句子用實際字數或已生成的長度，未載入的章用 `/api/tts/doc` 章節表的字數，每字約 0.25 秒，除以語速）；總句數還沒算完時不再顯示「57+」。
- **入口與互動**（體驗審計第三批）：右上角只有一顆喇叭 `#ttsStartBtn`（2026-11-17 起取消旁邊的 ▾ 與一按就讀的 `#ttsQuickBtn`）：一按就開朗讀選單（menu button：`aria-haspopup="menu"`、`aria-expanded`，Enter／Space／↓ 開、Esc 關並把焦點還給喇叭）。選單第一項就是原本喇叭的動作：朗讀中是「暫停朗讀／繼續朗讀」，沒在讀時是「從這裡讀到結尾」，其次「從上次位置繼續」。喇叭的名稱跟著狀態切換（「朗讀選單（朗讀中）」等），播放中亮起；Alt+R 仍可不開選單直接開始／暫停。第一次看到入口時 `#ttsHint` 提示一次（`mdWebview-tts-hint-seen`，按過喇叭或「知道了」就不再出現）。播放中點一下內文的段落（不含連結、按鈕、腳註、選字中），旁邊出現 `#ttsJumpPill`「從這段讀」4 秒（啟動方式 `tap`）。面板進度列下方「這句念錯了」：`POST /api/tts/report {path, i, voice, note}`（同源、每 IP 每小時 20 次；文字由伺服器從原檔取，備註 ≤ 60 字並去掉角括號），存進 `tts.db` 的 `reports`（同一句合併計數，最多 500 筆）；後台「讀音校正」頁的「讀者回報」表可試聽、放進試聽欄、標為已處理（`GET /api/admin/tts/reports`、`POST /api/admin/tts/reports/delete`）。寬螢幕（≥ 900px）面板分兩欄、高度上限 52vh，展開時若蓋住目前句就把內文捲到播放列上方。
- **朗讀本節**：遇到同級或更高級的標題就停；本節可能跨好幾章，`ttsFillSection()` 在背景把句子接上來，「第 N／M 句」才算得出本節的總數。從目前位置朗讀則讀到底，自動接下一章。
- **跟讀高亮**：`mdw-tts-current`（淡朱底色＋朱筆底線）。用該句的 `line`／`endLine` 在 `buildHighlightTextIndex()`（與劃重點共用）的文字裡找，去掉空白比對，找不到就退回整行；內文重畫（虛擬捲動、繁簡切換）時由劃重點的 MutationObserver 一併重畫。不支援 Custom Highlight 的瀏覽器在該區塊加 `.tts-line-current`。跟讀捲動只在句子離開視窗中段時才捲；使用者自己捲動（wheel／touchmove）後 4 秒內不跟，播放列出現「回到朗讀位置」。`prefers-reduced-motion` 時不平滑捲動。
- **無障礙**：播放列 `<section aria-label="朗讀播放器">`（地標）＋略過連結；播放／暫停是同一顆按鈕切換 `aria-label`；進度與語速是 `input[type=range]`，`aria-valuetext`「第 N 句，共 M 句」「1.2 倍」；音色用原生 `<select>`；只有一個 `aria-live="polite"` 的狀態區，只在使用者操作後寫入（已暫停、語速、朗讀範圍已延伸、無法連到朗讀服務），換句時不播報。高亮純視覺，不移動焦點。
- **Media Session**：`play`／`pause`／`previoustrack`／`nexttrack`／`stop`；`metadata` 是經名、目前章名、站名與音色、網站圖示。
- **個人偏好**：`STORAGE_KEYS.TTS_PREFS`＝`{ voice, rate, follow, shortcuts, exact }`，納入偏好匯出入（`preferences.tts`）。語速 0.7–2 倍，0＝用音色的預設語速。
- **Service Worker**：`/api/tts/audio/<sha>` 走 Cache-First，快取名 `mdwebview-tts-v1` 不綁 app 版本（`activate` 只清 `mdwebview-shell-`／`mdwebview-content-` 開頭的舊快取），最多 6000 筆（約 240 MB）。快取裡存完整的 200，`<audio>` 的 Range 請求由 SW 切出 206／416（`parseTtsRange` 與伺服器的 `parseByteRange` 有對照測試）。
- **介面字串**：照本專案慣例直接寫在 `index.html`／`app.js`，簡體顯示由 `display-script.js` 即時轉換；沒有需要依語系改寫措辭的字串，所以沒有加進 `i18n/zh-TW.js`、`zh-CN.js`。

- **展開面板（2026-11-15 改版）**：由上而下＝進度（滑桿＋「第 N 句／共 M 句」）→ 音色（原生 radio 疊在膠囊上，名稱單行不斷字、可橫向捲動；`tidyTtsVoiceNames()` 對沒填中文名的音色去掉 `Ref-Audio-`、`male-` 與共同的檔名式前綴）→ 語速 → 「聆聽方式」分組清單（誦經模式、睡眠計時、離線收聽、「更多朗讀設定」）。2026-11-17 介面審計後：面板不再有「更多設定」開關與「停止朗讀」按鈕；選取朗讀、讀完接下一篇、跟著捲動、快捷鍵等偏好集中在偏好設定的「🔊 朗讀」分頁（`#pane-tts`，網站沒開朗讀時隱藏），「更多朗讀設定」直接打開那一頁。停止一律用播放列的 ✕（最窄的手機改把語速收進面板，✕ 一定在）；進度列下方只留「第 N 句」與「這句念錯了」，剩餘時間只在播放列；手機的「回到朗讀位置」浮在播放列上方。語速全站寫「N 倍」。間距 4／8／12／16／20／24，群組圓角 12，全部走主題變數。

- **朗讀選取後繼續往下讀**（`prefs.selContinue`，預設開；偏好設定「朗讀」分頁可關）：選取的句子讀完時，`ttsContinueAfterSelection()` 用最後一句的行號向 `/api/tts/doc?line=` 要那一章，接上序號比它大的句子、清掉 `endIndex`／`stopAtUnit`／選取標記，之後照一般朗讀接下一批、下一章，以及「讀完接下一篇」。

- **右上角朗讀選單**（`#ttsStartBtn` menu button＋`#ttsStartMenu` role=menu，`setupTtsStartMenu()`）：v5.3.0（#366）起第一層只留「從這裡讀到結尾」「朗讀本節」「從頭朗讀整篇」與「更多…」（朗讀中的暫停／繼續、有紀錄時的從上次位置繼續照舊在第一層），其餘收進「更多…」就地展開，有選取文字時自動展開，方向鍵只在看得到的項目間移動（`tests/test-tts-menu-simplify.test.js`）。完整項目：暫停／繼續（朗讀中才出現）、從這裡讀到結尾、朗讀本節（畫面上第一行所在的節，`ttsStartSectionHere()`）、朗讀本句（有選取＝只讀選取，`selOnly` 不往下接；沒選取＝畫面上第一句，`endIndex` 設成那一句）、從頭朗讀整篇、讀完接下一篇（menuitemcheckbox，選單不關）、睡眠計時（menuitemradio：關／15／30／60 分／本節）、誦經模式、播放面板與設定。開選單時先存下內文的選取（點選單時有些瀏覽器會清掉）。↑↓／Home／End 移動、Esc 關閉並把焦點還給按鈕、點外面關閉。標題旁的喇叭仍是一按就朗讀本節。

- **使用統計（數據分析）**：讀者端 `ttsTrack()` 以 `POST /api/tts/event`（同源、每 IP 每分鐘 120 筆）送匿名事件：`start`（啟動方式白名單＋音色代號＋文件路徑，路徑經 `resolveMdPath` 驗證）、`listen`（累積的收聽毫秒與句數，每分鐘或停止／切到背景時送）、`feature`（睡眠計時、讀完接下一篇、誦經、離線下載、固定音色、播放面板、換音色）、`end`（讀完／停止／睡眠計時）。伺服器只按日彙總進 `tts.db` 的 `usage(day, kind, key, n)`；當日收聽人數用「每日隨機鹽（只在記憶體）＋IP＋UA」的雜湊在 `listeners` 去重，雜湊兩天後刪除，彙總保留 400 天。後台 `GET /api/admin/tts/analytics?range=` 合併 `usage` 與既有的 `stats`（快取命中、生成數、生成時間、失敗），數據分析頁的「朗讀」區塊顯示指標卡、每日趨勢、啟動方式／音色／功能／結束方式分布與熱門文件。另有按小時明細 `usage_hourly`（UTC 整點，保留 60 天，與每日彙總同時寫入）：`range=1d` 回傳最近 24 小時、每小時一格（小時標籤用後台時區），升級前沒有按小時明細的期間改用每日彙總並標「概估」（#298）。趨勢圖用後台共用的互動圖表，hover 顯示播放句數、收聽時間、快取命中、新生成、失敗（#330）。每日／每週報表信也有「🔊 朗讀」段落（朗讀次數、收聽人數與時間、播放句數、快取命中率、生成與失敗、每小時或每日圖、音色、啟動方式、熱門文件、結束方式與功能、快取容量）。

- **語速與強調色**：面板的語速常用鍵是 0.85／1／1.1／1.25 倍（#271）。跟讀高亮與播放鍵的強調色依主題各自設定（`style.css` 的 `--tts-accent`／`--tts-accent-text`）：素紙沉朱、禪風焦茶、霧灰黛藍、月白青瓷、竹青青黛；夜藍燭金、苔夜水青、Gruvbox 麥黃；按鈕上的字用該主題的紙色 `--bg-primary`（#307、#308）。測試逐主題檢查對比（淡底上的字 ≥ 4.5:1）。

### 24.11b 聽經時劃下這句（2026-12-20，UI/UX 報告第 9 項）

播放列左邊（語速、音色旁）的 `#ttsMarkBtn`「劃線」與 Alt+H：用目前跟讀高亮的範圍（`ttsRt.lastRange`）呼叫 `createHighlightFromRange(…, 'y', { quiet: true })`，建一處黃色劃線（沒加書籤時照舊自動加），隔天就進首頁「今日複習」。只在畫面是朗讀的那一篇、而且找得到正在念的句子時出現；同一句劃過寫「已劃線」並停用（`ttsRt.markedKey`）。鎖定畫面與耳機（Media Session）沒有自訂按鈕可用，所以這顆只在網頁上。測試 `tests/test-tts-mark.test.js`。

### 24.12 後台頁與預先生成（第四階段）

- **後台「朗讀（TTS）」頁**（`app.js` §21.8，`#adminPaneTts`，`#admin/tts`）：朗讀服務（開關、伺服器網址、模型下拉、連線與 ffmpeg 狀態、「重新檢查連線」）、音色（audio.cpp 回報的名稱＋已存的白名單：開放、預設、中文名、標籤、預設語速、版本 `rev`、試聽）、朗讀規則與限額、讀音字典（編輯、存檔、套字典試聽一句）、音檔快取（用量、近 7 天命中率、清除單篇或全部、上限）、預先生成。前三張卡片走底部儲存列（`data-save="tts"`，「儲存並檢查」）；字典、清除、預先生成是立即動作（`data-no-dirty`）。開後台時各頁一起載入容易撞到每秒 30 次的 API 限流，這一頁的請求依序送出並在 429 時重試（`ttsAdminApi`）。
- **狀態燈**：開放朗讀但連不上、或模型不在 audio.cpp 上 → 紅燈；沒有開放音色、沒有 ffmpeg → 黃燈。總覽載入時一併查詢，列入「待處理」；系統狀態頁標題列有朗讀服務的小燈（`#hwTtsStatus`）。健康檢查除了 `/health` 也比對 `/v1/models`：audio.cpp 換成別的模型時（`max_loaded_models` 會把舊的卸載），`available:false`，讀者端顯示「朗讀服務暫時無法使用」，已快取的照常播。
- **換音色時撤銷排隊**（v4.36 後）：佇列裡每個工作記下誰在等它（`owners`：listener → gen；預生成工作是 `job:<id>`；沒帶 listener 的舊版前端與後台試聽算背景工作，一律跑完）。同一位讀者送來較新的 gen（前端 `ttsBumpToken()`：換音色、換段落、跳句、停止都會加一，並中斷還在等的 fetch、呼叫 `/api/tts/cancel`），他較舊的認領就撤掉；沒有人等、還沒送出的句子直接移出佇列（`queue.cancelled` 計數），不再送到 audio.cpp。讀者的請求被中斷（關頁、斷線）且 3 秒內沒有新請求，撤銷他全部的認領。**已經送到 audio.cpp 的那一句不中斷**：實測 audio.cpp 在呼叫端斷線後仍把那一句生成完（之後才寫入失敗，log 出現 `failed to send … socket send failed`），中斷上游省不到時間，只會丟掉成果、讓下一句在 audio.cpp 裡跟它重疊排隊；所以讓它跑完、存進快取，換回原音色時直接命中。別的讀者、離線下載（自己的 listener）或預生成工作也在等的句子不受影響；只剩預生成在等時退回 `bulk` 優先序。管理員暫停／取消預生成工作時，排隊中的那一句也一併撤掉；同範圍、同音色、未完成的工作不重複建立。
- **預先生成**（`lib/tts.js` `runJobs`）：工作存在 `tts.db` 的 `jobs` 表（`scope`、`voice`、`pin`、`state`：queued／running／paused／done／cancelled、檔案清單、進度）。同時只跑一個工作，逐句以最低的 `bulk` 優先序排入佇列，讀者的請求永遠排在前面；但並行數為 1 時，讀者最多要等正在生成的那一句（幾秒）。已快取的句子直接略過；服務中斷時每 30 秒重試、不把句子算失敗；暫停／取消每一句都檢查；重開機後從斷點接著做。資料夾最多 5000 篇。`pin` 的工作把生成與已存在的音檔都加上 `FLAG_PIN`（4），LRU 清理不刪。
- **排隊、暫停與取代**（#281、#296）：暫停的工作存好進度就讓出執行，其他工作照常跑，繼續時排回佇列；`jobs.unit_index` 記到第幾句，暫停或重開機後從同一句接著做，已處理句數不重複計算；釘選隨進度補上。已暫停的同一個工作再按開始＝繼續。同一範圍、同一音色還沒做完的舊工作，在範圍內容變了（例如改過聽經目錄）或釘選設定不同時由新工作取代（取消後移除），後台不會同一個音色出現兩列。後台列表依 生成中 → 排隊中 → 已暫停 → 已結束 排序，進行中的工作顯示「原本已有」句數（看得出快取有被用上）。edge-tts 音色的工作不等 audio.cpp 恢復。
- **進度用句數**（#334）：`GET /api/admin/tts/jobs` 每個工作附 `sentencesTotal`（範圍內要處理的句數，和「已處理」同一算法；背景計算、記 5 分鐘；完成的工作＝實際處理句數；還沒算好時為 `null`）。朗讀頁工作清單與總覽卡片都顯示「已處理 x／y 句（z%）」，不再用「第幾部經」。
- **排除清單**（#352）：朗讀頁「🚫 不預先生成的經論」，用經名或路徑搜尋（和首頁找經同一套比對，資料夾名稱相符的排最前），點一下就加入並存檔，清單上 ✕ 移除；也可直接輸入完整路徑「加入排除」。存在 `settings.tts.pregenExclude`（§24.6）；聽經目錄估算表標示「已排除 N 部」。測試 `tests/test-tts-pregen-exclude-ui.test.js`。
- **總覽卡片**（#330）：後台總覽在有生成中、排隊或暫停的工作時多一張「朗讀預先生成」卡片，可單筆或全部暫停／繼續，每 5 秒更新。
- **讀音訂正後補生成**（#280）：儲存讀音字典或開關內建表後，`GET|POST /api/admin/tts/refresh`（`action: scan|apply`）比對曾預先生成過的範圍（依音色＋釘選分組），列出改了哪些詞、受影響與缺少的句數；「補生成」每組排一個工作（範圍名「讀音訂正補生成」），舊的釘選音檔改為不釘選（不刪，交給 LRU）。快取鍵含口語化後的文字，所以改過讀音的句子不會播到舊音檔；改詞清單只在記憶體，重開機後消失。
- **讀者端音色卡片**：面板裡的音色是原生 radio 組成的卡片（`role="radiogroup"`），有管理員產生過的試聽檔就附試聽鈕（另一個 `Audio`，會先暫停朗讀）。「這部經固定用這個音色」存在 `TTS_PREFS.byPath`（最多 300 篇），開這部經時優先於一般偏好。

### 24.13 誦經模式、睡眠計時、離線下載、接續下一篇（第五階段）

- **誦經模式**（B 方案，`#ttsChant`）：全螢幕大字跟讀，目前句放大置中（換句時淡入，`prefers-reduced-motion` 時不動），前後句淡化並 `aria-hidden`；按鈕播放 76px、上下句 56px、離開 44px 以上；底部是經名、第 N／M 句、音色、睡眠計時。`role="dialog" aria-modal="true"`，開啟時 `.app` 與播放列設 `inert`、焦點移到播放鍵、Tab 留在對話框內；Esc 或「離開」關閉並把焦點還給開啟前的元素（被藏起時退回播放鍵），畫面捲回朗讀位置。
- **睡眠計時**：15／30／60 分或「讀完本節」（下一個標題前停）。前景用計時器準時停（讓這一句讀完）；背景時計時器會被凍結，所以每換一句也檢查一次時間。剩餘時間顯示在播放列與誦經模式。不存檔，每次朗讀重設。
- **接續下一篇**（偏好 `continueNext`，預設關）：整篇讀完（沒有更多章節、不是選取朗讀或朗讀本節）就開目錄樹中同一資料夾的下一篇，從頭讀。目前沒有依科判的前後科跨篇。
- **離線下載整篇**：面板的「下載整篇以離線收聽」逐章取得目前音色下的所有句子，先估算大小並確認；還沒生成的句子以 `prefetch` 優先序生成（受訪客與限額規則限制），再把音檔存進 `mdwebview-tts-offline-v1`（與一般播放留下的 `mdwebview-tts-v1` 分開，SW 不自動清理、先從這裡找）。紀錄存在 `STORAGE_KEYS.TTS_OFFLINE`（`'<音色>|<路徑>'` → `{ shas, bytes, at, docKeys }`），「移除離線檔」只刪沒有被其他下載用到的音檔與經文。
  - 斷網後要能打開、能照斷句念（2026-12 修正；以前只存音檔，斷網一開經就是「目前沒有網路」、朗讀鈕消失）：下載時同一個快取也存 **斷句表**（`/offline/tts-doc?path=&voice=`，`ttsAllSentences` 收集的整篇 `/api/tts/doc` 結果）、**經文**（小檔 `/api/render`，大檔 `/api/section-index`＋每一段 `/api/render-chunk`）、**科判**（`/api/kepan`）。鍵一律是 `offlineCacheKey()`／sw.js `offlineKey()`：路徑＋排序過的參數、去掉 `line`。
  - SW：經文類（`CONTENT_PATHS`）網路與一般快取都沒有時，再找這個下載快取。`/api/tree`、`/api/tts/status`、`/api/tts/silence.wav`、`/api/listen/catalog`、`/api/listen/ready`、`/api/suggest-list`（`STATE_PATHS`）走 network-first，最後一份存在不綁版本的 `mdwebview-state-v1`（升版不清）。
  - 前端：`ttsApi` 斷網時把 `/api/tts/doc`、`/api/tts/resolve` 交給 `ttsOfflineApi`，用斷句表照 `handleDoc`／`handleResolve` 的規則回答（一次給整章）；`/api/tts/status` 連不上時沿用 `STORAGE_KEYS.TTS_STATUS_LAST`。舊版的下載（沒有 `docKeys`）在面板上會請使用者再按一次「下載」補存經文（音檔不重抓）。

### 24.14 無障礙（第六階段）

定位：盲人讀者本來就有 VoiceOver，朗讀對他們的價值是更自然的音色、佛學名詞讀音正確、可長時間背景聽經與鎖屏控制。原則是**不和 VoiceOver 搶話、所有功能都能不看螢幕完成**。

- **入口不依賴選字**：右上角「從目前位置朗讀」、內文每個標題後與大綱每一列的「朗讀本節」（`aria-label="朗讀本節：<標題>"`，觸控時一直可見、點擊範圍 ≥44pt）、Alt+R。
- **地標與結構**：播放列是有名稱的 `<section>`＋「跳到朗讀播放器」略過連結；誦經模式是 `aria-modal` 對話框（背景 `inert`、焦點圈、Esc、焦點歸還）。
- **控制元件**：播放／暫停是同一顆按鈕切換名稱；進度與語速是 slider，`aria-valuetext` 用中文；音色是原生 radio 卡片；所有圖示按鈕都有中文名稱。
- **不打斷音訊**：只有一個 polite 狀態區，只在使用者操作後播報；換句時不播報、不移動焦點。偏好「讓 VoiceOver 焦點跟著目前的句子」（預設關）開啟時才把焦點移到該段落（`preventScroll`）。
- **語言**：`#markdownBody` 與誦經模式依繁簡顯示標 `lang="zh-Hant"`／`zh-Hans`。
- **偏好設定**：設定視窗「閱讀」頁有完整的朗讀區（預設音色、語速、睡眠計時預設、跟讀捲動、焦點跟隨、讀完接下一篇、快捷鍵），與播放面板同步，納入偏好匯出入。
- **低視力**：觸控目標 ≥ 44pt；播放列字級用 `font: -apple-system-body`（跟隨系統文字大小）；`prefers-contrast: more`、`forced-colors`、`prefers-reduced-motion` 都有對應；亮色主題朱色對比由測試把關。
- **實機檢核**：VoiceOver（macOS Safari、iOS／iPadOS Safari 與加到主畫面的 PWA）的流程檢核表在 PR #216 的說明裡；這部分需要真機，內建瀏覽器與自動測試做不到。

### 24.15 讀音表的維護（`lib/tts-lexicon-buddhist.txt`）

drama3 是大陸訓練的模型，多音字、佛門讀音、異體字常念錯。改讀只在送進語音合成前把字換成「同音而讀音單一的字」（`spoken`），**畫面上的經文不變**。三層字典由下而上疊：罕見字表（§26.2，逐字）→ 內建佛經讀音表（本檔，約 1,540 條）→ 管理員的自訂字典（`tts-lexicon.txt`，同一個詞以自訂為準；「詞｜詞」＝停用該條）。

- **格式**：一行「詞｜改讀為｜注音｜依據」。依據以教育部《重編國語辭典修訂本》為主（附條目 ID），辭典未收者依佛門誦讀慣例；每批規則前有 `# ──` 註解說明日期、來源與使用者決定。
- **讀音原則**（使用者 2026-11-18 決定）：兩岸讀音不同時**預設用臺灣（教育部）讀音**，個別字詞另行指定。指定保留 drama3（大陸）讀法、不收進表的：供養、忍辱、播、應供、名聞、義疏、法華經、善行、飯食、唵、阿彌陀。替代字要用臺灣讀音、而且本身**只有一個讀音**（不選多音字）；多音字只改整個詞，不改單字（例：測度→測跺、傍人→庞人）。
- **替代字的來源**：同音常用字；繁簡一對一、兩岸同音的字可改用簡體字形（drama3 念簡體字比較準，#310、#318；不可整篇轉簡體，實測只有約 71% 有效）；異體字換正字（#309）。每個替代字都用「單字連念五次＋語音辨識（qwen3-asr）」實測 drama3 念對，聽經目錄的條目再經使用者手機試聽 A/B 確認（#321、#322、#329）。
- **順序依賴（重要）**：程式只跑一輪，但規則一條接一條照順序套——長的詞先、同長度照檔案由上到下；每條處理的是前一條改完的文字。所以「改讀為」裡的字若剛好是排在後面另一條規則的「詞」，就會被轉兩次（例：吷→謔，後面又有 謔→虐，結果吷變成虐）。寫新規則時：
  1. 優先讓「改讀為」避開本表（及罕見字表）已有規則的字，或直接寫成那個字的最終讀法。
  2. 避免不了、又要保留那個字本身讀音的，寫在檔尾 `# ════════ 最後區段` 標題之後（目前是 謔→虐 與 吷／泬／烕→謔 一組）。
  3. 每條都加進 `tests/fixtures/tts-lexicon-must-keep.txt`（約 1,560 行）。`tests/test-tts-lexicon-must-keep.test.js` 檢查：列在清單上的讀法都還在（防止合併時被洗掉，曾因 #243 沒合併而遺失 縛→父、闇→暗）、前面規則的輸出不含後面規則的詞、最後區段的順序沒被調換。
- **罕見字表不能整份重產**：`lib/tts-lexicon-rare.txt` 經過人工改寫（#316 把 25 字改成最終讀法、#315／#319 依實測與漢典補了約 2,000 字的讀音），`tools/rare-chars/build-readings.py` 重跑會洗掉這些手改與依據欄；合併衝突要逐行手解。目前仍有約 1,335 字標「-」（略過不讀），多為咒語用字。
- **改完之後**：存檔（或合併新版）後讀音表版本改變，文件斷句快取重算；只有含改動字詞的句子快取鍵改變。已預先生成的範圍用後台的「補生成」（§24.12）只重做這些句子。

## 25. 聽經目錄

一般讀者不會從七千多篇的檔案樹裡找經來聽。聽經目錄是一份管理員挑選的經目（分類 → 經 → 品／卷），點一品就用 §24 的朗讀從那裡開始讀。**不另做播放器**：讀誦就是「開啟經文 → `ttsStartFromLine(line, false, { stopLine })`」。

### 25.1 資料（`config.settings.listenCatalog`，跟著設定備份）

```
{ categories: [{ id, name, note }],
  items: [{ id, name, sub, cat, path, enabled, split, range, parts, trim }], updatedAt }
```

- `split`：`auto`（有兩個以上的品就依品、卷當分組；否則依卷）、`juan`、`none`、`manual`。
- `range`：節錄（普門品＝法華經第二十五品）：`{ from: 錨點, to: 錨點|null }`，`to` 不含。
- `trim`（預設 `true`）：自動略過經名前他人寫的序、經末的後序／題記／品目清單（§25.2a）。`false`＝整個範圍都讀。
- `parts`：自動模式只存覆寫（改名 `title`、不收錄 `on:false`）；手動模式就是分段本身。
- **錨點** `{ head, line }`＝該段開頭的文字（去空白）＋存檔時的行號。檔案改版後先找文字完全相同、離原行號最近的單位，再找以它開頭的；都找不到就回報問題（後台黃燈），不會默默讀錯地方。
- 沒有存過時用 `DEFAULT_ITEMS`（15 部常誦經，6 類；檔案不在經文庫裡的自動略過）。已存過目錄的站不受預設變動影響，要在後台改或「重設為預設」。手動分段用於品名不含「品」字的獨立行（例如壇經「行由第一」），偵測不到時由管理員自己切。

### 25.2 品卷偵測（`lib/listen-catalog.js`）

斷句沿用朗讀的 `tts.loadDoc()`（同一份標準句與記憶體快取），所以起點行號、字數都和實際朗讀一致。只看 `kind:'heading'` 的單位（`#` 標題或 strict 的卷品文字行）：`…卷第N`／`卷上中下` 是卷（與上一個卷號相同的是卷尾，略過），`…品第N(之N)` 或八字內的 `…第N` 是品。名稱去掉三字以上的經名前綴（「妙法蓮華經方便品第二」→「方便品第二」，「持經品」不動）。每段長度＝到下一段（不收錄的段仍是邊界）之間可朗讀的字數，第一段之前的經名與譯者算在第一段。解析結果依「項目設定＋檔案簽章」快取。

實測（真實語料）：法華 7 卷 28 品、大品般若（T0223）27 卷 90 品（品名尾端的「(丹本…)」校勘夾注偵測時不看、顯示時去掉）、地藏 13 品、維摩 14 品、楞嚴 10 卷、無量壽 2 卷、八十華嚴 80 卷約 40 品、四十華嚴 40 卷；心經、金剛、阿彌陀、藥師、觀無量壽、圓覺、遺教、八大人覺、盂蘭盆沒有品卷標題，整部一段。

### 25.2a 經文起訖（`autoBounds`，`trim` 沒關時）

大正藏檔案常在經名前放他人寫的序（心經的明太祖御製序與慧忠序、法華經的永樂御製序與道宣弘傳序、觀無量壽佛經的御製無量壽佛贊），經名之後又有後序、題記與 CBETA 附的品目清單（「1 序品」…）。這些都不讀：

- 起點＝檔案開頭 400 個可朗讀單位內，第一個獨立成行、沒有句讀、以「譯」（或「譯重頌／譯長行／譯…筆受」）結尾的譯者行，連同緊鄰在前的經名、造論者短行（最多三行，碰到序題或日期停）。經名後的夾注「(一名…，…)」不算句讀。譯者行之前若已出現品題或「如是我聞／我聞如是／聞如是」（例如中阿含卷一的長譯者行），不動起點。找不到譯者行也不動（例如壇經，請改用節錄）。「述」「撰」的序作者行不算。
- 終點＝起點之後最後一個「經名行」：去掉夾注後和開頭經名（去掉卷號）相同，或以 `卷第N`／`卷上中下` 結尾（不含「品」）。之後還有可朗讀的字才截掉。
- 節錄指定了 `from` 就不找起點；指定了 `to` 就整個不套用。
- 只改讀的範圍（`line`／`endLine`），不改斷句，所以已生成的音檔不受影響；預先生成與覆蓋率都跟著新範圍走。後台編輯區顯示略過了哪幾行、約幾字（`status[id].skipped` / `detect().resolved.skipped`）。
- 經文中間插入的序（`midSkips`）：起訖之間獨立成行、以「序」結尾的標題行，到下一個 `heading` 單位之前都不讀（下一個標題在 120 個可朗讀單位內才算）。例：法華經第 3169–3178 行，妙音品與普門品之間的永樂御製普門品序。讀者目錄每部經帶 `skip: [[起行, 止行), …]`，前端 `ttsRt.skipLines` 讓 `ttsPlayable()` 排除這些行（句數、剩餘時間、預取都跟著）；預先生成把一部經拆成幾段 `{ p, from, to }`，覆蓋率依段加總（`readSegments` / `coverageOf`）。字數與品長度都扣掉略過的字。
- 使用者決定（2026-11-24）：經文前非正文的序都跳過；阿彌陀經經末的往生咒與註記保留（最後的經名行「佛說阿彌陀經卷第一」在咒之後，自然保留）；金剛經經末的「真言」不讀。
- 全大正藏試跑（`/Users/jm/SyncDev/mdview/.tts-audit-tmp/preface/out.tsv`）：約 106 部略過經前內容（多為序、翻譯之記、御製讚），95 部由「…序」標題規則略過一段（多數在檔頭、沒有譯者行的注疏，也有法華經這種夾在中間的）；少數密教儀軌在經名與譯者行之間夾一行說明時，經名也一起略過（約 25–90 字）。

### 25.3 API

| 路由 | 說明 |
|---|---|
| `GET /api/listen/catalog` | 讀者端：`{ categories, items: [{ id, name, sub, cat, path, line, endLine, lastLine, chars, unit, parts: [{ t, juan, line, endLine, chars }] }] }`。只列顯示中且檔案存在的經；空的分類不列。`endLine`＝停止的行（不含），0＝讀到檔尾 |
| `GET /api/listen/ready?voice=` | 讀者端：每部經在該音色下已生成的百分比 `{ available, items: { <id>: 0–100 } }`，依音色快取 10 分鐘。前端只在 `canGenerate:false`（訪客）時查詢，在目錄上標「可直接聽」「已備好 N%」「登入後可聽」 |
| `GET /api/admin/listen/catalog` | 後台：完整目錄＋每部經的解析結果與問題（`status[id].issues`：`missing`、`range-start`、`range-end`、`part:<文字>`） |
| `POST /api/admin/listen/catalog {catalog}` | 先 `validateCatalog()`：有錯誤回 400 `{ code:'INVALID_CATALOG', errors, warnings }` 不存；再存檔（`sanitizeCatalog`：沒有名稱或不是 `.md` 的丟掉、未知分類歸第一類、id 重複會換掉；上限 200 部、每部 400 段、30 類） |
| `POST /api/admin/listen/catalog/reset` | 回到預設經目 |
| `POST /api/admin/listen/detect {path, split, range, parts}` | 不存檔，依目前（還沒存的）設定偵測；另回傳所有可當錨點的標題與獨立成行的「…第N」，供手動分段與節錄挑選 |
| `GET /api/admin/listen/coverage?voice=` | 每部經在某音色下已生成幾句（`tts.coverage()`，重複句只算一次） |

預先生成沿用 `/api/admin/tts/jobs`：`scope` 是單篇路徑，或 `listen:catalog`（目錄裡所有顯示中的經）。匿名的 `/api/admin/status` 不回傳 `listenCatalog`。

### 25.4 讀者端（`app.js` §17d、`index.html` `#listenView`、`style.css` §27d）

- 網址 `/?listen`（`parseUrlParams` → `isListen`），內容在 `#content` 裡（`goHome(false)` 後藏起首頁）；`openFile()` 與 `goHome()` 都會 `closeListenView()`。上一頁回到聽經頁。
- 入口：首頁膠囊「🎧 聽經」與右上角朗讀選單「聽經目錄…」，網站有開朗讀且目錄有經時才出現。
- 每部經一張卡：從頭讀誦、選擇品（N）、看經文；展開後品依卷分組。「點一品：讀到經末／只讀這品」存在 `STORAGE_KEYS.LISTEN_PREFS`。
- 播放：`listenPlay()` 先開經文，設 `ttsRt.nextListen`（`ttsResetSession()` 收下成 `ttsRt.listen`），再 `ttsStartFromLine(line, false, { stopLine })`。`stopLine`＝只讀這品時的下一品起點，或節錄的終點；`ttsFillToLine()` 在背景把句子接到那一行，「第 N／M 句」才有總數。聽經的經讀完就停（不接同資料夾的下一篇），播報「…讀誦圓滿」。
- 進度：`listenOnPlay()` 在每換一句時更新播放列標題（「經名 · 品名」），每換一品或每 5 秒把 `{ part, line, pct, done[] }` 存進 `STORAGE_KEYS.LISTEN_PROGRESS`（最多 200 部）。頁首「繼續收聽」取最近一部沒聽完的；整部聽完記 `times`。
- 長度：可朗讀字數 ÷ 每秒 4.2 字 ÷ 語速，一律標「約」。

### 25.5 無障礙（WAI-ARIA 標準做法）

- `h1`「聽經」（開頁時焦點移到這裡並播報「聽經目錄，N 部經」）→ 分類 `h2` → 每部經 `h3`：轉子的「標題」可逐部跳。
- 品卷是**揭露按鈕**（`aria-expanded`＋`aria-controls`）加有序清單，不用 `role="tree"`：每部經有「讀誦、展開、看經文」多個動作，樹狀項目裡不能放按鈕；揭露＋清單在 iOS VoiceOver 最穩定，清單讓 VoiceOver 自己說「第 N 項，共 M 項」。
- 每一品的按鈕名稱完整：「從閻浮眾生業感品第四開始讀誦，約 10 分鐘，上次聽到這裡」。
- 篩選膠囊是 `aria-pressed` 按鈕組，切換後用 `#a11yLive` 播報「淨土，4 部經」。Esc 在品清單內收起並把焦點還給展開鈕。觸控目標 ≥ 44px；`forced-colors`、`prefers-reduced-motion` 有對應。
- 按下讀誦後開啟經文（PR #234 的做法：焦點到經名標題），另用朗讀的狀態區播報一次「開始讀誦 …」，之後換句不播報。

### 25.6 後台（`app.js` §21.9、`#adminPaneListen`）

「網站」群組的「🎧 聽經目錄」。左邊經目依群組（＝讀者頁的分類）分組，群組直接在清單上編輯：標題列 ✎ 原地改名稱與說明（Enter／Esc／「完成」收起）、⇡⇣ 整組排序、✕ 刪除（裡面還有經時確認後移到相鄰的群組，順序不變）、每組底下「＋ 加入經到「X」」；工具列「＋ 新增群組」。經的 ↑↓ 在群組內排序，排到群組頭尾再按一次就移到上一組的最後／下一組的最前（按鈕是虛線框，`aria-label` 說出目的群組）；右邊改「群組」選單也會把經排到新群組的最後。燈號：綠正常、黃有錨點對不到、紅找不到檔案或要先修正；刪除線＝不顯示。清單上方顯示「N 個群組・N 部經顯示中・全部讀完約 X」（字數用上次儲存時伺服器算的）。存檔前 `lcValidate()`（和伺服器 `validateCatalog()` 同規則，測試用同一批案例比對兩邊）：群組名稱空白或重複、經沒有名稱、檔案不是 `.md`、群組不存在＝錯誤，擋住儲存並列在儲存列上方（點一下跳到那個群組或經）；同檔同段重複、群組沒有顯示中的經＝提醒。存好後清掉讀者頁快取與朗讀頁「預先生成聽經目錄」的舊估算。右邊編輯選取的經（名稱、副標、分類、檔案（`datalist` 列出全部經文）、顯示、範圍、分段方式），品卷表可改名、取消收錄、看起點（連到經文該行），手動模式可從標題清單加一段或刪除。最下面是預先生成這部經（預設音色、可釘選）；整個目錄只有一個入口：按鈕帶到「朗讀（TTS）」頁的 🎧 區（可選音色、先估算）。編輯的是本地副本，按「儲存」才送出（不走底部儲存列，輸入框都標 `data-no-dirty`）。


## 26. 罕見字：顯示與朗讀

大覺藏集語料裡有九千多個 Noto Serif TC 沒有的字（Unicode 擴充 A–I、相容字、部首，如 𤦲、䟽、𦦨），原本顯示成豆腐框，朗讀時 audio.cpp 也念不出來。PR #244 從顯示、分享卡、朗讀三處一起補上。

### 26.1 後備字型 mdRare（`vendor/fonts/rare/`）

- 來源：字雲 Jigmo（CC0，npm `fontpkg-jigmo`）的子集，只收語料中常用字以外的 9,347 字，共 40 塊 woff2、約 2.4 MB。最常出現的 600 字分在 3 個熱門塊（`rare-hot0..2-*`），其餘依碼位切塊（`rare-00..`），每塊在 `rare-font.css` 以 `@font-face` ＋ `unicode-range` 宣告，**瀏覽器只下載頁面上用到的那幾塊**。`font-display: swap`。
- 套用：`style.css` 的 `--cjk-serif`／`--cjk-sans`（含簡體顯示的覆寫）最後一個字型是 `'mdRare'`，常用字仍由 Noto 顯示，只有前面字型都沒有的字才落到 mdRare。`index.html` 以 `vendor/fonts/rare/rare-font.css?v=__APP_VERSION__` 載入。
- 快取：分塊檔名帶 10 碼內容雜湊，`lib/static-cache.js` 的 `HASHED_FONT_RE` 讓它們回 `immutable`（§3 的快取表）；Service Worker 原本的靜態資源快取會收進去，離線可用。
- 分享卡（早安圖）：瀏覽器繪圖前 `document.fonts.load('40px "mdRare"', 句子)`；`share-card.js` 的 `SERIF` 把 mdRare 放在系統宋體之前，罕見字才不會被系統黑體搶先補上。伺服器繪圖（`lib/share-card-server.js`）另外以 `mdRare` 名稱註冊合併成一檔的 `server-rare-<雜湊>.woff2`（約 2 MB）——`@napi-rs/canvas` 同一字型名稱只會用一個檔，分塊行不通（已實測）。後台早安圖狀態多一欄 `rareFont`。
- repo 因此多約 4.5 MB（瀏覽器分塊＋伺服器合併檔）。

### 26.2 朗讀讀音（`lib/tts-lexicon-rare.txt`）

- 9,347 字各一行「字｜改讀為｜讀音｜依據」。最初由工具產生，之後經過人工改寫（#315、#316、#319，見 §24.15），**不可再用 `build-readings.py` 整份重產**。換字依序：語料上下文人工判讀（20 字，`tools/rare-chars/manual.tsv`）→ Unicode 相容字的正字 → 異體正字（教育部《異體字字典》等，資料來自 npm `@mandel59/mojidata`）→ 同音常用字 → 查不到就「-」＝略過不讀。以出現次數計，略過的約 13.5%（3,327 字，多為擴充 F 的咒語用字；這是 PR #244 當時的數字，之後陸續補上讀音，2026-11-29 仍略過約 1,335 字）。例：車𤦲 → 車璩、華嚴經䟽 → 疏、大𦦨肩佛 → 焰、無㝵 → 礙。
- 套用：`tts-segment.js` 的 `oralize()` 多一個 `charMap` 選項，在詞典替換**之後**逐字查表（不走最長詞比對，九千多字也不拖慢）。`lib/tts-lexicon.js` `charMap(useBuiltin)` 與內建佛經讀音表共用 `settings.tts.builtinLexicon` 開關；自訂字典裡寫了讀法的單字（含「字｜字」）優先，該字從 `charMap` 拿掉。
- 快取：`lexicon.version()` 含罕見字表的雜湊，改表會讓文件斷句快取重算；替換只改 `spoken`，所以只有含那些字的句子快取鍵改變、需要重生。後台「讀音校正」頁的說明顯示罕見字表的筆數與略過數（`describe().rare`）。

### 26.3 重建（`tools/rare-chars/`）

語料新增罕見字時照 `tools/rare-chars/README.md`：`scan.py` 掃語料產生 `chars.tsv` → `build-font.py`（用 `fontpkg-jigmo` 切塊、產生 `rare-font.css` 與伺服器合併檔）→ `build-readings.py`（用 `@mandel59/mojidata` 的 `moji.db`，加上 `manual.tsv`）產生 `lib/tts-lexicon-rare.txt`。測試在 `tests/test-rare-chars.test.js`。

## 27. 無障礙（VoiceOver）與螢幕鍵盤

2026-11-15 的 VoiceOver 審計之後分三個 PR 修正（#232、#234、#235），原則是**不改任何視覺樣式與滑鼠操作**，只補語意、焦點與鍵盤操作。朗讀本身的無障礙設計見 §24.14、聽經目錄見 §25.5。驗證方式是 axe（WCAG 2.2 AA）＋Playwright 焦點測試；真機 VoiceOver 檢核仍要人工。

### 27.1 焦點與隱藏（#232，`setupA11yBridges()`）

- 收起的左側欄、辭典、關閉的頁內搜尋框原本只用寬度 0 或 `opacity` 隱藏，Tab 會走進看不見的按鈕；一律加 `visibility: hidden`（淡出動畫保留）。
- 模態視窗（偏好設定、後台、早安圖、登入、帳號、條款、媒體預覽等，`MODAL_IDS`）打開時焦點移入、Tab 不跑到背後，關閉後回到打開它的按鈕（從右上角選單開的回到選單鈕）。書籤抽屜、誦經模式自己管理焦點，不在名單內；視窗自己先聚焦了欄位就不搶。
- 註腳：點註號或「↩」時焦點跟著跳過去（「↩」念「返回正文」）。側欄切換鈕同步 `aria-expanded`；後台燈號 `role="img"`。

### 27.2 樹、分頁、選字選單（#234、#235）

- **樹狀結構**（`setupA11yTrees()`）：檔案樹、本頁大綱、全文搜尋結果原本是 div＋click。渲染之後補 `tree`／`treeitem`、`aria-level`、`aria-expanded`、`aria-setsize`／`aria-posinset`；↑↓、→（展開／下一層）、←（收合／上一層）、Home／End、Enter 開啟；roving tabindex，整棵樹只佔一個 Tab 停駐點。大綱在大檔案時虛擬捲動，靠每列的 key 在重畫後把焦點放回同一列。篩選框與搜尋框按 ↓ 進入結果；`#a11yLive` 播報「找到 N 部／N 個結果」。
- **開經後的焦點**：從檔案樹、搜尋結果、經文連結、首頁、書籤開經後焦點移到經名（從搜尋結果開則到命中的行）；開站自動恢復閱讀位置時不移動。點大綱後焦點跟到該標題。
- **分頁**（`setupA11yTabs()`）：側欄（檔案／搜尋／大綱／科判）與偏好設定分頁是 `tablist`／`tab`／`tabpanel`，←→／Home／End 移動、Enter／空白鍵切換（手動啟用，避免切到搜尋分頁時焦點被搜尋框搶走）。
- **選字選單**：選字後 `#a11yLive` 播報「已選取『…』，按 Alt+M 開啟…選單」；Alt+M 或選單鍵把焦點移進彈窗（`role="toolbar"`），Esc 收起並回到選取的段落。
- **右上角選單**：拿掉不合規範的 `role="menu"`（axe critical），改成一般展開面板（`aria-expanded`／`aria-controls`），主題與繁簡按鈕用 `aria-pressed`。朗讀選單 `#ttsStartMenu` 仍是正規的 menu button（§24.11）。
- **科判樹**：展開鈕念「展開 甲一 序分（分 3 科）」，列有 `aria-level`、`aria-expanded`，目前所在科 `aria-current`；方向鍵操作 2026-12-02 已補（`treeKey`）。

### 27.2a 2026-12-18 第二次 VoiceOver 審計修正

- **開始朗讀後的焦點**：朗讀選單（從這裡讀、朗讀本節、從頭、繼續）與聽經目錄「從頭讀誦」開始後，焦點移到播放列的暫停鍵（`ttsFocusPlayer()`），並播報「開始朗讀 經名」；以前選單收起後焦點掉到 body。
- **心智圖**：Tab／Shift+Tab 在對話框內循環；方向鍵一律標準樹狀鍵（↑↓ 同層、→ 展開／進下層、← 收起／回上層），不跟直排轉向；樹的 `aria-describedby` 指向一段只給螢幕閱讀器的鍵盤說明（`#mmKeysHelp`），「?」說明卡也列出鍵盤；按 E 或「解釋」鈕時焦點移進解釋欄（`#mmXpBody` 是 region）。解釋內文不放 aria-live，換科只用 `#a11yLive` 播報「解釋：科名，約 N 字」。經文與解釋不寫死 `lang`，簡體模式跟著 html 的 zh-Hans。
- **科判列表／大綱列表**：普通巢狀 `<ul>`（不再是 role=tree），每科連結念「科名，第 N 層」，展開鈕念「收起 丙一 明義（底下 2 科）」；切到列表時焦點移到選取的科。
- **側欄科判樹**：列的名稱只念「乙一 略說，分 3 科」（以前把展開鈕、朗讀鈕串在一起）。
- **跳轉連結**（`a11y-extra.js`）：body 第一個元素是「跳到內文」（焦點到主標題），朗讀中第二個是「跳到朗讀播放器」。
- **手機左側抽屜**（`a11y-extra.js`）：開著時 `<main>` 設 inert，從漢堡鈕打開焦點進抽屜，收起時還給漢堡鈕。
- 其他：今日複習句子不再被 aria-label 蓋掉；全文搜尋每處的名稱只放「卷／品／行」、片段當描述，每部經不再是地標；蓮花站名可用鍵盤回首頁；幾處小字對比補到 4.5。測試 `tests/test-voiceover-2026-12.test.js`。

### 27.3 iPad／iPhone 螢幕鍵盤避讓（#242，`app.js` §20a、`style.css` §20a）

- 問題：iOS Safari 開鍵盤時只縮小 `visualViewport`，`100dvh` 的後台外框與 fixed 對話框高度不變，Safari 找不到該捲哪一層，靠下的欄位（例如「讀音校正」的自訂字典）被鍵盤蓋住。
- `setupKeyboardAvoidance()`：文字欄位有焦點且 `innerHeight - visualViewport.height > 120`（且沒有雙指放大）時，`<html>` 加 `.kb-open` 並寫入 `--kb-vv-top`／`--kb-vv-height`；鍵盤打開、高度明顯改變或換欄位時，把焦點欄位捲進每一層捲動容器在鍵盤上方的可見區（比可見區還高的 textarea 頂端對齊）。
- CSS：`.kb-open` 時 `#adminSettingsOverlay`／`.admin-shell`、⌘K 搜尋 `.admin-palette` 與所有 `.modal-overlay` 只佔鍵盤上方；一般對話框改成可捲、卡片靠上。
- Android Chrome 預設會縮小版面、實體鍵盤不縮 `visualViewport`，兩者都不會觸發。
- 測試方式：Chromium 沒有螢幕鍵盤，用 init script 把 `window.visualViewport` 換成高度＝`innerHeight − 鍵盤高` 的假物件再發 `resize`，逐一聚焦後台所有文字欄位檢查是否被蓋住（修正前 iPad 直向 14／31 個，修正後 0）。

## 28. 對讀（2026-12）

同時打開兩篇或三篇，讀者自己選左右或上下（`split-view.js`；樣式在 `style.css` 檔尾「對讀」一段）。第三篇只在 iPad 與電腦上提供，見 28.4。

### 28.1 為什麼第二篇起是同站的內嵌頁

閱讀器從頭到尾是「一頁一篇」：`state.currentFile`、虛擬捲動、大綱、科判、劃線、朗讀、辭典、頁內搜尋都各只有一份狀態，元件也用固定的 id。要在同一頁放第二個閱讀器，等於把這些全部改成可以有兩份。所以：

- 第一篇就是原本的 `#content`，程式不變。外面多兩層 `.reader-split > .split-a`，平常 `display: contents`，版面和沒有它們一樣。
- 第二篇起，每一篇是一個 `<iframe class="split-frame" src="/?pane=1">`，和它前面的分隔線一起由 `addPane()` 加進 `#readerSplit`（`rt.panes[0]`、`rt.panes[1]`），跑同一份程式：大檔分段載入、劃線、註腳、辭典、朗讀都直接能用；內嵌頁的 `@media` 看的是自己的寬度，窄的那一邊自動是手機版面。關掉對讀就移除內嵌頁，記憶體也跟著放掉。
- 代價是多載入一份前端（程式檔走快取）與目錄。`lib/constants.js` 的 CSP 因此加上 `frame-src 'self'`；`frame-ancestors 'self'` 與 `X-Frame-Options: SAMEORIGIN` 不變，別的網站仍不能內嵌本站。反向代理若另外加上 `X-Frame-Options: DENY`，第二篇會開不起來，20 秒後顯示「第二篇打不開」或「第三篇打不開」與再試、結束。

### 28.2 兩邊的分工

- 同源，直接呼叫：內嵌頁 → `window.parent.mdwSplit`（`paneReady`、`paneChanged`、`closeFrame`、`openPickerFor`…）；內嵌頁用自己的 `frameElement` 表明是哪一篇；主頁 → `iframe.contentWindow.mdwPane`（`open`、`info`、`pauseTts`、`closeMenus`）。`detectPane()` 認 `frameElement` 的 class，單獨打開 `/?pane=1` 就是一般首頁。
- **網址與上一頁只由主頁管**：對讀時主頁的 `history.pushState／replaceState` 會補上 `with`、`with2`（第三篇）、`split`；內嵌頁的 `pushState` 改成 `replaceState`。內嵌頁裡換篇，主頁記一筆，按上一頁兩邊一起回去。
- **資料**：書籤、歷程、劃線、排版偏好都在 localStorage，靠 `storage` 事件互相更新（和開兩個分頁一樣；偏好由 `app.js` 的 `applyStoredPref`）。內嵌頁不寫 `LAST_READ_PROGRESS`，下次進站回到的是第一篇。
- **統計**：內嵌頁網址不帶 `?file=`，不會多算一次「分享連結進站」；兩篇的 `/api/render` 各算一次閱讀。
- **朗讀**：每一篇都能讀，一次只有一篇出聲（`onTtsPlay`）。登入一律用主頁的視窗，登入後內嵌頁重新載入、回到原位。

### 28.3 操作

- 入口：頁頂的「對讀」鈕、本篇小卡的「對讀」、相關經論每一部旁的「對讀」。前兩個先開「選一篇」視窗（`#splitPickerOverlay`：相關經論、上下篇、最近讀過、書籤、輸入經名）。
- 每一邊的標題列都有經名與一行小字「T0235・鳩摩羅什譯」（點了開那一篇的小卡）、「⋯」、「✕」（關掉這一篇、留下其他篇；關第一篇時，下一篇搬進原本的閱讀區；提示裡可按「復原」，位置一起回來）。「⋯」裡有放大這一篇、另一篇也跳到同一品、在這一篇裡找字、換一篇、對調等。`#headerActiveFile` 在對讀時搬進 `#splitBarA`，結束後放回。
- 標題列中間：左右／上下、加一篇（`#splitAdd`，開兩篇、又放得下第三篇時才有）、對調（正在讀的那一格和它後面那一格）。方向分寬、窄螢幕（699px）各記一份，預設寬的左右、窄的上下；比例兩種方向各記一份（`mdw-split-v1`），拖分隔線或用方向鍵（Shift 加大、Home／End、Enter 或雙擊回到各半）。
- 左側欄多一列「經文開在 左邊／（中間）／右邊」，跟著最後碰過的那一邊，也可以自己按。
- 寬度一變整篇會重排：`captureSpot`／`restoreSpot` 讓最上面那一行留在原位。
- 打開一篇時回到上次讀到的地方（`openResume`）：歷程、書籤、`MdwReadMap` 三處取時間最新的行號；連結、搜尋結果有指定行號或搜尋詞時照指定的，關掉「記住閱讀進度」時從頭開始。從對讀網址進站時，第一篇也一樣。
- 關掉 App 重開、開新分頁（網址是 `/`）時接回整組對讀：`remember()` 把開著的幾篇記在 localStorage `mdw-split-last`，開站時 `resumeLast()` 取回，但第一篇要和 `LAST_READ_PROGRESS` 是同一篇。結束對讀就清掉；視窗大小和上次不同時改用這個大小記得的排法。平板上三篇被系統中斷過（`busy`）時先只開兩篇。
- 手機在對讀時收起底部分頁列，把高度留給兩篇經文。回首頁就結束對讀；資料夾總覽、搜尋結果開在第一篇那一邊，對讀不中斷。
- 手機直拿只有上下排；整站標題列收起，它的功能在第一篇的「⋯」裡。分隔線用手指只有中間的把手拖得動。
- 還沒做：同步捲動（譯本的段落不一定對得上，要先有科判或段落的對照）。

### 28.4 第三篇：哪些裝置、哪些寬度

- `maxTexts()`：手機一律 2；其他裝置視窗 700px 以上是 3，更窄是 2。`isPhoneDevice()` 先看 User-Agent（iPhone、Android＋Mobile），再看「有觸控而且螢幕短邊不到 600」：iPad 會自稱是 Mac，手機要求「電腦版網站」時也會，只能靠螢幕大小分（iPad 短邊至少 744）。
- **手機**打開三篇的連結：開前兩篇、`with2` 從網址拿掉、提示一句。
- **iPad 分割畫面、縮小的視窗**放不下時，第三篇先收進 `rt.parked`（內嵌頁移除、記住位置、網址還留著），放寬後放回來；收著時關掉一篇，由它補上。
- **方向**：三篇另外記（`wide3`、`mid3`）。沒選過時，900px 以下（iPad 直放）用上下排，更寬就和兩篇一樣；因為加第三篇或轉向而自動換的方向，回到兩篇時改回來。比例也另外記（`lr3`、`tb3`），一條分隔線只動它兩旁的兩格，每一格至少 20%。
- **負擔**：內嵌頁一個好了才開下一個（`mountNext`）。模擬量到三篇一秒內最多 17 個 `/api/` 請求，限速是每個 IP 每秒 30 個；同時開會超過。開著三篇時在 sessionStorage 留 `mdw-split-heavy`，正常離開或切到背景就擦掉；下次進站還在，表示上次被瀏覽器中斷，先只開兩篇。
- 要做第四篇：`MAX_TEXTS`、側欄多一顆按鈕、`lr4`／`tb4` 比例；田字排列要另外寫樣式。

### 28.5 只有一套側欄、筆記與搜尋（2026-12-25）

- **原則**：整頁的工具只有主頁那一套，內容跟著正在讀的那一篇（`rt.active`）。內嵌頁不顯示自己的 ☰、放大鏡、蓮花；快速鍵（Alt B／D／N／Z、`/`、Ctrl F）轉給主頁。主頁對第一篇（`local`）和內嵌頁（`mdwPane`）用同一組函式，`apiOf(slot)` 不必分是哪一篇。
- **大綱／科判**：`split-side.js` 把那一篇自己的側欄面板照樣畫進 `#splitMirror`（id 改放 `data-mid`），點選、輸入、捲動轉回原本的面板處理。改側欄的樣式若用 `#panelToc`、`#panelKepan` 這類 id，要一併顧到 `[data-mid]`。
- **本篇筆記**：`notes-panel.js` 的 `notesTarget()` 不是 null 時，劃線清單、所在科名、找不到原處都向那一篇要，不看主頁自己的副本。
- **位置**：搬動一篇（對調、復原）時帶著 `{ line, top }`；`placeAt` 還原，`holdAt` 在一秒半內再對幾次（科判列、字型會晚一點把經文往下推），讀者一動就停。放大再縮回，中間沒捲動過就直接回到放大前（`zoomSpot`）。
- **同一品**：兩篇的標題都認得出同一個品名才出現「另一篇也跳到…」，譯名不同（善權品／方便品）不猜。

測試：`tests/test-split-view.test.js`（有瀏覽器的機器會多跑版面、對調與復原、側欄與搜尋、手機觸控）。

## 29. 互動網頁（.page.html，2026-12）

有自己的版面與按鈕的頁面（例：金剛經三譯對照，讀者自己選要看哪幾譯）可以放進經文資料夾，原樣打開。

### 29.1 哪些檔案算

檔名結尾是 **`.page.html`** 的才算，例如 `金剛經三譯對照.page.html`，目錄裡顯示「金剛經三譯對照」並標「互動」。一般的 `.html`（另存的網頁、匯出檔）照舊不列、也打不開，所以資料夾裡原有的檔案不會突然冒出來。

| 地方 | 行為 |
|:---|:---|
| 目錄樹、資料夾總覽、上下篇、書籤、歷程、短連結、分享資料夾、統計 | 和經文一樣（節點多一個 `page: 1`；`/api/tree-lite` 也帶） |
| 搜尋 | 「經名相符」與「只比對經名」找得到；內文不進全文索引 |
| `[[ ]]` | 可以指到互動網頁；和經文同名時指經文 |
| 劃線、筆記、本篇筆記、複製、查辭典 | 可以，見 §29.5 |
| 大綱、科判、朗讀、頁內搜尋、只搜本頁 | 不適用：按鈕收起或說明原因。Ctrl/⌘ F 交給瀏覽器自己的尋找 |
| 搜尋引擎 | 列入 sitemap；爬蟲版是標題、簡介與純文字（`describe()`）。頁面本身的網址 `noindex` |
| 離線 | 不快取，斷網時顯示「目前沒有網路」 |

### 29.2 隔離

頁面的程式碰不到網站的 cookie、localStorage、登入、書籤與後台。

- 回應標頭 `Content-Security-Policy: sandbox …`（**沒有** `allow-same-origin`）：瀏覽器把頁面當成另一個來源。內嵌頁的 `sandbox` 屬性是第二道，兩邊的清單要一樣（測試會比對）。**永遠不要加 `allow-same-origin`**，加了等於把整個網站交給頁面。
- 直接打開檔案網址（`Sec-Fetch-Dest: document`）轉回閱讀器；沒送這個標頭的舊瀏覽器拿到的仍是帶 `sandbox` 的回應，一樣隔離。
- CSP 其餘部分：不能連線、不能送表單、不能內嵌別的網頁、不能載入外部程式；換不掉外面的閱讀器（沒有 `allow-top-navigation`）。
- 頁面和閱讀器只用 `postMessage`。`html-page.js` 只收自己那個內嵌頁送來的訊息，內容逐項檢查：站內連結只開目錄裡真的有的檔案，代存的資料只收字串、限 64 KB。

### 29.3 寫頁面的人要知道的

| 項目 | 可以 | 不可以 |
|:---|:---|:---|
| 程式 | 寫在頁面裡的 `<script>`、`onclick` | 外部程式（CDN）、`eval`、連網（`fetch`）、Worker |
| 樣式、字型 | 寫在頁面裡的 `<style>`；Google Fonts；`data:` 字型 | 其他網站的樣式表與字型 |
| 圖片、聲音 | `data:` 或 SVG 直接嵌在檔案裡 | 旁邊的圖檔、別的網站的圖 |
| 記住選擇 | `localStorage` 照平常寫：小幫手換成一份由閱讀器代存的（每頁 64 KB、每台裝置最近 30 頁、不隨帳號同步）。滿了會丟 `QuotaExceededError` | cookie、IndexedDB；`sessionStorage` 只在這次有效 |
| 深淺色 | `<html>` 上的 `data-theme="light"`／`"dark"` 跟著閱讀器，載入前就設好、切換時更新；`color-scheme` 一併設，`light-dark()` 可用 | 靠 `prefers-color-scheme` 判斷（那是裝置的，不是閱讀器的） |
| 和網站同名的主題 | 頁面有設計同名主題時，打開就自動套用、網站換主題時跟著換。名稱用網站的代號 `obsidian-dark`、`obsidian-light`、`paper`、`moon`、`bamboo`、`solarized`、`zen`、`gruvbox`（也認 `night`、`mist`、`moss` 與中文名）；寫法用 `[data-theme="paper"]`（`<html>` 或 `<body>`；別的屬性名如 `[data-t=paper]`，寫了三種以上同名主題也認）、`.theme-paper`、`html.paper`。沒有同名的那幾個主題只給 `light`／`dark`。頁面自己的主題選單（帶 `data-*` 與 `aria-pressed`／`aria-checked` 的按鈕、`<select>`）會跟著標出現在用的；別種選單可聽 `document` 的 `mdview:theme` 事件（`detail.theme`） | 只寫在程式裡、樣式中看不到名稱的主題（用程式逐一改變數）：認不出來 |
| 字級 | 閱讀器的 A＋／A− 會把整頁等比縮放（`zoom`） | — |
| 頁內連結 | `#編號`，黏在頂端的列照常可用 | — |
| 站內經文 | `/?file=路徑&line=行號`、`/?dir=資料夾`，或相對路徑 `T0235.md` | 目錄裡沒有的檔案（會提示找不到） |
| 外部連結 | 自動開新分頁 | 在原地換掉閱讀器 |
| 其他 | 表單元件、`<details>`、`<dialog>`、複製到剪貼簿 | `alert`／`confirm`、下載檔案、送出表單 |

檔案要是 UTF-8、單一檔案、8 MB 以內；手機寬度約 360–430px，對讀時更窄。小幫手的程式在頁面自己的程式之前執行（`<head>` 最前面）。

### 29.4 流程

`openFile()` 換好網址與標題列後交給 `htmlPageMod().open()`：先問 `/api/html-page/info`（找不到、斷網都在這一步顯示錯誤卡），再建立內嵌頁。深淺色、字級、上次的選擇與位置放在內嵌頁的 `name` 裡，頁面第一行程式就讀得到，不會先閃一下別的樣子。讀到幾成由頁面回報，記在歷程、書籤與標題列的進度線；重新打開時回到原位。對讀的每一格都可以是互動網頁。

同名主題由 `lib/html-page-theme.js` 從頁面原始碼找（不執行頁面），隨 `info` 的 `themes` 回來，和網站目前的主題代號一起放進 `name`；套用在 `lib/html-page-bridge.js`。頁面啟動時會套自己預設主題的，跑完再套一次；之後讀者在頁面裡自己選的不動，直到網站換主題或重新打開。

### 29.5 劃線與筆記（2026-12-29）

資料和經文的劃線同一份（`state.highlights`，隨帳號同步，伺服器不用改），`filePath` 是 `….page.html`。小選單、筆記框、本篇筆記側欄、今日複習、匯出都是原本的，只有「讀頁面裡的字」與「畫線」在內嵌頁裡做：

| 在哪裡 | 做什麼 |
|:---|:---|
| `lib/html-page-marks.js`（放進頁面） | 建文字索引（原始碼的換行、縮排不算字）、用 `text-anchor.js` 找位置、用 CSS Custom Highlight 畫線、在 `<body>` 外面一層 shadow DOM 畫 ✎、回報選字與每一處的位置、捲到某一處（收合的 `<details>` 會打開） |
| `page-marks.js`（閱讀器） | 檢查頁面傳來的資料，把選取的位置包成像 `Range` 的東西（`range.page`）交給 `selection-popup.js`、`highlight-ui.js`；換主題、換劃線樣式時重送 |

訊息（都帶 `mdview: 1`）：閱讀器 → 頁面 `marks`（劃線與顏色）、`go`、`unselect`；頁面 → 閱讀器 `select`、`hits`、`mark`、`at`、`gone`、`key`。

- **頁面不可信**：頁面只能報告，新增、改色、刪除、寫筆記都要讀者按閱讀器自己的按鈕。重疊合併時，舊劃線的字要整段在新的裡面才併掉，頁面亂報刪不掉別處的。筆記內容不送進頁面，只送有沒有筆記；劃線的原文與前後文本來就是這一頁的字。
- **小選單**：有劃線、複製、辭典、搜尋、更多（劃線並寫筆記、複製附出處）。附出處用頁面標題與所在的小標題，不查 CBETA、沒有行號（`cite-copy.js` 的 `local`）。
- **`line` 是第幾段**，不是檔案行號（介面用 `HL.placeText()` 寫「第 N 段」）；側欄優先寫所在的 `h2`–`h6`。
- **「目前沒有顯示」不是遺失**：頁面換了譯本、那段字暫時不在，側欄標「目前沒有顯示」，換回來就恢復，不記進 `hlRt.lost`。位置找到了也不改寫存著的定位資料。
- 頁面裡自己有動作的字（按鈕、連結、`onclick`）點了照頁面的，那裡的劃線從側欄改。

測試：`tests/test-html-page.test.js`、`tests/test-page-marks.test.js`、`tests/test-internal-marks.test.js`。

---

## 30. 白骨觀 3D 骨骼頁（/bones，2026-12）

獨立頁面，不載入首頁殼；`GET /bones` 由 `lib/bone-page.js` 產生（主題色與條款頁共用 `LEGAL_THEME_CSS`）。兩種用法：「觀修」可選經文，《禪祕要法經》卷上分 28 節（腳趾 14 節一節一塊骨、大腿骨與臗骨各一節），《釋禪波羅蜜次第法門》卷十「初背捨」分 39 節；「查骨名」查 206 塊骨。

| 檔案 | 內容 |
|---|---|
| `lib/bone-page.js` | 頁面 HTML；在經庫裡找 `TEXTS` 的每一部經，逐字比對算出每一步經文的行號與字數位置（`#boneInfo` 的 `sutras`）。經庫沒有這部經時照常開，只是沒有出處連結與朗讀 |
| `bone-names.js` | 骨名、別名、經文用字、說明，觀修次第 `STEPS`，查詢 `find()`（簡繁、異體字）。純資料與純函式，伺服器與測試也直接 `require` |
| `bone-texts.js` | 可以選的經文 `TEXTS`（`?text=beishe`），與「初背捨」的各節；每節的第八欄決定畫面（`look`）、左右側、鏡頭角度、八色光 |
| `bone-veil.js` | 初背捨的人形輪廓：每塊骨的網格沿法線外推成薄殼，鼓起＝腫脹、淡去＝皮肉脫落；不畫血肉。第一次用到才建立 |
| `bone-view.js` | three.js 舞台、鏡頭、標名、觀修、查骨名、網址狀態；畫面有變才重畫 |
| `bone-pose.js` | 站姿到盤腿坐：各段骨的關節位置與五個時刻的旋轉，`at(t)` 算出每段的位置。數值由骨骼表面算出，坐姿任兩塊骨不相交；`tests/test-bone-pose.test.js` 用三角面逐塊檢查坐姿與過程，改數字要重跑 |
| `bone-scatter.js` | 「節節解」：每塊骨散落在地的位置與角度（固定種子，每次相同）。依俯視輪廓逐塊排，落定後任兩塊骨不相交，`tests/test-bone-scatter.test.js` 檢查；第一次觀到這一節才算 |
| `bone-frame.js` | 取景：給骨頭表面的點與觀看方向，算出鏡頭位置，讓每一點都落在經文與按鈕以外的空位；鏡頭會貼到別的骨頭時抬高。空位由 `bone-view.js` 的 `inset()` 給 |
| `bone-voice.js` | 「念經文」：用 `/api/tts/resolve`（`exact`）與 `/api/tts/speak`，音色與語速沿用讀者在閱讀頁選的 |
| `bone-link.js` | 閱讀器裡的入口（首頁按鈕與右上角選單是 `index.html` 裡的連結）：《禪祕要法經》經名下一行（`renderContentHeader` 呼叫）、選到骨名時選字小選單多一顆（`term-card.js` 呼叫） |
| `vendor/three/three-bones.min.js` | three.js 0.186.1，只含用到的類別，打包成全域 `THREE` |
| `vendor/bones/bones-model.js` | 骨骼模型（傳輸約 1.5 MB）。**BodyParts3D，© The Database Center for Life Science，CC BY 4.0：頁面「說明」裡的出處不可拿掉** |
| `vendor/bones/bones-female.js` | 女性骨骼與它的關節資料 `BONE_JOINTS`（格式同 `JOINTS`），選「女」才下載。頸部以下取自 **OpenSkeleton（zenodo.org/records/22833546，2026 年 9 月版，CC BY 4.0；之後的版本是 CC BY-NC）**，頭骨、舌骨與牙齒是 BodyParts3D 的模型縮小；兩者出處都不可拿掉。來源附的 Metadata 含往生者個資，不可放進 repo |

- `STEPS` 每一節是「標題、經文、第幾觀、骨、今名、觀想提示、代號」。觀想提示是編者所擬，畫面上與經文分開標示。程式一律用代號（`knee`、`thigh`、`o2M`…）認節，不寫死第幾節；`bone-pose.js` 的 `SEAT` 也以代號為鍵。次第線把腳趾合成一格，十四節的圓點在經文區（`toeMap()`）。舊網址 `?step=1`～`15` 由 `stepAt()` 換到對應的節。
- 網址：`/bones?step=knee`、`/bones?bone=femur`、`/bones?q=髀骨`、`/bones?names`，盤腿坐時再加 `pose=sit`；畫面變動時隨時更新，重新整理或分享都回到同一處。
- 「引導觀想」：每 `st.secs` 秒往下一節，其間每 `st.turn` 秒（預設 8，可選不換）由 `armView()` 沿弧線轉到 `VIEWS` 的下一個角度；讀者自己轉動畫面就重新計時。盤腿坐時改用自觀的視角（`gaze()`）：鏡頭在白骨眼睛前方往下看，`bone-pose.js` 的 `eyeAt()`、`wayIn()` 算位置與進出路線，測試檢查不碰到骨頭；頭骨與全身三節改成正面同高相對；脊骨、肩、以及寬得裝不下的（視角超過約 70 度）改從身外看。盤腿坐而沒有自動播放時，起始角度在 `bone-pose.js` 的 `SEAT`：平放的手腳由上往下看，才看得出形狀。「暫停」（空白鍵）停在當下的角度，不換視角也不換節；「靜觀」裡也有暫停。
- 選經文：`#texts` 並排兩格，亮著的是目前這一部；`pickText()` 一起換掉 `TEXT`、`STEPS`、次第線與朗讀的經。次第線一格是一組（`groupOf()`），同組超過一節時經文區有圓點。預設的《禪祕要法經》不寫 `text=`，舊網址照舊。
- **按鈕列位置固定**：`#sayText`（經文，太長就在裡面捲動）與 `#ctl`（按鈕）分開，`#ctl` 貼著 `#say` 底部，「更多」往上展開；`#ctl` 內容沒變就不重畫。這樣連按「下一節」不會落空，新增按鈕列的內容時高度不可隨節數改變。
- 觀修的控制列分主次：第一排「上一節、下一節、引導觀想＋秒數」，第二排是念經文、站坐、男女、靜觀、更多，「更多」裡才是換視角的間隔。版面依 `narrow`（`bone-view.js`）與 `bone-view.css` 的同一個條件切換：直放手機與平板經文在下；橫放手機（高 480 以下）左右並排，`#say` 可捲動。兩邊條件要一起改。
- 「站｜坐」「男｜女」：`bone-view.js` 的 `picks()` 產生並排兩格，亮著的是**目前的狀態**（不寫按下去會變成什麼）；觀修列、`#tools`、`#calm` 三處共用，`poseButtons()` 更新。
- 男女兩副：`bone-view.js` 的 `build()` 把模型檔做成一副白骨放進 `BODIES`，`wear()` 換掉 `M` 與場景裡的那一副，`POSE.at(t, joints)` 用各自的關節；網址加 `body=female`。改女性的關節資料也要跑 `tests/test-bone-pose.test.js`（兩副都查）。
- 「操作說明」（頁首按鈕）列出滑鼠、觸控、鍵盤操作，改了操作方式要一起改 `lib/bone-page.js` 的表。
- 查到好幾種骨時，模型上一起標紅並列出；今名完全相同，或只有一種骨叫這個名字時直接選它。
- 模型沒有聽小骨（查到時標出顳骨）；薦骨與尾骨原本一塊，依高度切開。重做模型與 three.js 的步驟寫在 `tools/bones/build-model.mjs` 檔頭。
- 改 `STEPS`、`BEISHE` 的經文必須逐字照藏經，否則定位不到（測試會擋）。古今骨名對應與說明是編者所擬。
- Service Worker：`/bones` 存自己的一份（`cache.put('/bones')`），離線時不會換成首頁殼；three.js 與模型不預先快取，開過一次才存。

測試：`tests/test-bone-page.test.js`。

---

## 31. 簡易模式與大字級（simple-mode.js，2026-12）

- **字級**：12–56。32 以前按一次加減 1，之後一次跳一級（40、48、56），`stepFont()`；選單、快捷鍵都走 `app.js` 的 `stepFontSize(±1)`，直接設定用 `applyFontSize()`。32 以上只放大經文：`--ui-font-scale`、`--sidebar-font-size`、`--dict-font-size`、`--rf-fs` 以 32 為上限，`<html class="font-xl">` 讓標題與內文同大、靠左對齊。
- **入口與儲存**：右上角選單「簡易模式」（安住一境下一項）。開關存 localStorage `mdWebview-user-simplemode`＝`1`，`lib/static-cache.js` 的行內腳本在畫面出現前就加上 `<html class="simple-mode">`。完整版與簡易模式各記自己的字級（`mdWebview-user-simplemode-fonts`）。
- **分享網址**：`/?simple=1`。行內腳本看到參數就先加類別，`setupSimpleMode()` 再記住開關（之後開站都是簡易模式）；可併用 `&file=`。簡易首頁的網址列一直是它（`homeUrl()`），離開時拿掉。預覽文字由 `server.js` 換成「（大字簡易版）」。首頁「分享給親友」：手機開系統分享，電腦複製網址。
- **首頁**：`#simpleHome` 放在 `#welcomeScreen` 裡，何時算首頁沿用 `goHome()`。畫面 home／list／find／bookmarks／offline 用 `history.state.simpleView` 記，手機返回鍵可用。開站一律先到這裡，不自動回到上次那篇（按「接著讀」）。
- **讀經清單**：取自聽經目錄（§25，後台可改），`FEATURED` 六部排前面，其餘在「更多的經」。
- **書籤、離線朗讀**：只是把 `state.bookmarks` 與 `tts-player.js` 的 `offlineSimpleList()` 畫成大按鈕，動作仍走 `toggleBookmark()`、`onOfflinePaneClick()`（`data-offl`）。簡易模式裡 `openLibrary(tab)` 改開這兩個畫面（下載提示的「查看」）。內容變動靠 `mdw:bookmarks`、`mdw:offline-changed` 事件重畫。
- **閱讀**：`body` 的 `simple-away`（有「回首頁」）、`simple-doc`（開著經文，上面有字小／字大）、`simple-bar-on`（下面加書籤、念給我聽）由 `sync()` 依畫面加減。朗讀中下面換成完整模式的 `#ttsBar`，`#ttsSubtitle` 用 CSS 藏起（經文已標出正在念的句子）。新的浮動工具若不該給老人家看到，加進 `style.css`「簡易模式」的隱藏清單。
- 對讀的內嵌頁不套用。測試 `tests/test-simple-mode.test.js`。
- **第一次開站先選版本**（`first-choice.js`，`#firstChoice`，2026-12-25）：公開網站（`web`）的首頁 `/`，這個瀏覽器還沒有任何閱讀設定時，整頁問「大字簡易版」或「完整版」。由 `lib/static-cache.js` 的行內腳本在畫面出現前決定（`<html class="first-choice">`）。網址帶參數（經文連結、`?simple=1`、`?home=1`、`?news=` 等）或 `#` 不問，只有 `utm_*`、`fbclid`、`gclid` 不算；搜尋引擎不問。localStorage `mdWebview-user-firstchoice`：`ask`（問了還沒選，重新整理再問）→ `simple`／`full`。從連結進來的人，開站時已存下主題，之後開首頁也不問。縮圖在 `assets/first-choice/`，首頁大改版時要重拍。測試 `tests/test-first-choice.test.js`。

## 公告說明文章（2026-12）

首頁公告就是已發布文章的標題，一篇一則（2026-12-25 起不再另外填公告文字；讀者點了在 `#annArticleOverlay` 打開，分享網址 `/?news=<代號>`）。

- 伺服器：`lib/announcement-articles.js`；`GET /api/announcement-articles[/<id>]`（草稿只給管理員），後台 `GET/POST /api/admin/announcement-articles`、`…/delete`、`…/preview`（管理員＋同源）。首頁公告（`/api/suggest-list` 與 `__APP_CONFIG__`）都用 `notice(settings)`：`message` 是標題一行一則，`links = { "<標題>": { id, title } }`。
- 存放：`ANNOUNCEMENT_ARTICLE_DIR`，預設 config.json 旁的 `articles/`（Docker：`/data/articles` → 主機 `./data/articles`）。**不放在經論資料庫裡**：資料夾落在 mdRoot 或辭典目錄內（或包含它們）一律拒絕讀寫。每篇 `<id>.md`（frontmatter：title、draft、createdAt、publishedAt、updatedAt），刪除＝改名為 `.deleted-…` 保留。圖片放同資料夾的 `images/`，正文寫 `![說明](images/檔名.jpg)`，輸出時改成 `/api/announcement-articles/images/<檔名>`（只收 png／jpg／webp／gif 與簡單檔名）；讀者點圖用 media-lightbox 放大。
- 順序：第一次發布的時間由新到舊（`publishedAt`，沒有就用 `createdAt`；改內容、收回草稿再發布都不變）。改版前的文章留有 `announcement` 一行，對照 `settings.announcementMessage` 沿用站長原本排的順序，排在新文章後面；兩者都不再顯示。
- Markdown 由伺服器用 marked 轉 HTML：原始 HTML 一律當文字、`javascript:`／`data:` 網址去掉。
- 後台：「首頁頁尾與公告」頁的「公告文章」卡片（`admin-announce.js`），每篇按「儲存文章」即寫入，不走儲存列（欄位 `data-no-dirty`）。

## 32. 安住一境：讀經與靜坐（abide.js，2026-12）

原本的專注模式併進這裡，成為「不計時」的讀經。

- **入口**：手機分頁列「安住」、電腦右上角 `#abideBtn`、使用者選單 `#focusModeBtn`、Alt Z（直接開始不計時的讀經）。首頁蓮花不是入口。簡易模式與對讀的內嵌頁沒有入口。
- **讀經**：`body.focus-mode` 收起標題列、側欄、分頁列，上方換成 `#abideStrip`。`run.tools` 為真時工具列回來、計時照走，`body.abide-bar` 把 `#abideStrip` 排在標題列正下方，寫「讀經 還有 18 分」，右邊「收起工具列」；休息畫面收起後也用這一條。右上角與分頁列的按鈕只換顏色，不寫字（觸控時按鈕固定 44px 寬，字會壓到旁邊的圖示）。
- **靜坐**：`#abideSit` 全螢幕深色，看著當日蓮花、一句經文或白骨 `assets/abide/bones-sit.webp`（只有「一句經文」才放經文；圖由 `/bones` 坐姿正面 2 倍解析度去背截圖而來，模型是 BodyParts3D，CC BY 4.0，出處在 `/bones` 的「說明」）；倒數一直顯示，按鈕 4 秒後隱去。經文由 `pickVerse` 從畫面上讀到的段落挑，近代講記（10-～12-）只取引用的經文，挑不到就用首頁每日經句。
- **計時**：用結束的時刻 `endAt` 算；有計時的一段存 sessionStorage `mdWebview-abide-run`，重新整理後接續。計時中（含休息）用 Screen Wake Lock 不讓螢幕關掉；iOS 計時中循環播一段聽不見的 `quiet.mp3`，鎖屏後網頁不會被暫停；Android 手動鎖上時仍可能被暫停，木魚與引磬要到打開才響。
- **管理員測試**：`state.isAdmin` 時「多久」下面多一個「測試 5 秒，休息 5 秒」（pick＝5），用來聽提示音、看時間到的畫面；不滿一分鐘不計入今天的分鐘數。
- **休息**：`#abideOverlay` 加 `.is-rest` 成為燈箱，背景半透明，中央是倒數與「暫停／多 5 分」，下面選休息完接著讀經或靜坐（預設同剛才那一段）、要不要「時間到自動開始」（預設不要，存在 PREFS），也可以現在就開始或結束休息。時間到敲一聲引磬，在同一處等使用者按「開始／再休息 5 分／到這裡」；勾了自動開始就直接接下一段，晚了一分鐘以上才回來的不自動開始。點旁邊、Esc 或「收起，繼續倒數」只收起畫面，剩下的時間寫在標題列下方那一條，時間到時燈箱會再打開。讀經、靜坐時間到直接進休息，中間沒有對話框；自己提早結束的不休息，只用 toast 寫讀了幾分鐘。
- **聲音**：`assets/abide/bell.mp3`（引磬一聲：開始、休息結束）、`read-end.mp3`（讀經結束：引磬兩聲隔 1.8 秒，隔 1.3 秒再敲大木魚兩聲，隔 0.7 秒）、`sit-end.mp3`（靜坐結束：木魚四聲，間隔 1.8、1.3、0.7 秒，隔 1.85 秒再輕敲一聲引磬）。由 `tools/abide/make-sounds.py` 合成，可換木魚大小與引磬音色；開始計時就先載好，斷線也放得出來。用 `<audio>` 放，不用 Web Audio：iPhone 靜音鍵會關掉 Web Audio，鎖屏後它會被暫停，那時敲的聲音會留到之後才一起放出來。晚了 8 秒以上才放得出來的就不放。伺服器與 Service Worker 都回 206，iOS 才播得了。
- **儲存**：上次的選擇與今天的分鐘數在 localStorage `mdWebview-user-abide`，只在這台裝置。

## 33. 內部測試文章與內測人員（internal-library.js、lib/internal-library.js，2026-12）

還沒公開的文章，只給「內測人員」與管理員讀。

- **放哪裡**：`INTERNAL_DIR`，預設 `config.json` 旁的 `internal/`（Docker：`/data/internal` → 主機 `./data/internal`），只收 `.md` 與互動網頁 `.page.html`（§29；一般 `.html` 不列），圖片放同一個資料夾或子資料夾。不會自動建立；目錄 5 秒內更新。和經論資料庫、辭典互相包含時整個功能關掉，後台存設定時也會擋（`FORBIDDEN_ROOT`）。捷徑與點開頭的不列也不送。單機模式沒有這個功能。
- **後台設定**（「網站與經文庫」頁，`admin-internal.js`）：`settings.internalEnabled`（沒設定過＝開）與 `settings.internalDir`（空白＝`INTERNAL_DIR`／預設位置；填了就優先於環境變數）。和同頁設定一起存進 `/api/admin/settings`；規則在 `planSettings`／`prepareDir`：系統目錄、和經庫或辭典重疊、包住程式或 `config.json` 的一律擋，改路徑要重新驗證身分，資料夾不存在會問要不要建立。「檢測路徑」是 `diagnose-path` 的 `type: internal`。兩個欄位不在公開設定白名單裡。關閉時 `tree` 回 `enabled: false`（側欄收起），其餘 404，管理員的 `status` 照常；文章、註解、名單都保留。換過資料夾後，原本的 `internal/` 仍不會被當成網站檔案送出。
- **身分**：`users.is_tester`（migration v11；`role` 有 CHECK，所以不是第三種角色）。管理員不必加入。每個請求重讀使用者，移出後下一個請求就讀不到。後台「使用者」可加入／移出（`POST /api/admin/users/:id/tester`，稽核 `admin_tester`）並用「全部角色」篩選。
- **邀請碼**：`invites.is_tester`、`used_by`。勾「內測人員邀請碼」產生的碼一定只能用一次；次數在真的建立帳號的同一個交易裡扣（`createUserWithInvite`），Email 已有帳號不扣。開放註冊時帶了碼也會驗，碼不對就明說。邀請連結是 `/#invite=碼`，放在 `#` 後面，不會送到伺服器或留在日誌。先前沒帶碼註冊、還沒確認信箱的人可補上碼。
- **路由** `/api/internal/`：`tree`、`render`、`section-index`、`render-chunk`、`search-file`、`search`（全文）、`media`、`html-page`、`html-page/info`、`notes`、`notes/edit`、`notes/delete`、`status`（管理員，含索引狀態）。先查身分，不符一律 404，和不存在的網址相同；回應一律 `private, no-store`；存取日誌不記查詢字串。讀取借用 `server.js` 既有的處理函式，用最後一個參數 `area` 換掉「怎麼找檔案」與章節索引。
- **不可以做的事**：不要把 `internal:` 加進 `resolveRoot`／`resolveMdPath`。朗讀、引用、`file-brief`、預先下載等公開 API 都用它們找檔，加了就會把內部文章送給任何人。新增任何會收檔案路徑的公開 API 時，把它加進 `tests/test-internal-library.test.js` 的「公開 API 不認得 internal: 路徑」。
- **全文索引**（`lib/internal-search.js`）：獨立一份 `index/internal/search-index-cache.bin`（BGX9 格式同 §5），章節索引也是獨立的 `index/internal/section-index-cache.bin`。不監看資料夾：有人打開目錄或搜尋時比一次檔名＋大小＋修改時間，不同就在背景重建；重建完成前直接掃目前的檔案。兩邊的搜尋互相搜不到。每篇最多 50 處、合計約 500 處。日誌不記搜尋的字。
- **互動網頁**（2026-12-30）：隔離標頭、小幫手、8 MB 上限都用 `lib/html-page.js` 同一份（`area.resolvePage` 換掉找檔方式）；直接打開檔案網址轉到 `/#internal=…`。
  - 讀內文的路由分開找檔：`resolveMd` 不收 `.page.html`，`resolvePage` 只收它；註解路由用兩種都收的 `resolve`。
  - 全文索引先用 `pageText()` 抽出純文字，放在 `index/internal/pages/<雜湊>.txt`，索引與掃描都讀那一份，改檔或刪檔後清掉。頁面的程式跑起來才產生的字搜不到。點結果時沒有行號可跳，前端把找到的字與前後文交給頁面（訊息 `find`）。
  - 共用註解沿用 §29.5 的機制：`page-marks.js` 遇到 `internal:` 頁面在個人劃線之外，再向 `internal-notes.js` 的 `pageNotes` 要清單（`host.shared`），畫虛線、不和劃線合併；頁面另外回報沒合併過的選取（`raw`，上限 1000 字）給註解用。註解內容與作者不送進頁面。上方那一條（`.internal-page-bar`）放「註解」按鈕。
  - 讀者在頁面裡的選擇與讀到哪裡只留在這個分頁的記憶體裡，不寫進 localStorage；登出就清掉。相對連結先找內部文章，再找經論資料庫。
- **側欄搜尋框**：篇名即時篩選；停下約半秒且滿兩個字就搜內文（一個字要按 Enter），結果列在目錄下方。沿用讀者的嚴格／寬鬆與簡繁設定，不記進「最近搜尋」。
- **前端**：網址是 `/#internal=資料夾/檔名.md&line=行`。讀 `state.currentFile` 去打 API 的新功能要用 `docApi(name, path)`；會把檔名存起來或送出去的功能先用 `isOffLibrary(path)` 擋掉。內部文章目前沒有朗讀、離線、對讀、早安圖、最近閱讀與進度，也不能單獨加書籤（劃線會把那一篇收進書籤）。
- **個人劃線與筆記**（2026-12-30）：只有自己看得到，存在原本的 `highlights`／`bookmarks`，路徑是 `internal:…`。
  - 失去權限（移出內測、功能關閉）：`syncLibrary` 的 `opts.inner` 為 false，`internal:` 的資料照存但不回傳，匯出我的資料也略過；回應帶 `inner`，前端 `applyInnerAccess` 收掉這台裝置上的劃線、書籤與記下的標題，**不記墓碑**。恢復權限時 `inner` 變 true，游標歸零重拿一次。一直離線的裝置要等連線才會收掉。
  - `internal:` 不參加「檔案搬家」比對（不然會搬到同檔名的公開經文），匯出時不向 `/api/file` 要原文，連結用 `#internal=`。
  - 和共用註解疊在一起時互不合併；點到重疊處算自己的劃線。
- **選字小選單**：多「筆記」與「內部搜尋」（`searchFor`：打開側欄並搜這段字）；「更多」裡有「複製（附出處）」。附出處不呼叫 `/api/cite`，標明「內部測試稿」。
- **筆記**（2026-12-30 把共用註解與個人筆記合成一種）：每則是「公開」（新筆記預設）或「自己的」，在同一個面板（`internal-notes.js`）寫、改、列出；劃線本身仍是個人的。
  - 資料分開放：公開的在 `internal_notes`，自己的就是 `highlights` 的筆記（`highlight-ui.js` 的 `ownNotes`，以 `host.own` 傳入）。改成另一種＝存到那邊、從這邊拿掉；原有的個人筆記維持自己的。公開要按「公開」才送出，不自動儲存。
  - `openNoteEditor` 遇到 `internal:` 的劃線改開這個面板。點到有劃線的字開小選單，裡面列出重疊的公開筆記（`over`）；只有公開筆記的字直接開面板。
- **公開筆記**（`lib/internal-notes.js`、`internal-notes.js`；以前叫共用註解）：資料表 `internal_notes`（migration v12，v13 加保護），所有內測人員與管理員都看得到。只有寫的人能改；寫的人或管理員能刪。移出群組、刪除帳號後註解留著（帳號刪除的不顯示名字）。和個人劃線筆記（`highlights`）無關，不存在裝置上。每則 2000 字、選取 1000 字、每人每小時 60 則、每篇 1000 則。
  - **回覆與處理狀態**（v14）：回覆只有一層（`parent_id`）。狀態 `open`／`accepted`／`done`／`declined` 由管理員定，要帶看到的狀態（`from`），被別人先改過回 409；`declined` 必須寫原因，同一筆交易裡存成一則回覆。寫的人可以把結案的重新提出。結案的收進「已處理」，內文不畫線，也不算進目錄的數字。
  - 主筆記刪掉而別人回覆過：`threads()` 回一個沒有內容的空位（`gone`），`dropDeleted` 到期只清內容、留回覆。別人回覆過的不能改成自己的（`HAS_REPLIES`）。
  - **新的**：`internal_members.since`（第一次用到的時間）與 `internal_reads.seen_at`（每人每篇）之後，別人寫的筆記、回覆，或別人對我筆記的處理。打開面板才算看過，`at` 用伺服器給清單的時間，之後才寫的仍算新的。
  - **全部筆記**（`internal-notes-all.js`，`GET /api/internal/notes/all`）：側欄「內部測試」裡的總表，瀏覽器端篩選。管理員可匯出 Markdown，並替找不到文章的筆記指定現在是哪一篇（`notes/move`，記進稽核紀錄）。
  - **提醒信**（`lib/internal-digest.js`）：每天早上 8 點後（報表時區）最多一封，只寄給能讀內部文章、Email 已確認、沒關提醒（`internal_members.digest`）而且有沒看過的新筆記的人。信裡只有則數與 `/#internal-notes` 連結，不可以放檔名、作者或內容。管理員把已有帳號的人加入內測時另寄 `tester_added`。
  - **刪除可復原 30 天**：`deleted_at`／`deleted_by`，每小時維護（`purge`）清掉過期的。自己刪的只有自己看得到、自己復原；管理員刪的寫的人看得到，只有管理員能復原。改成「自己的」（`withdraw`）直接清掉。
  - **不互相覆蓋**：修改要帶 `rev`，不符回 409 `CONFLICT` 與目前內容，前端把兩份都列出來。舊內容留 20 版在 `internal_note_versions`，寫的人與管理員看得到。
  - **名字**（`checkName`）：一般帳號不能用「管理員、站長、系統、官方」這類名稱；能讀內部文章的人之間不能同名（全半形、大小寫、空白、標點都不算差別）。「管理員」標記由伺服器給。
  - **文章改名或搬家**（`followMoves`）：`internal_note_files` 記每篇有筆記的檔案雜湊，內容相同的檔剛好一個就跟過去；否則要同檔名而且引用的原文找得到。都不符就留在原路徑，不猜。
  - 管理員刪除、復原別人的筆記記進稽核紀錄（`admin_note_delete`、`admin_note_restore`，只記編號）。移出內測的人匯出資料時，只有自己寫的字，沒有檔名與引用的原文。
  - 位置用 `text-anchor.js` 記行號＋原文＋前後文；找不到原處的留在清單並標「原文已改」。
  - 前端打開文章讀一次，看得見時每 30 秒更新。灰色點線用 `::highlight(mdw-annot)`；不支援的瀏覽器只有清單。第一次寫會請他確認顯示名稱（預設是 Email 前半段），只送名字，不送 Email。
