from zipfile import ZipFile

from conftest import find_artifact


def test_renamed_folder_preserves_all_pages():
    with ZipFile(find_artifact('batch-original.zip')) as original, ZipFile(find_artifact('batch-renamed.zip')) as renamed:
        assert renamed.testzip() is None
        assert len(set(renamed.namelist())) == len(original.namelist()) == 3
        assert all(name.endswith('.png') for name in renamed.namelist())
        assert sorted(renamed.read(name) for name in renamed.namelist()) == sorted(original.read(name) for name in original.namelist())
