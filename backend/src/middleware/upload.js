import multer from 'multer';
import path from 'path';
import { uploadImageBuffer, uploadMediaBuffer } from '../services/r2Service.js';

// Files are held in memory, validated, then handed to r2Service (R2 or local disk).
const storage = multer.memoryStorage();

const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5MB per image

// Videos: one per announcement, MP4 (H.264/AAC plays everywhere) or WebM. Size is configurable.
const MAX_VIDEO_MB = Math.max(1, Math.min(500, Number(process.env.MAX_VIDEO_MB) || 50));
export const MAX_VIDEO_SIZE = MAX_VIDEO_MB * 1024 * 1024;
const VIDEO_FIELD = 'video';
const VIDEO_TYPES = {
  mp4: { mime: 'video/mp4', exts: ['.mp4', '.m4v'], ext: 'mp4' },
  webm: { mime: 'video/webm', exts: ['.webm'], ext: 'webm' },
};

// Safe extensions per detected image type (SVG/HTML/GIF etc. are never accepted)
const TYPES = {
  png: { mime: 'image/png', exts: ['.png'], ext: 'png' },
  jpeg: { mime: 'image/jpeg', exts: ['.jpg', '.jpeg'], ext: 'jpg' },
  webp: { mime: 'image/webp', exts: ['.webp'], ext: 'webp' },
};

function badRequest(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

// Detect the real image type from magic bytes; returns a key of TYPES or null
function detectImageType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

// Detect the real video container from magic bytes; returns a key of VIDEO_TYPES or null.
// MP4/M4V: ISO-BMFF 'ftyp' box at offset 4. WebM: EBML header 1A 45 DF A3 with a 'webm' DocType.
function detectVideoType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 16) return null;
  if (buf.toString('ascii', 4, 8) === 'ftyp') {
    const brand = buf.toString('ascii', 8, 12);
    // QuickTime (.mov, brand 'qt  ') is excluded: browsers other than Safari often cannot play it
    return brand === 'qt  ' ? null : 'mp4';
  }
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3
      && buf.subarray(0, 64).includes(Buffer.from('webm'))) return 'webm';
  return null;
}

function validateVideoFile(file) {
  const ext = path.extname(file.originalname || '').toLowerCase();
  const type = detectVideoType(file.buffer);
  if (!type) {
    throw badRequest('Only MP4 and WebM videos are allowed');
  }
  if (!VIDEO_TYPES[type].exts.includes(ext)) {
    throw badRequest('File extension does not match the video content');
  }
  return VIDEO_TYPES[type];
}

// Throws a 400 error unless the file is a genuine PNG/JPEG/WebP with a matching extension
function validateImageFile(file) {
  const ext = path.extname(file.originalname || '').toLowerCase();
  const type = detectImageType(file.buffer);
  if (!type) {
    throw badRequest('Only JPEG, PNG, and WEBP images are allowed');
  }
  if (!TYPES[type].exts.includes(ext)) {
    throw badRequest('File extension does not match the image content');
  }
  if (file.mimetype !== TYPES[type].mime) {
    throw badRequest('File type does not match the image content');
  }
  return TYPES[type];
}

// Cheap early rejection by extension/mime; magic bytes are verified after buffering
const fileFilter = (req, file, cb) => {
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (file.fieldname === VIDEO_FIELD) {
    const videoExts = Object.values(VIDEO_TYPES).flatMap((t) => t.exts);
    const videoMimes = Object.values(VIDEO_TYPES).map((t) => t.mime);
    // Some browsers report .m4v as video/x-m4v; magic bytes are checked after buffering anyway
    if (videoExts.includes(ext) && (videoMimes.includes(file.mimetype) || file.mimetype === 'video/x-m4v')) {
      return cb(null, true);
    }
    return cb(badRequest('Only MP4 and WebM videos are allowed'), false);
  }
  const allowedExts = Object.values(TYPES).flatMap((t) => t.exts);
  const allowedMimes = Object.values(TYPES).map((t) => t.mime);
  if (allowedExts.includes(ext) && allowedMimes.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(badRequest('Only JPEG, PNG, and WEBP images are allowed'), false);
  }
};

const multerInstance = multer({
  storage,
  fileFilter,
  limits: {
    // Multer has one global per-file cap; images are held to MAX_FILE_SIZE after buffering
    fileSize: Math.max(MAX_FILE_SIZE, MAX_VIDEO_SIZE),
  },
});

/**
 * Validates every buffered file, then uploads them via r2Service.
 * Sets `url` on each file and `req.files.uploadedUrls` (array, in images-then-image order).
 * Nothing is uploaded unless all files pass validation.
 */
export async function processUploadedFiles(req, res, next) {
  try {
    const groups = req.files && !Array.isArray(req.files) ? Object.values(req.files) : [req.files || []];
    const files = groups.flat().filter((f) => f && f.buffer);

    const validated = files.map((file) => {
      if (file.fieldname === VIDEO_FIELD) {
        return { file, type: validateVideoFile(file), isVideo: true };
      }
      if (file.size > MAX_FILE_SIZE || file.buffer.length > MAX_FILE_SIZE) {
        throw badRequest(`Each image must be ${MAX_FILE_SIZE / (1024 * 1024)}MB or smaller`);
      }
      return { file, type: validateImageFile(file), isVideo: false };
    });

    const urls = await Promise.all(
      validated.map(({ file, type, isVideo }) =>
        isVideo
          ? uploadMediaBuffer({ buffer: file.buffer, contentType: type.mime, ext: type.ext, folder: 'videos' })
          : uploadImageBuffer({ buffer: file.buffer, contentType: type.mime, ext: type.ext })
      )
    );
    validated.forEach(({ file }, i) => {
      file.url = urls[i];
      file.filename = urls[i].split('/').pop();
      delete file.buffer; // free memory once stored
    });

    if (req.files && !Array.isArray(req.files)) {
      const ordered = [...(req.files.images || []), ...(req.files.image || [])];
      req.files.uploadedUrls = ordered.map((f) => f.url);
      req.files.uploadedVideoUrl = req.files[VIDEO_FIELD]?.[0]?.url || null;
    } else if (Array.isArray(req.files)) {
      req.files.uploadedUrls = req.files.map((f) => f.url);
    }
    next();
  } catch (err) {
    next(err);
  }
}

function withProcessing(parser) {
  return (req, res, next) => {
    parser(req, res, (err) => {
      if (err) {
        if (err instanceof multer.MulterError && !err.status) err.status = 400;
        return next(err);
      }
      processUploadedFiles(req, res, next);
    });
  };
}

// Same API surface as multer (fields/array), but each returned middleware
// also validates magic bytes and stores the files via r2Service.
export const upload = {
  fields: (spec) => withProcessing(multerInstance.fields(spec)),
  array: (name, max) => withProcessing(multerInstance.array(name, max)),
};
