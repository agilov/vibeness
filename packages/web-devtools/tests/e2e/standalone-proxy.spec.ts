import http from 'node:http';
import { gzipSync } from 'node:zlib';
import { expect, test } from '@playwright/test';
import { startStandaloneProxy } from '../../src/cli';
import { PACKAGE_ROOT } from './helpers/paths';

test.describe('Standalone CLI Proxy & Pre-built Panel', () => {
  test('proxies any non-Vite HTML server, injects shell, opens pre-built panel and loads .vibeness/web-devtools tools', async ({
    page,
  }) => {
    const upstream = http.createServer((req, res) => {
      if (req.url === '/old') {
        const upAddr = upstream.address();
        const upPort = upAddr && typeof upAddr === 'object' ? upAddr.port : 0;
        res.writeHead(302, {
          Location: `http://127.0.0.1:${upPort}/`,
          'Set-Cookie': 'sid=abc123; Domain=example.com; Secure; SameSite=None; Path=/',
        });
        res.end();
        return;
      }
      const html =
        '<!doctype html><html><body><main><h1 id="upstream-h1">Non-Vite App</h1></main></body></html>';
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Encoding': 'gzip',
        'Content-Security-Policy': "default-src 'none'; script-src 'none'; frame-ancestors 'none'",
        'X-Frame-Options': 'DENY',
      });
      res.end(gzipSync(Buffer.from(html)));
    });
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    const upAddr = upstream.address();
    const upPort = upAddr && typeof upAddr === 'object' ? upAddr.port : 0;

    const proxy = await startStandaloneProxy({
      targetUrl: `http://127.0.0.1:${upPort}`,
      port: 0,
      cwd: PACKAGE_ROOT,
    });
    const proxyAddr = proxy.address();
    const proxyPort = proxyAddr && typeof proxyAddr === 'object' ? proxyAddr.port : 0;

    try {
      // Follow a 302 redirect + strict CSP + gzipped HTML response and stay inside the proxy!
      await page.goto(`http://127.0.0.1:${proxyPort}/old`);
      expect(page.url()).toBe(`http://127.0.0.1:${proxyPort}/`);
      await expect(page.locator('#upstream-h1')).toHaveText('Non-Vite App');

      const launcher = page.locator('[data-vite-claude-picker="standalone-launcher"]');
      await expect(launcher).toBeVisible();
      await launcher.click();

      const shell = page.locator('[data-vite-claude-picker="shell"]');
      await expect(shell).toBeVisible();

      const frame = page.frameLocator('iframe[data-vite-claude-picker="iframe"]');
      await expect(frame.locator('.dt-shell')).toBeVisible({ timeout: 15_000 });

      // Open Tools popover and verify dynamically transpiled .vibeness/web-devtools tools render inside the pre-built panel
      await frame.getByTestId('tools-btn').click();
      await expect(frame.locator('.vc-panel')).toBeVisible({ timeout: 10_000 });
      await expect(frame.locator('.vc-compact-tile, .vc-card').first()).toBeVisible({ timeout: 10_000 });
    } finally {
      proxy.close();
      upstream.close();
    }
  });
});
