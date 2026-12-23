# CLAUDE.md

給在這個 repo 工作的 Claude 看的規則。詳細架構見 `ARCHITECTURE.md`。

## 大檔案：新功能開新檔，不要再加進去

`app.js`（約 2.4 萬行）、`style.css`（約 1.75 萬行）、`server.js`（約 7 千行）已經太大。規則：

1. **前端新功能寫在新的獨立檔**，不要加進 `app.js`。寫法照 `ARCHITECTURE.md` §0.1.1：
   - IIFE；需要 `app.js` 的工具時用 `create(host)`，由 `app.js` 傳進去，`app.js` 只留一小段轉接。
   - 會重新指定的 `let` 變數不能直接放進 `host`，改傳讀取／寫入函式。
   - 新檔要登記四處：`index.html`（在 `app.js` 之前 `<script defer src="xxx.js?v=__APP_VERSION__">`）、`sw.js` 的 `SHELL_ASSETS`、`Dockerfile` 的 `COPY`、`app.js` 檔頭「拆出去的獨立檔案」清單；`tests/test-frontend-split.test.js` 會檢查。
   - 後台檔 `admin-*.js` 例外：不放 `index.html`、也不放 `sw.js`，列在 `app.js` 的 `ADMIN_SCRIPTS`，打開後台才載入。
   - 讀前端原始碼的測試用 `tests/helpers/frontend-src.js` 的 `readFrontendSrc()`，新檔加進 `SPLIT_FILES`。
2. **改到 `app.js` 裡的舊功能時，順手把那一段搬出去**：原封不動搬、行為不變，一次只搬一段，搬完跑完整測試。
3. **後端新邏輯寫在 `lib/` 的新模組**，`server.js` 只留路由與接線。`lib/` 由 `Dockerfile` 整個複製，不用另外登記。
4. **CSS 暫不拆檔**：新功能的樣式加在 `style.css` 檔尾，自成一段並寫清楚段名。

## 省 token 的讀法

- 不要整個讀 `app.js`、`style.css`、`server.js`。先 `grep -n "§"`（或功能關鍵字）找到段落，再只讀那幾十到幾百行。
- `app.js` 檔頭有段落索引（§0–§23）和已拆出的檔案清單；`server.js` 的段落表在 `ARCHITECTURE.md` §8.2。

## 工作流程

- PR 一律開到 `dev`；`dev` 合進 `main` 只在使用者要求時做。
- 測試：`npm test`（`node --test tests/*.test.js`）。修失敗時只重跑失敗的測試檔。
- 介面文字用繁體中文；經論內文的簡體顯示一律逐字轉換。
