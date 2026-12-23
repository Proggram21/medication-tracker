'use strict';

/*
 * Builds the folder that the Android app (and any web browser) loads: www/.
 * It is the same page as the desktop app, plus the small storage bridge from
 * src/web/bridge.js in place of the Electron preload script.
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const src = path.join(root, 'src');
const out = path.join(root, 'www');

function copy(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'core'), { recursive: true });

let html = fs.readFileSync(path.join(src, 'renderer', 'index.html'), 'utf8');
const calcTag = '<script src="../core/calc.js"></script>';
if (!html.includes(calcTag)) {
  console.error('index.html: script tag for calc.js not found');
  process.exit(1);
}
html = html
  .replace(calcTag, '<script src="core/calc.js"></script>')
  .replace('<script src="app.js"></script>', '<script src="bridge.js"></script>\n  <script src="app.js"></script>');
fs.writeFileSync(path.join(out, 'index.html'), html, 'utf8');

copy(path.join(src, 'renderer', 'styles.css'), path.join(out, 'styles.css'));
copy(path.join(src, 'renderer', 'app.js'), path.join(out, 'app.js'));
copy(path.join(src, 'core', 'calc.js'), path.join(out, 'core', 'calc.js'));
copy(path.join(src, 'web', 'bridge.js'), path.join(out, 'bridge.js'));

console.log('Built www/ (' + fs.readdirSync(out).join(', ') + ')');
