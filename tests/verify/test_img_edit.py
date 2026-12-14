# -*- coding: utf-8 -*-
"""图片编辑簇（img-stitch / img-crop / img-edit / img-text / img-merge）产物独立校验。

Pillow 交叉验证浏览器 Canvas 产物：拼接布局尺寸与像素采样、裁剪区域一致、
旋转宽高互换与翻转、文字叠加像素变化、叠加合成角落采样。产物只读，缺失自动 skip。
"""
import io
import zipfile

from PIL import Image
import pytest

from conftest import find_artifact, fixture

pytestmark = pytest.mark.verify

RED = (198, 40, 40)  # red.png 纯色
BLUE = (40, 90, 200)  # blue.png 纯色
TOL = 6  # PNG 编码后通道容差


def near(a, b, tol=TOL):
    return all(abs(x - y) <= tol for x, y in zip(a[:3], b))


def test_stitch_horizontal_layout_and_pixels():
    """横向拼接 504×160：左半红、右半蓝（blue 等高缩放段），背景无间隙露白。"""
    p = find_artifact("img-stitch-h.png")
    with Image.open(p) as im:
        im = im.convert("RGB")
        assert im.size == (504, 160)
        assert near(im.getpixel((30, 80)), RED)  # red 段中心
        assert near(im.getpixel((400, 80)), BLUE)  # blue 段中心（缩放后仍纯色）
        # 间距 8px 白底：244 附近是背景
        assert near(im.getpixel((244, 80)), (255, 255, 255))


def test_stitch_grid_layout():
    """网格 2 列 488×160：左格红、右格 blue contain 居中（上下留白为背景色）。"""
    p = find_artifact("img-stitch-grid.png")
    with Image.open(p) as im:
        im = im.convert("RGB")
        assert im.size == (488, 160)
        assert near(im.getpixel((120, 80)), RED)  # 左格中心
        assert near(im.getpixel((364 + 40, 80)), BLUE)  # 右格 blue 主体（240×150 居中）
        assert near(im.getpixel((364 + 40, 4)), (255, 255, 255))  # blue 上方留白


def test_stitch_order_swap():
    """下移排序后 blue 在前：628×200，首段蓝尾段红。"""
    p = find_artifact("img-stitch-swap.png")
    with Image.open(p) as im:
        im = im.convert("RGB")
        assert im.size == (628, 200)
        assert near(im.getpixel((160, 100)), BLUE)
        assert near(im.getpixel((480, 100)), RED)


def test_crop_numeric_region():
    """数值裁剪 120×80：导出尺寸与 red 原色一致（整块纯色）。"""
    p = find_artifact("img-crop-num.png")
    with Image.open(p) as im:
        im = im.convert("RGB")
        assert im.size == (120, 80)
        assert near(im.getpixel((60, 40)), RED)


def test_crop_square_ratio():
    """1:1 收敛 158×158（240×160 内最大方框）。"""
    p = find_artifact("img-crop-square.png")
    with Image.open(p) as im:
        assert im.size == (158, 158)


def test_crop_drag_handle():
    """拖右下角手柄：180×160。"""
    p = find_artifact("img-crop-drag.png")
    with Image.open(p) as im:
        assert im.size == (180, 160)


def test_edit_rotate90_swap():
    """photo_l（1200×900）旋转 90°：900×1200。"""
    p = find_artifact("img-edit-rot90.png")
    with Image.open(p) as im:
        assert im.size == (900, 1200)


def test_edit_scale_half():
    """等比缩放 50%：600×450。"""
    p = find_artifact("img-edit-half.png")
    with Image.open(p) as im:
        assert im.size == (600, 450)


def test_edit_content_scaled_not_clipped():
    with zipfile.ZipFile(find_artifact('img-edit-content.zip')) as archive:
        assert len(archive.namelist()) == 2
        with Image.open(io.BytesIO(archive.read(archive.namelist()[0]))) as image:
            assert image.size == (120, 80)
            assert near(image.getpixel((3, 3)), (255, 255, 255))
            assert near(image.getpixel((15, 40)), RED)
            assert near(image.getpixel((105, 40)), BLUE)


def test_edit_keeps_alpha():
    with zipfile.ZipFile(find_artifact('img-edit-content.zip')) as archive:
        with Image.open(io.BytesIO(archive.read(archive.namelist()[1]))) as image:
            assert image.size == (150, 100)
            assert image.convert('RGBA').getpixel((10, 10))[3] == 128


def test_stitch_transparent_background():
    with Image.open(find_artifact('img-stitch-transparent.png')) as image:
        assert image.format == 'PNG'
        assert image.mode == 'RGBA'
        assert image.getpixel((10, 10))[3] == 128
        assert image.getpixel((304, 40))[3] == 0
        assert image.getpixel((320, 40))[3] == 255


def test_crop_auto_content():
    with Image.open(find_artifact('img-crop-auto.png')) as image:
        assert image.size == (200, 120)
        assert near(image.getpixel((0, 0)), RED)
        assert near(image.getpixel((199, 119)), BLUE)


@pytest.mark.parametrize('tool', ['convert', 'img-crop', 'img-text', 'img-merge'])
def test_jpeg_alpha_becomes_white(tool):
    with Image.open(find_artifact(f'{tool}-alpha.jpg')) as image:
        assert image.format == 'JPEG'
        assert near(image.getpixel((5, 5)), (132, 227, 167))


def test_text_overlay_pixels_changed():
    """red 底叠加白字：中心行应出现大量非红像素（文字白/描边黑），非中心仍为红。"""
    p = find_artifact("img-text-single.png")
    with Image.open(p) as im:
        im = im.convert("RGB")
        assert im.size == (240, 160)
        center = im.crop((60, 60, 180, 100))  # 正中锚点文字区
        colors = center.getcolors(maxcolors=65536) or []
        non_red = sum(n for n, c in colors if not near(c, RED))
        total = center.size[0] * center.size[1]
        assert non_red / total > 0.05, f"中心文字像素占比过低：{non_red}/{total}"
        # 左上角落远离文字：仍纯红
        assert near(im.getpixel((6, 6)), RED)


def test_text_tile_mode():
    """平铺模式：尺寸不变，四角区域也出现文字像素（平铺覆盖全图）。"""
    p = find_artifact("img-text-tile.png")
    with Image.open(p) as im:
        im = im.convert("RGB")
        assert im.size == (240, 160)
        corner = im.crop((0, 0, 60, 40))
        colors = corner.getcolors(maxcolors=65536) or []
        non_red = sum(n for n, c in colors if not near(c, RED))
        assert non_red > 0, "平铺模式下左上角应出现文字像素"


def test_merge_canvas_is_base():
    """叠加合并：画布 = 底图 240×160；右下角默认锚点应出现 blue 覆盖、左上角仍 red。"""
    p = find_artifact("img-merge-basic.png")
    with Image.open(p) as im:
        im = im.convert("RGB")
        assert im.size == (240, 160)
        # 上层默认宽 30% 底图宽 = 72px，右下锚点：右下区应有 blue
        assert near(im.getpixel((210, 130)), BLUE)
        assert near(im.getpixel((10, 10)), RED)


def test_foundation_fixture_sizes():
    """夹具自检：red/blue 尺寸与纯色是全部尺寸/像素断言的前提。"""
    with Image.open(fixture("red.png")) as im:
        assert im.size == (240, 160)
        assert near(im.convert("RGB").getpixel((10, 10)), RED)
    with Image.open(fixture("blue.png")) as im:
        assert im.size == (320, 200)
        assert near(im.convert("RGB").getpixel((10, 10)), BLUE)
