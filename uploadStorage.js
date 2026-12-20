// ============================================
// uploadStorage.js — Configuration multer pour l'upload de médias d'Aventure
// ============================================
const fs = require('fs');
const path = require('path');
const { randomBytes } = require('crypto');
const multer = require('multer');

const UPLOAD_ROOT = path.join(__dirname, 'uploads');

const IMAGE_MIME_EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };
// Cartes : images fixes, mais aussi animées (GIF, vidéos WebM/MP4 jouées en boucle et sans son) et
// fichiers Universal VTT (image + murs + portes, voir uvtt.js), reconnus à leur extension car leur
// type MIME varie d'un navigateur à l'autre.
const VIDEO_MIME_EXT = { 'video/webm': '.webm', 'video/mp4': '.mp4' };
const MAP_MIME_EXT = { ...IMAGE_MIME_EXT, 'image/gif': '.gif', ...VIDEO_MIME_EXT };
const UVTT_EXT = ['.dd2vtt', '.uvtt', '.df2vtt'];
// Taille maximale par sorte de carte (le plafond de multer est le plus grand des trois).
const MAP_LIMITS = { image: 8 * 1024 * 1024, animee: 50 * 1024 * 1024, uvtt: 50 * 1024 * 1024 };
function uvttExt(name) { const ext = path.extname(String(name || '')).toLowerCase(); return UVTT_EXT.includes(ext) ? ext : null; }
// Sorte d'une carte envoyée : 'image', 'animee' (GIF, vidéo) ou 'uvtt' ; null si refusée.
function mapUploadKind(file) {
  if (uvttExt(file.originalname)) return 'uvtt';
  if (IMAGE_MIME_EXT[file.mimetype]) return 'image';
  if (MAP_MIME_EXT[file.mimetype]) return 'animee';
  return null;
}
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
      const ext = mimeExt[file.mimetype] || (mimeExt === MAP_MIME_EXT && uvttExt(file.originalname)) || '';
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
  fileFilter: (req, file, cb) => {
    file.originalname = fixFilename(file.originalname);
    if (!mapUploadKind(file)) return cb(new Error('Type de fichier non autorisé'));
    cb(null, true);
  },
  limits: { fileSize: Math.max(...Object.values(MAP_LIMITS)) }
});

const uploadMusic = multer({
  storage: makeStorage(MUSIC_MIME_EXT),
  fileFilter: makeFileFilter(MUSIC_MIME_EXT),
  limits: { fileSize: 30 * 1024 * 1024 }
});

const uploadToken = multer({
  storage: makeStorage(IMAGE_MIME_EXT),
  fileFilter: makeFileFilter(IMAGE_MIME_EXT),
  limits: { fileSize: 3 * 1024 * 1024 }
});

// Image d'un effet sur la carte (flèche, dague, sort…) : GIF animé accepté, ou animation WebM
// (fond transparent, comme les effets JB2A). 8 Mo pour une animation, 3 Mo pour une image (vérifié
// après l'envoi, dans adventuresManager.addEffectImage).
const EFFECT_MIME_EXT = { ...IMAGE_MIME_EXT, 'image/gif': '.gif', 'video/webm': '.webm' };
const EFFECT_LIMITS = { image: 3 * 1024 * 1024, video: 8 * 1024 * 1024 };
const uploadEffectImage = multer({
  storage: makeStorage(EFFECT_MIME_EXT),
  fileFilter: makeFileFilter(EFFECT_MIME_EXT),
  limits: { fileSize: EFFECT_LIMITS.video }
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

module.exports = { mapUploadKind, MAP_LIMITS, uploadMap, uploadMusic, uploadToken, uploadEffectImage, EFFECT_LIMITS, uploadSprite, uploadDocument, uploadLibraryTrack, libraryDir, UPLOAD_ROOT };
