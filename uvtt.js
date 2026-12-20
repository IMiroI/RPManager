// ============================================
// uvtt.js — Lecture des fichiers Universal VTT (.dd2vtt, .uvtt, .df2vtt)
// ============================================
// Format exporté par Dungeondraft, Dungeon Alchemist, DungeonFog… : un JSON qui contient l'image de la
// carte (en base64) et, en unités de grille, les murs (line_of_sight), les obstacles
// (objects_line_of_sight), les portes (portals) et les lumières. On en tire :
//   - l'image, enregistrée comme une carte ordinaire ;
//   - mapData, gardé avec la carte : murs et portes convertis en % de l'image (le format de
//     models/Scene.js), nombre de colonnes de la grille, ratio, lumières (sans effet pour l'instant).
const MAX_SEGMENTS = 1500; // = MAX_WALLS de adventuresManager.js
const MIN_LONGUEUR = 0.05; // en % : segments plus courts ignorés (bruit d'export)

function point(p) {
  const x = Number(p?.x), y = Number(p?.y);
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

function detecterImage(buf) {
  if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return { mime: 'image/png', ext: '.png' };
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: 'image/jpeg', ext: '.jpg' };
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return { mime: 'image/webp', ext: '.webp' };
  return null;
}

// Fusionne les segments consécutifs alignés d'une polyligne (les exports en contiennent beaucoup) et
// retire les segments minuscules. Points en %.
function simplifier(points) {
  const out = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && Math.hypot(p.x - last.x, p.y - last.y) < MIN_LONGUEUR) continue;
    if (out.length >= 2) {
      const a = out[out.length - 2], b = last;
      const v1x = b.x - a.x, v1y = b.y - a.y, v2x = p.x - b.x, v2y = p.y - b.y;
      const cross = v1x * v2y - v1y * v2x;
      const dot = v1x * v2x + v1y * v2y;
      if (dot > 0 && Math.abs(cross) / (Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y)) < 0.01) { out[out.length - 1] = p; continue; }
    }
    out.push(p);
  }
  return out;
}

function couleur(c) {
  const s = String(c || '').replace(/^#/, '');
  if (/^[0-9a-f]{8}$/i.test(s)) return `#${s.slice(2)}`; // AARRGGBB
  if (/^[0-9a-f]{6}$/i.test(s)) return `#${s}`;
  return '#ffffff';
}

// Renvoie { image: Buffer, mime, ext, mapData }, ou lève une Error au message lisible par le MJ.
function parseUvtt(buffer) {
  let j;
  try { j = JSON.parse(buffer.toString('utf8')); } catch { throw new Error('Fichier Universal VTT illisible (JSON invalide).'); }
  const res = j?.resolution || {};
  const size = point(res.map_size);
  if (!size || size.x <= 0 || size.y <= 0) throw new Error('Fichier Universal VTT incomplet : taille de la carte absente.');
  const origin = point(res.map_origin) || { x: 0, y: 0 };
  const base64 = String(j.image || '').replace(/^data:[^,]*,/, '');
  if (!base64) throw new Error('Fichier Universal VTT sans image.');
  const image = Buffer.from(base64, 'base64');
  const type = detecterImage(image);
  if (!type) throw new Error('Image du fichier Universal VTT dans un format non pris en charge (PNG, JPEG ou WebP attendu).');

  const pct = (p) => {
    const q = point(p);
    if (!q) return null;
    const x = ((q.x - origin.x) / size.x) * 100, y = ((q.y - origin.y) / size.y) * 100;
    return { x: Math.round(Math.min(100, Math.max(0, x)) * 1000) / 1000, y: Math.round(Math.min(100, Math.max(0, y)) * 1000) / 1000 };
  };

  // Portes d'abord : elles ne sont jamais écartées par le plafond.
  const portes = [];
  for (const p of Array.isArray(j.portals) ? j.portals : []) {
    const b = Array.isArray(p?.bounds) ? p.bounds.map(pct).filter(Boolean) : [];
    if (b.length < 2) continue;
    if (Math.hypot(b[1].x - b[0].x, b[1].y - b[0].y) < MIN_LONGUEUR) continue;
    portes.push({ type: 'door', x1: b[0].x, y1: b[0].y, x2: b[1].x, y2: b[1].y, open: p.closed === false });
  }
  const murs = [];
  for (const liste of [j.line_of_sight, j.objects_line_of_sight]) {
    for (const ligne of Array.isArray(liste) ? liste : []) {
      const pts = simplifier((Array.isArray(ligne) ? ligne : []).map(pct).filter(Boolean));
      for (let i = 1; i < pts.length; i++) murs.push({ type: 'wall', x1: pts[i - 1].x, y1: pts[i - 1].y, x2: pts[i].x, y2: pts[i].y });
    }
  }
  const place = Math.max(0, MAX_SEGMENTS - portes.length);
  const walls = [...portes.slice(0, MAX_SEGMENTS), ...murs.slice(0, place)];
  const ignores = (portes.length + murs.length) - walls.length;

  const lights = (Array.isArray(j.lights) ? j.lights : []).slice(0, 200).map(l => {
    const pos = pct(l.position);
    if (!pos) return null;
    return {
      x: pos.x, y: pos.y,
      range: Math.round((Number(l.range) || 0) / size.x * 100 * 1000) / 1000, // en % de la largeur
      intensity: Number(l.intensity) || 1,
      color: couleur(l.color),
      shadows: l.shadows !== false
    };
  }).filter(Boolean);

  return {
    image, mime: type.mime, ext: type.ext,
    mapData: {
      format: 'uvtt',
      walls,
      ignoredSegments: ignores,
      gridColumns: Math.round(size.x),
      aspect: size.x / size.y,
      lights
    }
  };
}

module.exports = { parseUvtt, detecterImage };
