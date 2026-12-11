import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'web/package.json'));
const { chromium } = require('playwright');
const source = await readFile(path.join(root, 'assets/app-icon.svg'), 'utf8');
const groupStart = '  <g transform="translate(8 12) scale(.85)">';
const groupOffset = source.indexOf(groupStart);
const groupEnd = source.indexOf('  </g>', groupOffset);
if (groupOffset < 0 || groupEnd < 0) throw new Error('The desktop SVG must contain the shared VT mark group');
const mark = source.slice(groupOffset + groupStart.length, groupEnd);
const standalone = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" fill="none">
  <title>Vetra</title>
  <g transform="translate(-2 2)">${mark}  </g>
</svg>
`;

let executablePath = process.env.CHROME_PATH || chromium.executablePath();
if (!existsSync(executablePath) && process.env.LOCALAPPDATA) {
  const cache = path.join(process.env.LOCALAPPDATA, 'ms-playwright');
  const entries = existsSync(cache) ? await readdir(cache) : [];
  executablePath = entries.filter(name => /^chromium-[0-9]+$/.test(name))
    .sort((left, right) => Number(right.split('-')[1]) - Number(left.split('-')[1]))
    .map(name => path.join(cache, name, 'chrome-win64/chrome.exe')).find(candidate => existsSync(candidate));
}
const browser = await chromium.launch({ headless: true, executablePath });
try {
  const page = await browser.newPage();
  async function rasterize(size) {
    const data = await page.evaluate(async ({ svg, size }) => {
      const image = new Image();
      image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = size;
      canvas.getContext('2d').drawImage(image, 0, 0, size, size);
      return canvas.toDataURL('image/png').split(',')[1];
    }, { svg: source, size });
    return Buffer.from(data, 'base64');
  }
  await writeFile(path.join(root, 'web/public/favicon.svg'), source);
  await writeFile(path.join(root, 'web/public/logo.svg'), standalone);
  const build = path.join(root, 'desktop/src-tauri');
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  if (existsSync(build)) {
    const windows = path.join(build, 'icons');
    if (existsSync(windows)) {
      const images = [];
      for (const size of sizes) images.push(await rasterize(size));
      const directory = Buffer.alloc(6 + sizes.length * 16);
      directory.writeUInt16LE(1, 2);
      directory.writeUInt16LE(sizes.length, 4);
      let offset = directory.length;
      sizes.forEach((size, index) => {
        const entry = 6 + index * 16;
        directory[entry] = directory[entry + 1] = size === 256 ? 0 : size;
        directory.writeUInt16LE(1, entry + 4);
        directory.writeUInt16LE(32, entry + 6);
        directory.writeUInt32LE(images[index].length, entry + 8);
        directory.writeUInt32LE(offset, entry + 12);
        offset += images[index].length;
      });
      await writeFile(path.join(windows, 'icon.ico'), Buffer.concat([directory, ...images]));
    }
  }
  console.log(JSON.stringify({ source: 'assets/app-icon.svg', favicon: 'synced', standaloneMark: 'synced', desktopBuild: existsSync(build), icoSizes: existsSync(path.join(build, 'icons')) ? sizes : [] }));
} finally {
  await browser.close();
}
