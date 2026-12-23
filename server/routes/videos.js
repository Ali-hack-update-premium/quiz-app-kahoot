const express = require('express');
const multer = require('multer');
const backgrounds = require('../quiz/backgrounds');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: backgrounds.MAX_VIDEO_BYTES, files: 1, fields: 0, parts: 2 } });

function fail(status, message) {
  return Object.assign(new Error(message), { status });
}

router.post(
  '/',
  (req, res, next) => {
    upload.single('file')(req, res, (err) => {
      if (!err) return next();
      if (err.code === 'LIMIT_FILE_SIZE') return next(fail(413, 'الفيديو كبير جدًا. الحد الأقصى 40 ميغابايت.'));
      return next(fail(400, 'فشل الرفع. أرسل فيديو واحدًا فقط في الحقل "file".'));
    });
  },
  (req, res) => {
    if (!req.file) throw fail(400, 'اختر ملف فيديو لرفعه.');
    const fileName = backgrounds.saveVideo(req.file.buffer);
    if (!fileName) throw fail(400, 'يُسمح فقط بفيديوهات MP4 أو WebM.');
    backgrounds.pruneOrphans();
    res.status(201).json({ file: fileName, url: `/backgrounds/${fileName}` });
  }
);

module.exports = router;
