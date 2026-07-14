import { chromium } from 'playwright';

const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto('http://localhost:3000');

// Wait for game to load
await page.waitForTimeout(2000);

// Press C three times to get to top-down view (camera 3)
await page.keyboard.press('c');
await page.waitForTimeout(300);
await page.keyboard.press('c');
await page.waitForTimeout(300);
await page.keyboard.press('c');
await page.waitForTimeout(500);

// Take screenshot
await page.screenshot({ path: '/tmp/f1-track-layout.png' });
console.log('Screenshot saved to /tmp/f1-track-layout.png');

await browser.close();
