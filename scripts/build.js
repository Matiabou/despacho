// Arma public/index.html (servidor) y dist/demo.html (demo autónoma) incrustando el motor en la plantilla.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const tpl = fs.readFileSync(path.join(root, 'public', 'template.html'), 'utf8');
const engine = fs.readFileSync(path.join(root, 'src', 'engine.js'), 'utf8');
const app = fs.readFileSync(path.join(root, 'public', 'app.js'), 'utf8');
if (app.includes('</script')) throw new Error('app.js no puede contener </script>');
if (engine.includes('</script')) throw new Error('el motor no puede contener </script>');
const html = tpl.replace('<script>/*__APP__*/</script>', () => '<script>\n' + app + '\n</script>').replace('<script>/*__ENGINE__*/</script>', () => '<script>/*__REMOTE__*/</script>\n<script>\n' + engine + '\n</script>');
fs.writeFileSync(path.join(root, 'public', 'index.html'), html);
fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
fs.writeFileSync(path.join(root, 'dist', 'demo.html'), html);
console.log(`index.html y dist/demo.html listos (${(html.length / 1024).toFixed(0)} KB)`);
