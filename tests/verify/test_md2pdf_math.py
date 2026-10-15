# -*- coding: utf-8 -*-
"""md2pdf 数学公式括号定界符 + Markdown 转图片产物校验。

产物由 tests/e2e/md2pdf-math.spec.js 真实下载到 tests/e2e/.artifacts/，
缺失时对应测试自动 skip（不算失败）。

判定策略：
- 文本型 PDF：正文中文以真实文字绘制、可抽取；
- LaTeX 括号定界符（\\( \\) \\[ \\]）与裸 TeX 命令（\\sum \\frac 等）
  不得残留在文本层——公式应被 KaTeX 渲染为矢量图形而非原文；
- 转图片产物为合法位图、非空白。
"""
import pytest

from conftest import find_artifact

pytestmark = pytest.mark.verify

# TeX 命令残留黑名单：任一出现都说明公式没被渲染、原样进了文本层
TEX_LEAKS = ("\\(", "\\)", "\\[", "\\]", "\\sum", "\\frac", "\\max", "\\mathcal", "\\left")


def test_md2pdf_math_text_layer():
    """正文中文真实文字绘制；定界符/TeX 命令零残留。"""
    import fitz

    p = find_artifact("md2pdf-mathbrackets.pdf")
    doc = fitz.open(str(p))
    try:
        assert doc.page_count >= 1, f"页数不足：{doc.page_count}"
        text = "".join(page.get_text() for page in doc)
        for needle in ("动态规划题面", "转移方程", "复杂度"):
            assert needle in text, f"文本层缺少「{needle}」——正文未以真实文字绘制"
        for bad in TEX_LEAKS:
            assert bad not in text, f"文本层残留 LaTeX 定界符/命令「{bad}」——公式未渲染为图形"
        words = doc[0].get_text("words")
        assert len(words) >= 5, f"首页文本层 word 数 {len(words)} < 5"
    finally:
        doc.close()


def test_md2pdf_math_ink():
    """首页非空白：公式矢量图形 + 文字共同贡献墨水占比。"""
    import fitz

    p = find_artifact("md2pdf-mathbrackets.pdf")
    doc = fitz.open(str(p))
    try:
        pix = doc[0].get_pixmap(dpi=80)
        s = pix.samples
        n = pix.width * pix.height
        ink = sum(1 for j in range(0, n, 3) if max(s[j * 3], s[j * 3 + 1], s[j * 3 + 2]) < 245)
        assert ink > 100, f"首页疑似空白（墨水抽样 {ink}）"
    finally:
        doc.close()


def _png_assertions(path, min_side=300):
    """通用 PNG 校验：魔数 + PIL 可解码 + 尺寸合理 + 非纯白。"""
    from PIL import Image

    assert path.read_bytes()[:8] == b"\x89PNG\r\n\x1a\n", "PNG 魔数不符"
    im = Image.open(path)
    im.load()
    assert im.width >= min_side and im.height >= min_side, f"尺寸异常：{im.size}"
    rgb = im.convert("RGB")
    # 抽样非纯白（白底排版应有文字/公式墨迹）
    px = rgb.load()
    dark = sum(
        1 for x in range(0, rgb.width, 17) for y in range(0, rgb.height, 17)
        if max(px[x, y]) < 245
    )
    assert dark > 20, f"图片疑似空白（暗像素抽样 {dark}）"
    return im


def test_md2img_page_png():
    """逐页图片产物：合法 PNG、A4 纵向 150DPI 量级尺寸、有内容。"""
    im = _png_assertions(find_artifact("md2img-page.png"), min_side=600)
    # 150 DPI 下 A4 宽 ≈ 1240px（允许 96–300 DPI 全档范围）
    assert 300 <= im.width <= 4000, f"页宽异常：{im.width}"


def test_md2img_long_png():
    """长图产物：合法 PNG、非空白（长图宽=页宽、高≥单页，逐页拼接内容完整）。"""
    _png_assertions(find_artifact("md2img-long.png"), min_side=400)
