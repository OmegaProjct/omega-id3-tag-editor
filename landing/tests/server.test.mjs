import assert from 'node:assert/strict';
import test from 'node:test';
import { createAppServer, isAllowedGitHubDownloadUrl, pickWindowsAsset } from '../server.mjs';

test('validates GitHub release download URLs strictly', () => {
  assert.equal(
    isAllowedGitHubDownloadUrl('https://github.com/OmegaProjct/omega-id3-tag-editor/releases/download/v0.1.0/setup.exe'),
    true,
  );
  assert.equal(isAllowedGitHubDownloadUrl('https://objects.githubusercontent.com/github-production-release-asset/123'), true);
  assert.equal(isAllowedGitHubDownloadUrl('http://github.com/test.exe'), false);
  assert.equal(isAllowedGitHubDownloadUrl('https://evil.example.com/test.exe'), false);
  assert.equal(isAllowedGitHubDownloadUrl('https://127.0.0.1/test.exe'), false);
});

test('picks .exe installer before .msi fallback', () => {
  const assets = [
    { name: 'app.msi', browser_download_url: 'https://github.com/a/b/releases/download/v1/app.msi' },
    { name: 'app-setup.exe', browser_download_url: 'https://github.com/a/b/releases/download/v1/app-setup.exe' },
  ];
  assert.equal(pickWindowsAsset(assets)?.name, 'app-setup.exe');
});

test('fingerprint lookup validates payload and fails closed without server key', async () => {
  const srv = createAppServer();
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  try {
    const bad = await fetch(`http://127.0.0.1:${port}/api/fingerprint/lookup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ duration: -5, fingerprint: 'bad!chars' }),
    });
    assert.equal(bad.status, 400);

    const noKey = await fetch(`http://127.0.0.1:${port}/api/fingerprint/lookup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ duration: 180, fingerprint: 'AQADtM2SEUmSSJIk' }),
    });
    assert.equal(noKey.status, 503);
  } finally {
    srv.close();
  }
});
