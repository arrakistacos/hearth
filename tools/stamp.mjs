// Cache-busting: give every script/style a ?v=<content hash> via an import map in index.html, so phones and
// browsers pick up a new version right after a push. Same result as tools/stamp.py, for machines without
// Python. Run from anywhere before committing:  node tools/stamp.mjs
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ver = (p) => crypto.createHash('sha1').update(fs.readFileSync(path.join(root, p))).digest('hex').slice(0, 8);
const files = [...fs.readdirSync(path.join(root, 'js')).filter((f) => f.endsWith('.js')).map((f) => `js/${f}`), 'config.js'].sort();
const imap = { imports: Object.fromEntries(files.map((p) => [`./${p}`, `./${p}?v=${ver(p)}`])) };
let html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
html = html.replace(/<script type="importmap">[\s\S]*?<\/script>/, () => `<script type="importmap">${JSON.stringify(imap)}</script>`)
  .replace(/href="css\/app\.css(\?v=[0-9a-f]+)?"/, `href="css/app.css?v=${ver('css/app.css')}"`)
  .replace(/src="js\/main\.js(\?v=[0-9a-f]+)?"/, `src="js/main.js?v=${ver('js/main.js')}"`);
fs.writeFileSync(path.join(root, 'index.html'), html);
console.log('stamped', files.length, 'modules');
