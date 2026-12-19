const express = require('express');
const multer = require('multer');
const backgrounds = require('../quiz/backgrounds');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: backgrounds.MAX_BYTES, files: 1, fields: 0, parts: 2 } });

function fail(status, message) {
  return Object.assign(new Error(message), { status });
}

router.post(
  '/',
  (req, res, next) => {
    upload.single('file')(req, res, (err) => {
      if (!err) return next();
      if (err.code === 'LIMIT_FILE_SIZE') return next(fail(413, 'The image is too large. The maximum size is 5 MB.'));
      return next(fail(400, 'Upload failed. Send exactly one image in the "file" field.'));
    });
  },
  (req, res) => {
    if (!req.file) throw fail(400, 'Choose an image file to upload.');
    const fileName = backgrounds.save(req.file.buffer);
    if (!fileName) throw fail(400, 'Only JPG, PNG or WebP images are allowed.');
    backgrounds.pruneOrphans(); // tidy up images that were uploaded earlier but never used
    res.status(201).json({ file: fileName, url: `/backgrounds/${fileName}` });
  }
);

module.exports = router;
