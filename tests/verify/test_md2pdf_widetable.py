# -*- coding: utf-8 -*-
"""md2pdf 宽表格回归校验：内置引擎折行丢字 + Typst 引擎跨页表格丢行。

产物由 tests/e2e/md2pdf-widetable.spec.js 真实下载到 tests/e2e/.artifacts/，
缺失时对应测试自动 skip（不算失败）。

回归背景（2026-10，问题文件/代码冗余调查报告.md 实测暴露）：
- 内置引擎 wrapRows 的 spaceAt 回退在 CJK 长句折行时成段丢字（268 处 10 字窗缺失）；
- Typst 引擎 pandoc #figure 包装表格不可跨页 → 跨页大表丢行/叠印/表前空白页。

判定策略：夹具里的 FID 标记串必须全部出现在 PDF 文本层（宁缺勿滥的强断言）。
"""
import pytest

pytestmark = pytest.mark.verify

# 与 scripts/build_fixtures.py wide_table_md_bytes 对应的锚点串
# 45 行设计：单页放不下——若 Typst 引擎的 #figure 解包回归（编译吃到未处理 source），
# 超页行会整体丢失，本断言即红；解包正常时跨页表头重复、行全在。
ROW_IDS = [f"FID-ROW-{i:02d}" for i in range(1, 46)]
PARA_ANCHOR = "FID-PARA-OK"
LONG_ANCHOR = "FID-LONG-END"


def _pdf_text(pdf):
    import fitz

    doc = fitz.open(str(pdf))
    try:
        # \u200b：Typst 引擎会在长 ASCII 串里插零宽断点，锚点串比对前必须剥掉
        # （FID-LONG-END 提取出来是 FID‌-LONG‌-END 夹零宽空格；顺带它就是管线真实生效的金丝标记）
        return "".join(doc[i].get_text() for i in range(doc.page_count)).replace("\n", "").replace("\u200b", "")
    finally:
        doc.close()


def _assert_all_rows(text):
    assert PARA_ANCHOR in text, "正文长句锚点缺失（折行丢字回归）"
    assert LONG_ANCHOR in text, "超长单元格锚点缺失（表格单元格丢字回归）"
    missing = [rid for rid in ROW_IDS if rid not in text]
    assert not missing, f"宽表 {len(missing)}/45 行丢失（跨页表格丢行回归）: {missing[:5]}"


def test_widetable_builtin_no_text_loss():
    from conftest import find_artifact as _f

    pdf = _f("md2pdf-widetable-builtin.pdf")
    if not pdf:
        pytest.skip("内置引擎宽表 e2e 产物缺失")
    _assert_all_rows(_pdf_text(pdf))


def test_widetable_typst_rows_complete():
    from conftest import find_artifact as _f

    pdf = _f("md2pdf-widetable-typst.pdf")
    if not pdf:
        pytest.skip("Typst 引擎宽表 e2e 产物缺失")
    import fitz

    doc = fitz.open(str(pdf))
    pages = doc.page_count
    # 近空白页 = #figure 未解包时表前整页空白的症状（正常跨页表每页都有表头+行文本）
    char_counts = [len(doc[i].get_text().strip()) for i in range(pages)]
    doc.close()
    assert pages >= 2, "宽表应跨页（夹具设计 45 行 6 列必然 >1 页）"
    barren = [i + 1 for i, n in enumerate(char_counts) if n < 20]
    assert not barren, f"第 {barren} 页近空白（figure 未解包/表前空白页回归），各页字符量={char_counts}"
    _assert_all_rows(_pdf_text(pdf))
