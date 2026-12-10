#!/usr/bin/env python3
"""黑體、楷體版的罕見字補字：從指定字型抽出 chars.tsv 列的罕見字，切塊輸出 woff2 與 CSS。

使用者在選單選「黑體」或「楷體」時，罕見字改用同字形的補字（mdRareHei／mdRareKai），
這裡沒收的字再交給明體的 mdRare（build-font.py）。

用法：
    pip install fonttools brotli
    python3 tools/rare-chars/build-style-fonts.py hei 昭源黑體.ttf 遍黑體資料夾
    python3 tools/rare-chars/build-style-fonts.py kai 全字庫正楷體資料夾

來源依序比對：同一字前面的來源有就用前面的。來源可以是單一字型檔，
也可以是資料夾（裡面所有 .ttf／.otf／.woff2 視為同一套字型，例如 npm 上切好塊的 webfont）。
可變字型（例如昭源黑體）會先固定在字重 400。

輸出 vendor/fonts/rare/：
    rare-<style>.css            @font-face 宣告（選到該字型時由 reading-font.js 載入）
    <style>-hot<N>-*.woff2      出現最多的 HOT_COUNT 字，依來源分檔
    <style>-NN-*.woff2          其餘依來源、碼位排序，每 CHUNK_SIZE 字一塊
檔名帶內容雜湊，內容不變檔名就不變，瀏覽器可長期快取。字型內部名稱改為 mdRareHei／mdRareKai
（OFL 規定改過的版本不可沿用保留字型名稱）。
"""
import glob
import hashlib
import io
import os
import sys

from fontTools import subset
from fontTools.merge import Merger
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import load_chars  # noqa: E402

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT_DIR = os.path.join(REPO, 'vendor', 'fonts', 'rare')
STYLES = {
    'hei': {'family': 'mdRareHei', 'label': '黑體'},
    'kai': {'family': 'mdRareKai', 'label': '楷體'},
}
HOT_COUNT = 600
CHUNK_SIZE = 250
FONT_EXT = ('.ttf', '.otf', '.woff2', '.woff')


def ranges(cps):
    """排序後的碼位 → 'U+20000-20005, U+2000D' 這種 unicode-range 字串。"""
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
    return ', '.join(f'U+{a:X}' if a == b else f'U+{a:X}-{b:X}' for a, b in out)


def subset_font(font, cps):
    opts = subset.Options()
    opts.layout_features = ['*']
    opts.name_IDs = [0, 1, 2, 3, 4, 5, 6]
    opts.notdef_outline = True
    opts.hinting = False
    opts.desubroutinize = True
    opts.drop_tables += ['FFTM']
    s = subset.Subsetter(opts)
    s.populate(unicodes=cps)
    s.subset(font)
    return font


class Source:
    """一套來源字型：單一檔或一個資料夾的分塊檔。"""

    def __init__(self, path):
        self.path = path
        if os.path.isdir(path):
            files = sorted(f for f in glob.glob(os.path.join(path, '*')) if f.lower().endswith(FONT_EXT))
        else:
            files = [path]
        if not files:
            sys.exit(f'找不到字型檔：{path}')
        self.files = [(f, set(TTFont(f, lazy=True).getBestCmap())) for f in files]
        self.cmap = set().union(*(cm for _, cm in self.files))

    def file_of(self, cp):
        for f, cm in self.files:
            if cp in cm:
                return f
        return None

    def ttf(self, cps):
        """抽出 cps 的字，回傳一個 TTFont（可變字型固定在字重 400；分塊檔合併成一個）。"""
        groups = {}
        for cp in cps:
            groups.setdefault(self.file_of(cp), []).append(cp)
        parts = []
        for f, part in groups.items():
            font = subset_font(TTFont(f), part)
            if 'fvar' in font:
                axes = {a.axisTag: (400 if a.axisTag == 'wght' else a.defaultValue) for a in font['fvar'].axes}
                font = instancer.instantiateVariableFont(font, axes)
            font.flavor = None
            buf = io.BytesIO()
            font.save(buf)
            buf.seek(0)
            parts.append(buf)
        if len(parts) == 1:
            return TTFont(parts[0])
        merged = Merger().merge(parts)
        buf = io.BytesIO()
        merged.save(buf)
        buf.seek(0)
        return TTFont(buf)


def rename(font, family):
    """字型內部名稱改成我們的名稱，保留原版權宣告（nameID 0）。"""
    name = font['name']
    copyright_ = name.getDebugName(0)
    name.names = []
    if copyright_:
        name.setName(copyright_, 0, 3, 1, 0x409)
    for nid, value in ((1, family), (2, 'Regular'), (3, f'{family}-Regular'), (4, family), (6, family)):
        name.setName(value, nid, 3, 1, 0x409)
    name.setName('Version 1.0', 5, 3, 1, 0x409)


def main(style, paths):
    if style not in STYLES:
        sys.exit(f'第一個參數要是 {"、".join(STYLES)}')
    family = STYLES[style]['family']
    sources = [Source(p) for p in paths]

    def source_of(cp):
        for i, s in enumerate(sources):
            if cp in s.cmap:
                return i
        return None

    chars = load_chars()
    have = [(cp, n) for cp, _, n in chars if source_of(cp) is not None]
    missing = [cp for cp, _, _ in chars if source_of(cp) is None]
    hot = {cp for cp, _ in have[:HOT_COUNT]}

    os.makedirs(OUT_DIR, exist_ok=True)
    for old in glob.glob(os.path.join(OUT_DIR, f'{style}-*.woff2')):
        os.remove(old)

    faces = []          # (檔名, unicode-range, 字數, 大小)
    total = 0

    def emit(prefix, i, cps, rng):
        nonlocal total
        font = sources[i].ttf(cps)
        rename(font, family)
        font.flavor = 'woff2'
        buf = io.BytesIO()
        font.save(buf)
        data = buf.getvalue()
        name = f'{prefix}-{hashlib.sha1(data).hexdigest()[:10]}.woff2'
        with open(os.path.join(OUT_DIR, name), 'wb') as f:
            f.write(data)
        total += len(data)
        faces.append((name, rng, len(cps), len(data)))

    # 一般塊：熱門字以外，依來源、碼位排序切塊；unicode-range 用整段連續範圍，CSS 才短
    idx = 0
    for i in range(len(sources)):
        rest = sorted(cp for cp, _ in have if cp not in hot and source_of(cp) == i)
        for k in range(0, len(rest), CHUNK_SIZE):
            part = rest[k:k + CHUNK_SIZE]
            emit(f'{style}-{idx:02d}', i, part, f'U+{part[0]:X}-{part[-1]:X}')
            idx += 1
    # 熱門塊最後宣告（同一字型名稱下，後宣告的優先比對）
    for i in range(len(sources)):
        part = sorted(cp for cp in hot if source_of(cp) == i)
        if part:
            emit(f'{style}-hot{i}', i, part, ranges(part))

    by_source = [sum(1 for cp, _ in have if source_of(cp) == i) for i in range(len(sources))]
    css = [
        f'/* {STYLES[style]["label"]}罕見字補字 {family}：由 tools/rare-chars/build-style-fonts.py 產生，請勿手改。',
        ' * 來源與授權見 vendor/fonts/rare/README.txt；這裡沒收的字由明體的 mdRare 補上。',
        f' * {len(have):,} 字（' + '、'.join(f'{os.path.basename(os.path.normpath(p))} {n:,}' for p, n in zip(paths, by_source))
        + f'）、{len(faces)} 塊、合計 {total / 1024:,.0f} KB；瀏覽器只下載頁面用到的塊。 */',
    ]
    for name, rng, n, size in faces:
        css.append(
            f"@font-face{{font-family:'{family}';font-style:normal;font-weight:100 900;font-display:swap;"
            f"src:url('{name}') format('woff2');unicode-range:{rng}}} /* {n} 字 {size // 1024} KB */"
        )
    with open(os.path.join(OUT_DIR, f'rare-{style}.css'), 'w', encoding='utf-8') as f:
        f.write('\n'.join(css) + '\n')

    print(f'{style}: {len(have)} 字 → {len(faces)} 塊，{total / 1024:,.0f} KB；來源沒有的 {len(missing)} 字')


if __name__ == '__main__':
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2:])
