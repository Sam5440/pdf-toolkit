# -*- coding: utf-8 -*-
"""水印 / 叠加产物校验：像素级存在性 + 结构完整性。

注：整页「平均差」对小块水印/叠加极不敏感（单个小字水印的整页均值 ~0.2），
存在性断言用「显著变化区块数 / 特征像素计数」，对水印大小不敏感且抗噪。
"""
from zipfile import ZipFile

import pytest

from conftest import fixture, find_artifact

pytestmark = pytest.mark.verify


def _changed_blocks(source, output, dpi=72, thresh=25, block=32):
    """渲染同页，返回像素差 > thresh 的 block×block 区块数与最大像素差。"""
    from PIL import Image, ImageChops

    def render(page):
        pixels = page.get_pixmap(dpi=dpi)
        return Image.frombytes("RGB", (pixels.width, pixels.height), pixels.samples)

    diff = ImageChops.difference(render(source), render(output))
    peaks = []
    for top in range(0, diff.height, block):
        for left in range(0, diff.width, block):
            region = diff.crop((left, top, left + block, top + block))
            peaks.append(max(high for low, high in region.getextrema()))
    return sum(peak > thresh for peak in peaks), max(peaks)


def test_watermark_pdf():
    """水印产物：页数不变、原文字保留、第1页渲染与原件存在显著像素差（水印真实落页）。"""
    p = find_artifact("watermark-out.pdf")
    src = fixture("multi3.pdf")
    import fitz

    d_src, d_out = fitz.open(str(src)), fitz.open(str(p))
    assert d_out.page_count == d_src.page_count, f"页数应不变：{d_src.page_count} → {d_out.page_count}"
    text = d_out[0].get_text()
    assert "Fixture Page 1" in text, "加水印后原有文字丢失"
    blocks, maxd = _changed_blocks(d_src[0], d_out[0])
    assert blocks >= 3 and maxd > 25, \
        f"第1页与原件几乎相同（变化区块 {blocks}、最大差 {maxd}），水印可能未生效"
    d_src.close()
    d_out.close()


def test_watermark_raster_pdf():
    """每页合成一张整页图片，原文墨迹保留，红色水印遍布页面九个区域。"""
    import fitz

    with fitz.open(fixture("multi3.pdf")) as source, fitz.open(find_artifact("watermark-raster.pdf")) as output:
        assert output.page_count == source.page_count
        for original, page in zip(source, output):
            label = f"第 {page.number + 1} 页"
            assert page.rect == original.rect, f"{label} 尺寸变化"
            assert not page.get_text().strip(), f"{label} 仍有可提取的文字"
            drawings = page.get_bboxlog()
            assert len(drawings) == 1 and drawings[0][0] == "fill-image", f"{label} 未合成为单张图片"
            assert drawings[0][1] == pytest.approx(tuple(page.rect), abs=0.1), f"{label} 图片没有铺满页面"

            pixels = page.get_pixmap(dpi=72)
            original_red = original.get_pixmap(dpi=72).samples[::3]
            dark = [index for index, red in enumerate(original_red) if red < 100]
            output_red = pixels.samples[::3]
            retained = sum(output_red[index] < 180 for index in dark)
            assert retained > len(dark) * 0.6, f"{label} 原文墨迹缺失或错位"

            red_counts = [0] * 9
            for row in range(0, pixels.height, 2):
                for column in range(0, pixels.width, 2):
                    red, green, blue = pixels.pixel(column, row)
                    if red > 215 and 70 <= green <= 145 and 70 <= blue <= 145:
                        region = (row * 3 // pixels.height) * 3 + column * 3 // pixels.width
                        red_counts[region] += 1
            assert min(red_counts) > 20, f"{label} 红色水印覆盖不足，各区像素数 {red_counts}"


def test_watermark_batch_zip():
    """批量导出精确命名，逐份比对页数、旋转、原文和水印在每页形成的可见变化。"""
    import fitz

    expected = {
        "合同初稿_水印_内部审核文件禁止擅自.pdf": "multi3.pdf",
        "rotated90_水印_内部审核文件禁止擅自.pdf": "rotated90.pdf",
    }
    with ZipFile(find_artifact("watermark-batch.zip")) as archive:
        assert sorted(archive.namelist()) == sorted(expected)
        for name, source_name in expected.items():
            with fitz.open(fixture(source_name)) as source, fitz.open(stream=archive.read(name), filetype="pdf") as output:
                assert output.page_count == source.page_count, name
                for original, page in zip(source, output):
                    label = f"{name} 第 {page.number + 1} 页"
                    assert page.rect == original.rect and page.rotation == original.rotation, label
                    assert original.get_text().strip() in page.get_text(), f"{label} 原文丢失"
                    blocks, maxd = _changed_blocks(original, page)
                    assert blocks >= 3 and maxd > 25, f"{label} 未检测到可见水印"


def test_watermark_background_and_page_variables():
    import fitz

    with ZipFile(find_artifact('watermark-mixed.zip')) as archive:
        assert len(archive.namelist()) == 2
        for name in archive.namelist():
            source = name.split('_水印_')[0] + '.pdf'
            with fitz.open(stream=archive.read(name), filetype='pdf') as document:
                for page in document:
                    text = page.get_text()
                    assert source in text
                    assert any(font[3] == 'Helvetica-Bold' for font in page.get_fonts())
                    if page.number % 2 == 0:
                        assert f'PRINT {page.number + 1}/{document.page_count}' in text
                    else:
                        assert 'PRINT' not in text
                    pixels = page.get_pixmap(dpi=72)
                    red, green, blue = pixels.pixel(pixels.width // 2, pixels.height // 2)
                    assert red > 180 and green < 100 and blue < 100


def test_watermark_rotated_pdf():
    """旋转页（/Rotate=90）水印产物：旋转保留、渲染存在水印墨迹（默认灰 #888888、小字单点）。

    e2e 场景为单个小号灰字水印，整页均值差仅 ~0.2，因此用「中性灰特征像素计数」验证。
    """
    p = find_artifact("watermark*rot*.pdf")
    src = fixture("rotated90.pdf")
    import fitz

    d = fitz.open(str(p))
    assert d.page_count == 1
    assert d[0].rotation == 90, f"旋转属性应保留，实际 {d[0].rotation}"
    gray = 0
    pix = d[0].get_pixmap(dpi=72)
    for y in range(0, pix.height, 2):
        for x in range(0, pix.width, 2):
            v = pix.pixel(x, y)
            if 175 <= v[0] <= 235 and abs(v[0] - v[1]) < 8 and abs(v[1] - v[2]) < 8:
                gray += 1
    assert gray >= 100, f"旋转页未找到水印墨迹（灰色特征像素 {gray}），水印可能未覆盖旋转页"
    d.close()


def test_overlay_pdf():
    """叠加产物：页数=底稿页数、每页渲染与底稿存在显著局部差异（覆盖层真实存在）。"""
    p = find_artifact("overlay-out.pdf")
    src = fixture("multi3.pdf")
    import fitz

    d_src, d_out = fitz.open(str(src)), fitz.open(str(p))
    assert d_out.page_count == d_src.page_count, f"叠加后页数应=底稿：{d_src.page_count} → {d_out.page_count}"
    blocks, maxd = _changed_blocks(d_src[0], d_out[0])
    assert blocks >= 5 and maxd > 25, \
        f"第1页与底稿几乎相同（变化区块 {blocks}、最大差 {maxd}），覆盖层可能未生效"
    d_src.close()
    d_out.close()
