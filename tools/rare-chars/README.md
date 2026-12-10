# 罕見字：後備字型與朗讀讀音表

經文裡有九千多個常用字以外的漢字（擴充 A–I、相容字、部首），例如「車𤦲」的 𤦲。
Google Fonts 的 Noto Serif TC 只收其中不到 2%，所以另外提供：

| 產物 | 用途 | 由誰產生 |
| --- | --- | --- |
| `vendor/fonts/rare/rare-font.css`、`rare-*.woff2` | 網頁的後備字型 `mdRare`，排在 Noto Serif TC 後面；瀏覽器只下載頁面用到的塊 | `build-font.py` |
| `vendor/fonts/rare/server-rare-*.woff2` | 伺服器畫分享卡用（合併成一檔） | `build-font.py` |
| `vendor/fonts/rare/rare-hei.css`、`hei-*.woff2`、`rare-kai.css`、`kai-*.woff2` | 字型選黑體、楷體時的罕見字補字 `mdRareHei`、`mdRareKai`，排在 mdRare 前面 | `build-style-fonts.py` |
| `lib/tts-lexicon-rare.txt` | 朗讀時把罕見字換成異體正字或同音常用字（𤦲 → 璩） | `build-readings.py` |

字型來源是字雲 Jigmo（CC0）。讀音資料來自 @mandel59/mojidata（Unicode Unihan、教育部《異體字字典》等）。
`manual.tsv` 是依語料上下文人工判讀的字，優先於自動對照。

## 語料新增罕見字之後

```sh
pip install fonttools brotli
python3 tools/rare-chars/scan.py /path/to/大覺藏集 > tools/rare-chars/chars.tsv

npm pack fontpkg-jigmo && tar xzf fontpkg-jigmo-*.tgz            # 字型在 package/
python3 tools/rare-chars/build-font.py package

npm pack @mandel59/mojidata && tar xzf mandel59-mojidata-*.tgz   # 資料庫在 package/dist/moji.db
python3 tools/rare-chars/build-readings.py package/dist/moji.db

# 黑體、楷體補字（來源依序比對，前面有的字就用前面的）
# 昭源黑體：Google Fonts 字型庫 google/fonts 的 ofl/chironheihk/ChironHeiHK[wght].ttf
npm pack @free-fonts/plangothic && mkdir pg && tar xzf free-fonts-plangothic-*.tgz -C pg   # 遍黑體，分塊在 pg/package/fonts/
npm pack @free-fonts/tw-kai && mkdir twk && tar xzf free-fonts-tw-kai-*.tgz -C twk        # 全字庫正楷體，分塊在 twk/package/fonts/
python3 tools/rare-chars/build-style-fonts.py hei 'ChironHeiHK[wght].ttf' pg/package/fonts
python3 tools/rare-chars/build-style-fonts.py kai twk/package/fonts

node --test tests/test-rare-chars.test.js
```

兩個 npm 套件解在不同資料夾，避免 package/ 互相覆蓋。字型檔名帶內容雜湊，伺服器回 immutable 快取。
