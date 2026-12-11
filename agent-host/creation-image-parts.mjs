import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const IMAGE_MIME = new Set(['image/gif', 'image/jpeg', 'image/png', 'image/webp']);
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const HASH = /^[a-f0-9]{64}$/;
const fail = reason => Object.assign(new Error(reason), { reason });
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

export function createCreationImagePartStore({ directory, runtimeKey }) {
  if (!directory || !runtimeKey?.startsWith('creation:')) throw fail('invalid_image_part_scope');
  const partDirectory = path.join(directory, 'parts');

  function imageBytes(data, expectedHash) {
    if (typeof data !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(data) || data.length > MAX_IMAGE_BYTES * 4 / 3 + 4) throw fail('invalid_image_part');
    const bytes = Buffer.from(data, 'base64');
    if (!bytes.length || bytes.length > MAX_IMAGE_BYTES || bytes.toString('base64') !== data || hash(bytes) !== expectedHash) throw fail('image_part_hash_mismatch');
    return bytes;
  }

  function read(reference) {
    const { mimeType, sha256, source } = reference || {};
    if (!IMAGE_MIME.has(mimeType) || !HASH.test(sha256 || '') || source?.runtimeKey !== runtimeKey || !source.turnId || !Number.isInteger(source.index)) throw fail('invalid_image_part_reference');
    const file = path.join(partDirectory, `${sha256}.bin`);
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_IMAGE_BYTES) throw fail('invalid_image_part_reference');
    const bytes = fs.readFileSync(file);
    if (hash(bytes) !== sha256) throw fail('image_part_hash_mismatch');
    return { type: 'image', mimeType, data: bytes.toString('base64') };
  }

  function store(content, turnId) {
    return (content || []).map((part, index) => {
      if (part?.type !== 'image') return part;
      if (!IMAGE_MIME.has(part.mimeType)) throw fail('invalid_image_part_mime');
      if (part.sha256) {
        const reference = { type: 'image', mimeType: part.mimeType, sha256: part.sha256, source: part.source };
        read(reference);
        return reference;
      }
      const bytes = imageBytes(part.data, hash(Buffer.from(part.data, 'base64')));
      const sha256 = hash(bytes);
      fs.mkdirSync(partDirectory, { recursive: true, mode: 0o700 });
      const file = path.join(partDirectory, `${sha256}.bin`);
      if (!fs.existsSync(file)) {
        const temporary = path.join(partDirectory, `.part-${crypto.randomUUID()}`);
        const fd = fs.openSync(temporary, 'wx', 0o600);
        try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
        try { fs.renameSync(temporary, file); } catch (error) { fs.rmSync(temporary, { force: true }); if (error.code !== 'EEXIST') throw error; }
      } else read({ mimeType: part.mimeType, sha256, source: { runtimeKey, turnId, index } });
      return { type: 'image', mimeType: part.mimeType, sha256, source: { runtimeKey, turnId, index } };
    });
  }

  function hydrate(content) {
    const parts = typeof content === 'string' ? [{ type: 'text', text: content }] : content || [];
    return parts.map(part => part?.type === 'image' && part.sha256 ? read(part) : part);
  }

  return { store, hydrate };
}
