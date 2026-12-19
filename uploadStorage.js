// ============================================
// uploadStorage.js — Configuration multer pour l'upload de médias d'Aventure
// ============================================
const fs = require('fs');
const path = require('path');
const { randomBytes } = require('crypto');
const multer = require('multer');

const UPLOAD_ROOT = path.join(__dirname, 'uploads');

const MAP_MIME_EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };
const MUSIC_MIME_EXT = { 'audio/mpeg': '.mp3', 'audio/mp3': '.mp3', 'audio/ogg': '.ogg', 'audio/wav': '.wav' };
// PNG uniquement — les sprites profitent de la transparence pour s'incruster dans le décor.
const SPRITE_MIME_EXT = { 'image/png': '.png' };
// Documents texte déposés par le MJ dans le journal/inventaire d'un personnage (lus tels quels
// côté client, pas de rendu HTML/markdown — texte brut uniquement).
const DOCUMENT_MIME_EXT = { 'text/plain': '.txt' };

function makeStorage(mimeExt) {
  return multer.diskStorage({
    destination: (req, file, cb) => {
      const dir = path.join(UPLOAD_ROOT, req.params.id);
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (req, file, cb) => {
      const ext = mimeExt[file.mimetype] || '';
      cb(null, `${Date.now()}-${randomBytes(8).toString('hex')}${ext}`);
    }
  });
}

// multer (busboy) décode les noms de fichier en latin1 : « Masqué.png » arrive en « MasquÃ©.png ».
// On le remet en UTF-8, seulement si c'est bien le cas (un nom déjà correct reste tel quel, et appliquer
// la correction deux fois ne change rien). Le nom sert de nom par défaut aux cartes, scènes et images.
function fixFilename(name) {
  const original = String(name || '');
  if (/[^\u0000-\u00ff]/.test(original)) return original;
  const decoded = Buffer.from(original, 'latin1').toString('utf8');
  return decoded.includes('\ufffd') ? original : decoded;
}

function makeFileFilter(mimeExt) {
  return (req, file, cb) => {
    file.originalname = fixFilename(file.originalname);
    if (!mimeExt[file.mimetype]) return cb(new Error('Type de fichier non autorisé'));
    cb(null, true);
  };
}

const uploadMap = multer({
  storage: makeStorage(MAP_MIME_EXT),
  fileFilter: makeFileFilter(MAP_MIME_EXT),
  limits: { fileSize: 8 * 1024 * 1024 }
});

const uploadMusic = multer({
  storage: makeStorage(MUSIC_MIME_EXT),
  fileFilter: makeFileFilter(MUSIC_MIME_EXT),
  limits: { fileSize: 30 * 1024 * 1024 }
});

const uploadToken = multer({
  storage: makeStorage(MAP_MIME_EXT),
  fileFilter: makeFileFilter(MAP_MIME_EXT),
  limits: { fileSize: 3 * 1024 * 1024 }
});

const uploadSprite = multer({
  storage: makeStorage(SPRITE_MIME_EXT),
  fileFilter: makeFileFilter(SPRITE_MIME_EXT),
  limits: { fileSize: 3 * 1024 * 1024 }
});

const uploadDocument = multer({
  storage: makeStorage(DOCUMENT_MIME_EXT),
  fileFilter: makeFileFilter(DOCUMENT_MIME_EXT),
  limits: { fileSize: 1 * 1024 * 1024 }
});

// ─── Bibliothèque musicale (par utilisateur, pas par aventure) ───
// Stockée dans uploads/_library/<userId>/ — le préfixe "_" ne peut jamais entrer en collision avec
// un id d'aventure (ObjectId hexadécimal). Le dossier est dérivé de la session, jamais d'un paramètre client.
const LIBRARY_ROOT = path.join(UPLOAD_ROOT, '_library');

function libraryDir(userId) {
  return path.join(LIBRARY_ROOT, String(userId));
}

const uploadLibraryTrack = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      const dir = libraryDir(req.session.userId);
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (req, file, cb) => {
      cb(null, `${Date.now()}-${randomBytes(8).toString('hex')}${MUSIC_MIME_EXT[file.mimetype] || ''}`);
    }
  }),
  fileFilter: makeFileFilter(MUSIC_MIME_EXT),
  limits: { fileSize: 30 * 1024 * 1024 }
});

module.exports = { uploadMap, uploadMusic, uploadToken, uploadSprite, uploadDocument, uploadLibraryTrack, libraryDir, UPLOAD_ROOT };
