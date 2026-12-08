"""Build an unsigned XPI from a fixed list of source paths."""
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo
import json

root = Path(__file__).resolve().parent
version = json.loads((root / "manifest.json").read_text())["version"]
files = [root / name for name in ("manifest.json", "options.html", "options.css")]
files += list((root / "src").glob("*.js")) + list((root / "src").glob("*.css"))
files += list((root / "icons").glob("*.svg"))
output = root / "dist" / f"XScroll-{version}-beta.xpi"
output.parent.mkdir(exist_ok=True)
staged = output.with_suffix(".tmp")
with ZipFile(staged, "w") as extension:
    for source in sorted(files):
        member = ZipInfo(source.relative_to(root).as_posix(), date_time=(1980, 1, 1, 0, 0, 0))
        member.compress_type = ZIP_DEFLATED
        member.external_attr = 0o644 << 16
        extension.writestr(member, source.read_bytes())
with ZipFile(staged) as extension:
    assert extension.testzip() is None
    assert set(extension.namelist()) == {source.relative_to(root).as_posix() for source in files}
staged.replace(output)
print(output)
