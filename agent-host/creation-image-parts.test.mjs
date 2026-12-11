import { test, expect } from 'bun:test';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCreationImagePartStore } from './creation-image-parts.mjs';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jfWQAAAAASUVORK5CYII=';

test('creation image snapshots store a scoped hash reference and hydrate only verified bytes', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'creation-image-parts-'));
  try {
    const runtimeKey = 'creation:conversation-one';
    const store = createCreationImagePartStore({ directory, runtimeKey });
    expect(store.hydrate('一只猫')).toEqual([{ type: 'text', text: '一只猫' }]);
    const [reference] = store.store([{ type: 'image', mimeType: 'image/png', data: png }], 'turn-1');
    expect(reference).toMatchObject({ type: 'image', mimeType: 'image/png', sha256: crypto.createHash('sha256').update(Buffer.from(png, 'base64')).digest('hex'), source: { runtimeKey, turnId: 'turn-1', index: 0 } });
    expect(JSON.stringify(reference)).not.toContain(png);
    expect(store.hydrate([reference])).toEqual([{ type: 'image', mimeType: 'image/png', data: png }]);
    expect(() => createCreationImagePartStore({ directory, runtimeKey: 'creation:conversation-two' }).hydrate([reference])).toThrow('invalid_image_part_reference');
    fs.writeFileSync(path.join(directory, 'parts', `${reference.sha256}.bin`), 'tampered');
    expect(() => store.hydrate([reference])).toThrow('image_part_hash_mismatch');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
