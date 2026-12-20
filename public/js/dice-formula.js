// ============================================
// diceFormula.js — Formules de dés des compétences, façon Roll20 : « 1d20+5 », « 2d6+1d4-1 », « d100 ».
// Une formule est une somme de termes : des dés (NdM) et des nombres, séparés par + ou -.
// Bornes : 10 termes, 100 dés en tout, dés de 2 à 1000 faces, nombres jusqu'à 1000.
// Le même fichier sert au navigateur (public/js/competences.js l'utilise pour valider la saisie
// avant l'envoi) — sans dépendance Node, exporté pour les deux.
// ============================================
(function (root) {
  const MAX_TERMS = 10;
  const MAX_DICE = 100;
  const MIN_SIDES = 2;
  const MAX_SIDES = 1000;
  const MAX_CONST = 1000;
  const MAX_LENGTH = 60;

  // Analyse une formule. Renvoie { formula, terms } (formule réécrite proprement) ou { error }.
  function parse(input) {
    const raw = String(input ?? '').toLowerCase().replace(/\s+/g, '');
    if (!raw) return { error: 'Formule vide : par exemple 1d20+3.' };
    if (raw.length > MAX_LENGTH) return { error: `Formule trop longue (${MAX_LENGTH} caractères au plus).` };
    if (!/^[+-]?[0-9d]+([+-][0-9d]+)*$/.test(raw)) return { error: 'Formule invalide : utilisez des dés (2d6), des nombres et des + ou -, par exemple 1d20+3.' };

    const terms = [];
    const re = /([+-]?)([0-9d]+)/g;
    let m;
    let dice = 0;
    while ((m = re.exec(raw))) {
      const sign = m[1] === '-' ? -1 : 1;
      const body = m[2];
      const dm = /^(\d*)d(\d+)$/.exec(body);
      if (dm) {
        const count = dm[1] === '' ? 1 : parseInt(dm[1], 10);
        const sides = parseInt(dm[2], 10);
        if (count < 1) return { error: `« ${body} » : au moins un dé.` };
        if (sides < MIN_SIDES || sides > MAX_SIDES) return { error: `« ${body} » : un dé a de ${MIN_SIDES} à ${MAX_SIDES} faces.` };
        dice += count;
        terms.push({ type: 'dice', sign, count, sides });
      } else if (/^\d+$/.test(body)) {
        const value = parseInt(body, 10);
        if (value > MAX_CONST) return { error: `« ${body} » : nombre trop grand (${MAX_CONST} au plus).` };
        terms.push({ type: 'const', sign, value });
      } else {
        return { error: `« ${body} » n'est ni un dé ni un nombre.` };
      }
    }
    if (!terms.some(t => t.type === 'dice')) return { error: 'La formule doit contenir au moins un dé, par exemple 1d20.' };
    if (terms.length > MAX_TERMS) return { error: `${MAX_TERMS} termes au plus.` };
    if (dice > MAX_DICE) return { error: `${MAX_DICE} dés au plus par jet.` };
    return { formula: format(terms), terms };
  }

  function format(terms) {
    return terms.map((t, i) => {
      const op = t.sign < 0 ? '-' : (i ? '+' : '');
      return op + (t.type === 'dice' ? `${t.count}d${t.sides}` : String(t.value));
    }).join('');
  }

  // Lance une formule déjà analysée. randomInt(sides) renvoie un entier de 1 à sides.
  function roll(terms, randomInt) {
    let total = 0;
    const parts = terms.map((t) => {
      if (t.type === 'const') {
        total += t.sign * t.value;
        return { type: 'const', sign: t.sign, value: t.value };
      }
      const rolls = Array.from({ length: t.count }, () => randomInt(t.sides));
      const sum = rolls.reduce((a, b) => a + b, 0);
      total += t.sign * sum;
      return { type: 'dice', sign: t.sign, count: t.count, sides: t.sides, rolls, sum };
    });
    return { total, parts };
  }

  // Les compétences d'avant les formules se lançaient en 1d100 + 1d(diceSides).
  function legacyFormula(diceSides) {
    const sides = Math.min(MAX_SIDES, Math.max(MIN_SIDES, parseInt(diceSides, 10) || 6));
    return `1d100+1d${sides}`;
  }

  // ─── Plusieurs jets par compétence ───
  // Une compétence peut demander des jets séparés, chacun nommé : « Toucher 5d100 », « Dégâts 5d8 »
  // (une attaque répétée : le MJ fait le compte). Stockés dans skill.rolls ; une compétence à un seul
  // jet sans nom garde simplement skill.formula (et skill.rolls vide).
  const MAX_ROLLS = 10;
  const ROLL_NAME_MAX = 30;

  // Jets d'une compétence, toujours sous forme de liste [{ name, formula }].
  function skillRolls(skill) {
    if (skill && Array.isArray(skill.rolls) && skill.rolls.length) {
      return skill.rolls.map(r => ({ name: String((r && r.name) || ''), formula: String((r && r.formula) || '') }));
    }
    return [{ name: '', formula: (skill && skill.formula) || legacyFormula(skill && skill.diceSides) }];
  }

  // Valide une liste de jets saisie. Renvoie { rolls } (formules réécrites, noms nettoyés) ou
  // { error, index } (index du jet fautif, -1 pour la liste elle-même).
  function parseRolls(list) {
    if (!Array.isArray(list) || !list.length) return { error: 'Au moins un jet de dés.', index: -1 };
    if (list.length > MAX_ROLLS) return { error: `${MAX_ROLLS} jets au plus par compétence.`, index: -1 };
    const rolls = [];
    for (let i = 0; i < list.length; i++) {
      const r = list[i] || {};
      const name = String(r.name ?? '').trim().replace(/\s+/g, ' ').slice(0, ROLL_NAME_MAX);
      const parsed = parse(r.formula);
      if (parsed.error) {
        const qui = list.length > 1 ? `${name ? `« ${name} »` : `Jet ${i + 1}`} : ` : '';
        return { error: qui + parsed.error, index: i };
      }
      rolls.push({ name, formula: parsed.formula });
    }
    return { rolls };
  }

  // Résumé lisible : « 1d20+3 », ou « Toucher 5d100 · Dégâts 5d8 ».
  function describeRolls(rolls) {
    if (rolls.length === 1 && !rolls[0].name) return rolls[0].formula;
    return rolls.map((r, i) => `${r.name || `Jet ${i + 1}`} ${r.formula}`).join(' · ');
  }

  const api = { parse, roll, format, legacyFormula, skillRolls, parseRolls, describeRolls, MAX_LENGTH, MAX_ROLLS, ROLL_NAME_MAX };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DiceFormula = api;
})(typeof window !== 'undefined' ? window : globalThis);
