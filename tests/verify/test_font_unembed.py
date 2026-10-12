# -*- coding: utf-8 -*-
"""移除字体嵌入限制产物校验（浏览器生产、fontTools 独立交叉验证）。

产物命名约定（e2e font-unembed.spec.js 保存到 tests/e2e/.artifacts/）：
  fu-plain.ttf  fu-renamed.ttf  fu-gbk-renamed.ttf  fu-custom-renamed.ttf
夹具：unembed-font.ttf（fsType=2，中英双语家族名）
"""
import struct

import pytest

from conftest import fixture, find_artifact

pytestmark = pytest.mark.verify

ZH = (3, 0x804)   # Windows 简体中文记录
EN = (3, 0x409)   # Windows 英文记录
MAC = (1, 0x0000)  # Macintosh 记录


def _font(path):
    from fontTools.ttLib import TTFont

    return TTFont(str(path))  # lazy=False：全表加载即结构完整性检查


def _names(font, nameID):
    return {(r.platformID, r.langID): r.toUnicode() for r in font["name"].names if r.nameID == nameID}


def _file_checksum_ok(path):
    """sfnt 整体校验和 == 0xB1B0AFBA（含 checkSumAdjustment 的规范自洽）"""
    data = path.read_bytes()
    if len(data) % 4:
        data += b"\0" * (4 - len(data) % 4)
    total = sum(struct.unpack(f">{len(data) // 4}I", data)) % 0x100000000
    return total == 0xB1B0AFBA


def test_fixture_is_restricted():
    """夹具本体：fsType=2、中英双语家族名（对照基线）"""
    f = _font(fixture("unembed-font.ttf"))
    assert f["OS/2"].fsType == 2
    names = _names(f, 1)
    assert names[EN] == "DemoUnembedFont"
    assert names[ZH] == "演示字体"


def test_plain_fsType_zero_and_names_untouched():
    """仅解锁版：fsType 0，名称记录与原字体完全一致，整体校验和自洽"""
    art = find_artifact("fu-plain.ttf")
    f = _font(art)
    assert f["OS/2"].fsType == 0
    assert _names(f, 1) == {MAC: "DemoUnembedFont", EN: "DemoUnembedFont", ZH: "演示字体"}
    assert _names(f, 6) == {MAC: "DemoUnembedFont-Regular", EN: "DemoUnembedFont-Regular", ZH: "DemoUnembedFont-Regular"}
    assert _file_checksum_ok(art)
    assert f.getGlyphOrder() == [".notdef", "A"]  # 字形表未受影响


def test_renamed_suffixes_and_ps_name():
    """改名版：中文 -无嵌入限制版本 / 英文 -FreeEmbed / PS 名统一 / fsType 0"""
    art = find_artifact("fu-renamed.ttf")
    f = _font(art)
    assert f["OS/2"].fsType == 0
    fam = _names(f, 1)
    assert fam[ZH] == "演示字体-无嵌入限制版本"
    assert fam[EN] == "DemoUnembedFont-FreeEmbed"
    assert fam[MAC] == "DemoUnembedFont-FreeEmbed"
    full = _names(f, 4)
    assert full[ZH] == "演示字体-无嵌入限制版本"
    # 唯一 ID：原文本内的家族名被替换（中英两条）
    uid = _names(f, 3)
    assert uid[ZH] == "Demo:演示字体-无嵌入限制版本 Regular"
    assert uid[EN] == "Demo:DemoUnembedFont-FreeEmbed Regular"
    # PostScript 名全记录统一，不含空格
    for ps in _names(f, 6).values():
        assert ps == "DemoUnembedFont-FreeEmbed"
        assert " " not in ps
    assert _file_checksum_ok(art)


def test_gbk_zip_output_font_intact():
    """GBK 名 zip 解出的字体产物：改名正确 + 字体完整（zip 修复未破坏字节）"""
    art = find_artifact("fu-gbk-renamed.ttf")
    f = _font(art)
    assert f["OS/2"].fsType == 0
    fam = _names(f, 1)
    assert fam[ZH] == "演示字体-无嵌入限制版本"
    assert fam[EN] == "DemoUnembedFont-FreeEmbed"
    assert _file_checksum_ok(art)


def test_custom_suffixes():
    """自定义后缀：中文 -可嵌入版 / 英文 -EmbedOK 写入 name 表"""
    art = find_artifact("fu-custom-renamed.ttf")
    f = _font(art)
    fam = _names(f, 1)
    assert fam[ZH] == "演示字体-可嵌入版"
    assert fam[EN] == "DemoUnembedFont-EmbedOK"
    for ps in _names(f, 6).values():
        assert ps == "DemoUnembedFont-EmbedOK"
    assert f["OS/2"].fsType == 0
