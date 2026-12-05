import json
import os
import subprocess
import sys
import tempfile
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
with open(os.path.join(ROOT, "manifest.json"), encoding="utf-8") as manifest:
    VERSION = json.load(manifest)["version"]
OUT = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.join(ROOT, "dist", "homework-helper-" + VERSION + ".zip")

subprocess.run(["node", os.path.join(ROOT, "tools", "release", "browser-regression.mjs")], check=True)
release = json.loads(subprocess.check_output(
    ["node", os.path.join(ROOT, "tools", "release", "formal-sources.mjs")], encoding="utf-8"
))
files, formal = release["files"], release["formal"]

os.makedirs(os.path.dirname(OUT), exist_ok=True)
with tempfile.TemporaryDirectory(dir=os.path.dirname(OUT)) as stage:
    candidate = os.path.join(stage, "bundle.zip")
    with zipfile.ZipFile(candidate, "w", zipfile.ZIP_DEFLATED, 9) as z:
        for rel in files:
            if rel in formal:
                z.writestr("auto-homework-engine/" + rel, formal[rel])
            else:
                z.write(os.path.join(ROOT, rel), "auto-homework-engine/" + rel)
    os.replace(candidate, OUT)

print("version", VERSION)
print("entries", len(files))
print("size", os.path.getsize(OUT))
