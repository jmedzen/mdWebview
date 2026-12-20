#!/usr/bin/env python3
"""自架思源宋體（Noto Serif TC）：依大覺藏集字頻切塊，輸出 woff2 與 CSS（2026-12 性能審計第 1 項）。

過去從 Google Fonts 載入 Noto Serif TC 可變字型（400–700 都在同一檔），切塊依通用字頻，
一篇經文常要下載 41–90 塊、2.9–5.3 MB。這裡改用靜態 400 與 700 兩個字重，
依「本藏經出現在幾篇」排序切塊：常用字集中在前幾塊，一篇經通常只要前幾塊。

用法：
    pip install fonttools brotli
    # 靜態 TTF（Google Fonts，SIL OFL 1.1）：用舊版 User-Agent 取 CSS 就會給整檔 TTF 網址
    curl -A Wget "https://fonts.googleapis.com/css2?family=Noto+Serif+TC:wght@400;700"
    python3 tools/serif-font/build-serif-font.py NotoSerifTC-400.ttf NotoSerifTC-700.ttf

字頻：tools/serif-font/char-order.txt（一行一字，依出現篇數排序）。語料大改時可重新統計後重跑。

輸出 vendor/fonts/serif/：
    serif-font.css           @font-face 宣告（index.html 以不擋畫面的方式載入）
    serif-400-NN-<雜湊>.woff2 / serif-700-NN-<雜湊>.woff2
檔名帶內容雜湊，內容不變檔名就不變，可長期快取（lib/static-cache.js HASHED_FONT_RE）。

每條 @font-face 先試 local()：裝了思源宋體（Noto Serif CJK TC／Source Han Serif TC）的電腦不必下載。
"""
import hashlib
import io
import os
import sys
from concurrent.futures import ProcessPoolExecutor

from fontTools import subset
from fontTools.ttLib import TTFont

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..'))
OUT_DIR = os.path.join(REPO, 'vendor', 'fonts', 'serif')
FAMILY = 'Noto Serif TC'
# 前三塊大一點（幾乎每篇都用到），之後每塊 250 字：少見字只拉進小塊
HEAD_TIERS = [400, 700, 900]
CHUNK = 250
UNSEEN_CHUNK = 1000  # 本藏沒出現過、字型裡有的字（介面文字、筆記等偶爾用到）依碼位切
# 粗體（700）不另外下載（2026-12-20 性能報告第 3 項）：過去最常用的 7 塊共 777 KB，介面的粗體字
# 讓首頁也要下載前 3 塊（512 KB）。現在一律由瀏覽器用 400 那塊合成粗體；電腦已裝思源宋體時
# 400 的 local() 仍會用到本機字型。要恢復真粗體，把這裡改回 7 並重跑（要給 700 的 TTF）。
BOLD_SLICES = 0
LOCAL = {
    400: ["NotoSerifTC-Regular", "NotoSerifCJKtc-Regular", "SourceHanSerifTC-Regular"],
    700: ["NotoSerifTC-Bold", "NotoSerifCJKtc-Bold", "SourceHanSerifTC-Bold"],
}


def load_order():
    out = []
    with open(os.path.join(HERE, 'char-order.txt'), encoding='utf-8') as f:
        for line in f:
            line = line.rstrip('\n')
            if line and not line.startswith('#'):
                out.append(ord(line[0]))
    return out


def plan(cmap):
    order = [cp for cp in load_order() if cp in cmap]
    slices = []
    i = 0
    for n in HEAD_TIERS:
        slices.append(order[i:i + n])
        i += n
    for j in range(i, len(order), CHUNK):
        slices.append(order[j:j + CHUNK])
    seen = set(order)
    # 拉丁字母、標點、符號（碼位在 CJK 部首之前）放第一塊：每頁都會用到
    base = sorted(cp for cp in cmap if cp < 0x2E80)
    slices[0] = base + slices[0]
    seen.update(base)
    rest = sorted(cp for cp in cmap if cp not in seen)
    for j in range(0, len(rest), UNSEEN_CHUNK):
        slices.append(rest[j:j + UNSEEN_CHUNK])
    return slices


def ranges(cps):
    cps = sorted(cps)
    out = []
    start = prev = cps[0]
    for cp in cps[1:]:
        if cp == prev + 1:
            prev = cp
            continue
        out.append((start, prev))
        start = prev = cp
    out.append((start, prev))
    return ','.join(f'U+{a:X}' if a == b else f'U+{a:X}-{b:X}' for a, b in out)


def make(args):
    src, cps = args
    font = TTFont(src)
    opts = subset.Options()
    opts.flavor = 'woff2'
    opts.layout_features = ['*']
    opts.hinting = False
    opts.desubroutinize = True
    opts.name_IDs = [0, 1, 2, 3, 4, 5, 6, 13, 14]
    opts.name_languages = [0x409]
    opts.notdef_outline = True
    ss = subset.Subsetter(opts)
    ss.populate(unicodes=cps)
    ss.subset(font)
    font.flavor = 'woff2'
    buf = io.BytesIO()
    font.save(buf)
    return buf.getvalue()


def main():
    if len(sys.argv) not in (2, 3) or (BOLD_SLICES and len(sys.argv) != 3):
        print(__doc__)
        sys.exit(1)
    srcs = {400: sys.argv[1]}
    if BOLD_SLICES:
        srcs[700] = sys.argv[2]
    os.makedirs(OUT_DIR, exist_ok=True)
    for f in os.listdir(OUT_DIR):
        if f.startswith('serif-') and f.endswith('.woff2'):
            os.remove(os.path.join(OUT_DIR, f))
    cmap = set(TTFont(srcs[400]).getBestCmap())
    slices = plan(cmap)
    css = []
    total = {400: 0, 700: 0}  # 700 在 BOLD_SLICES=0 時維持 0
    with ProcessPoolExecutor() as ex:
        for w, src in srcs.items():
            use = slices if w == 400 else slices[:BOLD_SLICES]
            datas = list(ex.map(make, [(src, s) for s in use]))
            faces = []
            for k, (cps, data) in enumerate(zip(use, datas)):
                h = hashlib.sha1(data).hexdigest()[:10]
                name = f'serif-{w}-{k:02d}-{h}.woff2'
                with open(os.path.join(OUT_DIR, name), 'wb') as f:
                    f.write(data)
                total[w] += len(data)
                local = ','.join(f"local('{n}')" for n in LOCAL[w])
                faces.append(
                    f"@font-face{{font-family:'{FAMILY}';font-style:normal;font-weight:{w};font-display:swap;"
                    f"src:{local},url('{name}') format('woff2');unicode-range:{ranges(cps)}}}"
                    f" /* {len(cps)} 字 {len(data) // 1024} KB */"
                )
            # 後宣告的優先比對：常用塊放最後，同一字只會配到它所在的那一塊（各塊互不重疊）
            css.extend(reversed(faces))
    head = (
        "/* 思源宋體 Noto Serif TC（SIL OFL 1.1）依大覺藏集字頻切塊。\n"
        " * 由 tools/serif-font/build-serif-font.py 產生，請勿手改。\n"
        + (f" * 400：{len(slices)} 塊；700：最常用的 {BOLD_SLICES} 塊（其餘字合成粗體）。400 合計 {total[400] // 1024} KB、700 合計 {total[700] // 1024} KB；"
           if BOLD_SLICES else f" * 400：{len(slices)} 塊，合計 {total[400] // 1024} KB；粗體一律由瀏覽器合成（不下載 700）；")
        + "瀏覽器只下載頁面用到的塊。 */\n"
    )
    with open(os.path.join(OUT_DIR, 'serif-font.css'), 'w', encoding='utf-8') as f:
        f.write(head + '\n'.join(css) + '\n')
    print(f'{len(slices)} slices; 400={total[400] // 1024} KB 700={total[700] // 1024} KB')


if __name__ == '__main__':
    main()
