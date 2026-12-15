const Busboy = require('busboy');
const { randomUUID } = require('node:crypto');
const { resolve, extname } = require('node:path');
const { open, unlink } = require('node:fs/promises');
const { Transform } = require('node:stream');
const { ServiceError } = require('../errors');

const FILE_LIMIT = 3 * 1024 * 1024;
const REQUEST_LIMIT = 2 * FILE_LIMIT + 16 * 1024;
const IMAGE_TYPES = { '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
const FIELDS = new Set(['restaurant_id', 'owner_display_name', 'phone', 'id_number']);
const FILES = new Set(['license', 'id']);
const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');

function detectImage(bytes) {
  if (bytes.length >= 16 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return '.webp';
  if (bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) return '.png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return '.jpg';
  throw new ServiceError(415, 'INVALID_IMAGE', 'Ảnh giấy tờ phải ở định dạng JPEG, PNG hoặc WebP.');
}

const invalidForm = () => new ServiceError(400, 'INVALID_APPLICATION', 'Biểu mẫu đăng ký chủ quán không hợp lệ.');
const tooLarge = () => new ServiceError(413, 'UPLOAD_TOO_LARGE', 'Mỗi ảnh giấy tờ tối đa 3 MB.');

function readDocuments(req) {
  if (!/^multipart\/form-data(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) {
    throw new ServiceError(415, 'MULTIPART_REQUIRED', 'Vui lòng gửi biểu mẫu kèm hai ảnh giấy tờ.');
  }
  if (Number(req.headers['content-length']) > REQUEST_LIMIT) throw tooLarge();
  let parser;
  try {
    parser = Busboy({
      headers: req.headers,
      limits: { fileSize: FILE_LIMIT + 1, files: 2, fields: 4, parts: 7, fieldSize: 1024, headerPairs: 30 }
    });
  } catch {
    throw invalidForm();
  }
  return new Promise((resolveForm, rejectForm) => {
    const fields = Object.create(null);
    const images = new Map();
    let total = 0;
    let failure;
    const limiter = new Transform({
      transform(chunk, encoding, callback) {
        total += chunk.length;
        if (total > REQUEST_LIMIT) return callback(tooLarge());
        callback(null, chunk);
      }
    });
    const fail = (error) => { failure ??= error; };
    function abort(error) {
      req.unpipe(limiter);
      req.resume();
      limiter.destroy();
      parser.destroy();
      rejectForm(error instanceof ServiceError ? error : invalidForm());
    }
    req.once('aborted', abort);
    limiter.once('error', abort);
    parser.on('error', abort);
    parser.on('field', (name, value, { valueTruncated }) => {
      if (!FIELDS.has(name) || valueTruncated || Object.hasOwn(fields, name)) fail(invalidForm());
      else fields[name] = value;
    });
    parser.on('file', (kind, stream) => {
      stream.on('error', () => fail(invalidForm()));
      if (!FILES.has(kind) || images.has(kind)) {
        fail(invalidForm());
        stream.resume();
        return;
      }
      const chunks = [];
      images.set(kind, chunks);
      stream.on('limit', () => fail(tooLarge()));
      stream.on('data', (chunk) => { if (!failure) chunks.push(chunk); });
    });
    parser.on('partsLimit', () => fail(invalidForm()));
    parser.on('fieldsLimit', () => fail(invalidForm()));
    parser.on('filesLimit', () => fail(invalidForm()));
    parser.once('close', () => {
      req.off('aborted', abort);
      if (failure) return rejectForm(failure);
      if (images.size !== FILES.size) return rejectForm(invalidForm());
      try {
        const files = Object.fromEntries([...images].map(([kind, chunks]) => {
          const bytes = Buffer.concat(chunks);
          return [kind, { bytes, name: randomUUID() + detectImage(bytes) }];
        }));
        resolveForm({ fields, files });
      } catch (error) {
        rejectForm(error);
      }
    });
    req.pipe(limiter).pipe(parser);
  });
}

function documentPath(uploadDir, name) {
  if (typeof name !== 'string' || !/^[a-f0-9-]{36}\.(jpg|png|webp)$/.test(name)) {
    throw new ServiceError(404, 'DOCUMENT_NOT_FOUND', 'Không tìm thấy ảnh giấy tờ.');
  }
  return resolve(uploadDir, name);
}

async function saveDocuments(uploadDir, files) {
  const written = [];
  const remove = () => Promise.allSettled(written.map((path) => unlink(path)));
  try {
    for (const { name, bytes } of Object.values(files)) {
      const path = documentPath(uploadDir, name);
      // Mở độc quyền để không ghi đè tệp có trước, kể cả khi trùng tên ngẫu nhiên.
      const file = await open(path, 'wx', 0o600);
      written.push(path);
      try {
        await file.writeFile(bytes);
      } finally {
        await file.close();
      }
    }
    return remove;
  } catch (error) {
    await remove();
    throw error;
  }
}

function sendDocument(res, uploadDir, name) {
  const path = documentPath(uploadDir, name);
  res.set({
    'Content-Type': IMAGE_TYPES[extname(path)],
    'Cache-Control': 'private, no-store',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'X-Content-Type-Options': 'nosniff'
  });
  return new Promise((resolveFile, rejectFile) => {
    res.sendFile(path, { cacheControl: false, lastModified: false, acceptRanges: false }, (error) => {
      if (!error) return resolveFile();
      if (!res.headersSent) res.removeHeader('Content-Type');
      if (error.code === 'ENOENT') return rejectFile(new ServiceError(404, 'DOCUMENT_NOT_FOUND', 'Không tìm thấy ảnh giấy tờ.'));
      rejectFile(error);
    });
  });
}

module.exports = { readDocuments, saveDocuments, sendDocument };
