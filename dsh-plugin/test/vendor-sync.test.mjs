import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('vendored HUD client matches sdk/index.mjs', async () => {
  const normalize = (text) => text.replace(/\r\n/g, '\n');
  const vendored = await readFile(new URL('../vendor/hud-client.mjs', import.meta.url), 'utf8');
  const source = await readFile(new URL('../../sdk/index.mjs', import.meta.url), 'utf8');
  assert.equal(
    normalize(vendored),
    normalize(source),
    'copy sdk/index.mjs to dsh-plugin/vendor/hud-client.mjs after changing the SDK',
  );
});
