"""Construire l'archive lue par les lanceurs Windows CapFacture."""
import argparse
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("updater", type=Path)
parser.add_argument("directory", type=Path)
args = parser.parse_args()
root = Path(__file__).resolve().parents[1]
package = json.loads((root / "package.json").read_text(encoding="utf-8"))
assert package["name"] == "capfacture"
assert args.updater.is_file(), "Exécutable du module de mise à jour absent"
assert args.updater.read_bytes()[:2] == b"MZ", "Module de mise à jour Windows attendu"
args.directory.mkdir(parents=True, exist_ok=True)
output = args.directory / "CapFacture-Windows-amd64.zip"

files = [root / name for name in (
    "DEMARRER-CapFacture.cmd", "LISEZ-MOI.md", "package.json", "server.js",
    "windows/bootstrap.js", "windows/restart-worker.js"
)]
for directory in ("lib", "public"):
    files.extend(path for path in (root / directory).rglob("*") if path.is_file())

def add(archive, path, name):
    item = ZipInfo(name)
    item.external_attr = 0o644 << 16
    archive.writestr(item, path.read_bytes(), compress_type=ZIP_DEFLATED)

with ZipFile(output, "w", ZIP_DEFLATED) as archive:
    for path in sorted(files):
        name = path.relative_to(root)
        assert not path.is_symlink() and path.suffix not in (".sqlite", ".sqlite3", ".db")
        add(archive, path, f"CapFacture/{name.as_posix()}")
    add(archive, args.updater, "CapFacture/windows/CapFacture-Updates.exe")
with ZipFile(output) as archive:
    assert archive.testzip() is None
print(f"CapFacture {package['version']} · {output}")
