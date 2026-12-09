#!/usr/bin/env python3
"""Cache-busting: give every script/style a ?v=<content hash> via an import map in index.html,
so phones and browsers pick up a new version right after a push (GitHub Pages caches files ~10 min).
Run from the repo root before committing:  python3 tools/stamp.py"""
import hashlib, json, pathlib, re
root = pathlib.Path(__file__).resolve().parent.parent
files = sorted([*root.glob('js/*.js'), root / 'config.js', root / 'css/app.css'])
ver = lambda p: hashlib.sha1(p.read_bytes()).hexdigest()[:8]
imap = {'imports': {f'./{p.relative_to(root).as_posix()}': f'./{p.relative_to(root).as_posix()}?v={ver(p)}' for p in files if p.suffix == '.js'}}
html = (root / 'index.html').read_text(encoding='utf-8')
block = '<script type="importmap">' + json.dumps(imap, separators=(',', ':')) + '</script>'
html = re.sub(r'<script type="importmap">.*?</script>', block, html, flags=re.S) if '<script type="importmap">' in html else html.replace('<link rel="stylesheet"', block + '\n  <link rel="stylesheet"', 1)
html = re.sub(r'href="css/app\.css(\?v=[0-9a-f]+)?"', f'href="css/app.css?v={ver(root / "css/app.css")}"', html)
html = re.sub(r'src="js/main\.js(\?v=[0-9a-f]+)?"', f'src="js/main.js?v={ver(root / "js/main.js")}"', html)
(root / 'index.html').write_text(html, encoding='utf-8', newline='')
print('stamped', len(imap['imports']), 'modules')
