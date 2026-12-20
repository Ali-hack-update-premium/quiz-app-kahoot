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
      if (err.code === 'LIMIT_FILE_SIZE') return next(fail(413, 'The video is too large. The maximum size is 40 MB.'));
      return next(fail(400, 'Upload failed. Send exactly one video in the "file" field.'));
    });
  },
  (req, res) => {
    if (!req.file) throw fail(400, 'Choose a video file to upload.');
    const fileName = backgrounds.saveVideo(req.file.buffer);
    if (!fileName) throw fail(400, 'Only MP4 or WebM videos are allowed.');
    backgrounds.pruneOrphans();
    res.status(201).json({ file: fileName, url: `/backgrounds/${fileName}` });
  }
);

module.exports = router;
