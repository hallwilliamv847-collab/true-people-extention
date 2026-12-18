import { copyFile, mkdir } from 'node:fs/promises';

const vendor = new URL('./extension/vendor/', import.meta.url);
await mkdir(vendor, { recursive: true });
await copyFile(
  new URL('./node_modules/fflate/esm/browser.js', import.meta.url),
  new URL('fflate.js', vendor)
);
