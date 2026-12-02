// Shared paths and browser launch for the end-to-end tests.
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer';

const here = path.dirname(fileURLToPath(import.meta.url));
export const EXT = path.resolve(here, '../..');          // repository root = the unpacked extension
export const FIXTURES = path.resolve(here, '../fixtures');
export const OUT = path.resolve(here, '../output');      // screenshots and generated PDFs (git-ignored)
fs.mkdirSync(OUT, { recursive: true });
export const out = (name) => path.join(OUT, name);

/** CHROME_PATH lets you use an installed Chrome; otherwise Puppeteer's bundled Chrome for Testing. */
export function launch(extraArgs = []) {
  return puppeteer.launch({
    executablePath: process.env.CHROME_PATH || undefined,
    headless: true,
    pipe: true,
    enableExtensions: [EXT],
    args: ['--no-sandbox', '--window-size=1280,900', ...extraArgs],
    defaultViewport: { width: 1280, height: 900 }
  });
}
