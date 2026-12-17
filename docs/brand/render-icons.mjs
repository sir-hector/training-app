// Renders the app icons from the SVGs in docs/brand. Run from the repo root:
// node docs/brand/render-icons.mjs
import sharp from "sharp";
import { writeFileSync, readFileSync } from "node:fs";
const png = (svg, size) =>
  sharp(readFileSync(svg), { density: 72 * (size / 64) * 2 })
    .resize(size, size)
    .png({ compressionLevel: 9 })
    .toBuffer();
const out = async (svg, size, path) => writeFileSync(path, await png(svg, size));
await out("docs/brand/app-icon.svg", 180, "src/app/apple-icon.png");
await out("docs/brand/app-icon-rounded.svg", 192, "public/icons/icon-192.png");
await out("docs/brand/app-icon-rounded.svg", 512, "public/icons/icon-512.png");
await out("docs/brand/app-icon-maskable.svg", 512, "public/icons/icon-maskable-512.png");
// favicon.ico: PNG-compressed entries at 16, 32, 48
const sizes = [16, 32, 48];
const imgs = await Promise.all(sizes.map((s) => png("docs/brand/favicon-small.svg", s)));
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
let offset = 6 + 16 * sizes.length;
const dir = sizes.map((s, i) => {
  const e = Buffer.alloc(16);
  e.writeUInt8(s, 0);
  e.writeUInt8(s, 1);
  e.writeUInt8(0, 2);
  e.writeUInt8(0, 3);
  e.writeUInt16LE(1, 4);
  e.writeUInt16LE(32, 6);
  e.writeUInt32LE(imgs[i].length, 8);
  e.writeUInt32LE(offset, 12);
  offset += imgs[i].length;
  return e;
});
writeFileSync("src/app/favicon.ico", Buffer.concat([header, ...dir, ...imgs]));
console.log("ok");
