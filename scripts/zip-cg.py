"""Zip a CrazyGames build: python scripts/zip-cg.py <build dir> <out dir> <name>.

Leaves out what only the Vercel site uses (press kit, link-preview image, offline worker, install
manifest), puts index.html at the zip root, and fails above CrazyGames' limits
(50 MB initial download without their SDK, 1,500 files).
"""
import os, subprocess, sys, zipfile

SKIP_DIRS = {'presskit'}
SKIP_FILES = {'og-image.jpg', 'sw.js', 'manifest.webmanifest', 'sitemap.xml', 'robots.txt'}
MAX_BYTES, MAX_FILES = 50 * 1024 * 1024, 1500

src, out, name = sys.argv[1:4]
if not os.path.isfile(os.path.join(src, 'index.html')):
    sys.exit(f'{src}/index.html missing')
files = []
for root, dirs, names in os.walk(src):
    dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
    for n in names:
        if n in SKIP_FILES and root == src:
            continue
        files.append(os.path.join(root, n))
total = sum(os.path.getsize(f) for f in files)
sha = subprocess.run(['git', 'rev-parse', '--short', 'HEAD'], capture_output=True, text=True).stdout.strip() or 'local'
os.makedirs(out, exist_ok=True)
zpath = os.path.join(out, f'{name}-{sha}.zip')
with zipfile.ZipFile(zpath, 'w', zipfile.ZIP_DEFLATED) as z:
    for f in files:
        z.write(f, os.path.relpath(f, src).replace(os.sep, '/'))
print(f'{zpath}: {len(files)} files, {total / 1048576:.1f} MB unzipped, {os.path.getsize(zpath) / 1048576:.1f} MB zipped')
if total > MAX_BYTES or len(files) > MAX_FILES:
    sys.exit(f'Over the CrazyGames limits ({MAX_BYTES // 1048576} MB, {MAX_FILES} files)')
