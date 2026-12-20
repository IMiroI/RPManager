// ============================================
// competences.js — Compétences d'un personnage joueur, façon Roll20 : un nom, une description et une
// formule de dés libre (« 1d20+5 », « 2d6+1d4 »). Le joueur et le MJ les ajoutent, modifient et
// suppriment à tout moment, séance ouverte ou non ; chaque compétence se lance en public ou en secret.
// Utilisé par la fiche du joueur (adventure.html) et la fiche PJ du MJ (adventure-gm.html).
// Dépend de dice-formula.js (validation de la formule, même code que le serveur).
// Routes : adventures.js « Compétences d'un PJ ». Style : .competences dans composants.css.
//
//   const liste = createSkillList(conteneur, {
//     roleplayId, getEntity: () => personnage,
//     idPrefix: 'live',                      // stable : un formulaire ouvert survit au redessin de la fiche
//     roll: (skillId, secret) => { … },     // facultatif : sans lui, pas de boutons de jet
//     rollAttrs: 'data-exige="seance"',      // attributs ajoutés aux boutons de jet
//     onUpdated: (personnage) => { … },      // personnage à jour renvoyé par le serveur
//     onStart: (personnageId) => { … },      // facultatif : juste avant chaque requête
//     afterRender: () => { … },              // facultatif : ex. majDisponibilite()
//     toast, confirmer,                      // facultatifs
//   });
//   liste.render();
// ============================================
(function (global) {
  const NAME_MAX = 60;
  const DESC_MAX = 300;
  let compteur = 0;
  // Formulaire en cours par liste (préfixe + personnage) : la page peut remplacer la liste par une neuve
  // (fiche redessinée après un changement venu du MJ) sans perdre la saisie.
  const etats = new Map();
  // Même principe que galerie-jetons.js : la page peut redessiner la fiche entière après un
  // enregistrement ; la prochaine liste du même personnage reprend le focus.
  let pendingFocus = null; // { entityId, key }
  let annonce = null;
  function annoncer(texte) {
    if (!annonce) {
      annonce = document.createElement('p');
      annonce.className = 'lecteur-seul';
      annonce.setAttribute('role', 'status');
      document.body.appendChild(annonce);
    }
    annonce.textContent = '';
    setTimeout(() => { annonce.textContent = texte; }, 50);
  }

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ic = (name) => `<svg class="icone icone--petite" aria-hidden="true"><use href="/icones.svg#i-${name}"/></svg>`;

  // Résumé des jets d'une compétence : « 1d20+3 », ou « Toucher 5d100 · Dégâts 5d8 » (plusieurs jets
  // séparés). Couvre aussi les compétences d'avant les formules (1d100 + 1dX).
  function formulaOf(skill) {
    return global.DiceFormula.describeRolls(global.DiceFormula.skillRolls(skill));
  }
  const MAX_ROLLS = () => global.DiceFormula.MAX_ROLLS;

  function createSkillList(container, opts) {
    const uid = opts.idPrefix ? `competences-${opts.idPrefix}` : `competences-${++compteur}`;
    const etat = () => {
      const k = `${uid}|${opts.getEntity()?.id}`;
      if (!etats.has(k)) etats.set(k, { editing: null, draft: null, erreur: null });
      return etats.get(k);
    };
    // data-focus : focus rendu par la liste ; data-focus-id : repris par preserverFocus() des pages.
    const f = (key) => `data-focus="${key}" data-focus-id="${uid}-${key}"`;
    const toast = opts.toast || (() => {});
    const confirmer = opts.confirmer || ((texte) => Promise.resolve(global.confirm(texte)));
    // editing : null, 'new' ou l'id de la compétence modifiée ; draft : valeurs saisies ;
    // erreur : { champ, message } de la validation ou du serveur.
    let busy = false;

    const base = () => `/api/adventures/${typeof opts.roleplayId === 'function' ? opts.roleplayId() : opts.roleplayId}/character/${opts.getEntity().id}/skills`;

    function formHtml(skill) {
      const d = etat().draft || {
        name: skill?.name || '',
        rolls: skill ? global.DiceFormula.skillRolls(skill) : [{ name: '', formula: '' }],
        description: skill?.description || '',
        effectId: skill?.effectId || ''
      };
      const effets = opts.getEntity()?.effects || [];
      const e = etat().erreur;
      const plusieurs = d.rolls.length > 1;
      // Une ligne par jet : nom (facultatif s'il n'y a qu'un jet), formule, retirer.
      const lignesJets = d.rolls.map((r, i) => {
        const fautif = e && e.champ === 'roll' && e.index === i;
        const cleFormule = i === 0 ? 'champ-formule' : `champ-formule-${i}`;
        const qui = r.name ? `« ${esc(r.name)} »` : `du jet ${i + 1}`;
        return `<li class="competences__jet${plusieurs ? '' : ' competences__jet--seul'}">
          ${plusieurs
            ? `<input type="text" class="champ champ--petit" data-field="roll-name" data-index="${i}" ${f(`jet-nom-${i}`)} maxlength="${global.DiceFormula.ROLL_NAME_MAX}" value="${esc(r.name)}" placeholder="Jet ${i + 1}" aria-label="Nom du jet ${i + 1}" autocomplete="off">`
            : `<input type="hidden" data-field="roll-name" value="${esc(r.name)}">`}
          <input type="text" class="champ champ--petit chiffres" ${i === 0 ? `id="${uid}-formule"` : ''} data-field="formula" data-index="${i}" ${f(cleFormule)} maxlength="${global.DiceFormula.MAX_LENGTH}" value="${esc(r.formula)}" placeholder="1d20+3" spellcheck="false" autocomplete="off" aria-label="${plusieurs ? `Formule ${qui}` : 'Jet de dés'}"${fautif ? ' aria-invalid="true"' : ''} aria-describedby="${[`${uid}-aide-formule`, fautif ? `${uid}-err-roll` : null].filter(Boolean).join(' ')}">
          ${plusieurs ? `<button type="button" class="bouton bouton--discret bouton--petit bouton--icone" data-act="remove-roll" data-index="${i}" ${f(`jet-retirer-${i}`)} aria-label="Retirer le jet ${r.name ? esc(r.name) : i + 1}" title="Retirer ce jet">${ic('retirer')}</button>` : ''}
        </li>`;
      }).join('');
      const titre = skill ? `Modifier « ${esc(skill.name)} »` : 'Nouvelle compétence';
      const err = (champ) => (etat().erreur && etat().erreur.champ === champ ? `<p class="champ-erreur" id="${uid}-err-${champ}">${esc(etat().erreur.message)}</p>` : '');
      const decrit = (champ, aide) => [aide, etat().erreur && etat().erreur.champ === champ ? `${uid}-err-${champ}` : null].filter(Boolean).join(' ');
      return `<form class="competences__formulaire" data-form="${skill ? esc(skill.id) : 'new'}" novalidate aria-labelledby="${uid}-titre-form">
        <p class="competences__titre-form" id="${uid}-titre-form">${titre}</p>
        <div class="competences__champ">
          <label class="libelle" for="${uid}-nom">Nom</label>
          <input type="text" class="champ champ--petit" id="${uid}-nom" data-field="name" ${f('champ-nom')} maxlength="${NAME_MAX}" value="${esc(d.name)}"${etat().erreur?.champ === 'name' ? ' aria-invalid="true"' : ''} aria-describedby="${decrit('name')}" autocomplete="off">
          ${err('name')}
        </div>
        <fieldset class="competences__champ competences__champ--large competences__jets">
          <legend class="libelle">${plusieurs ? `Jets de dés (${d.rolls.length})` : 'Jet de dés'}</legend>
          <ol class="competences__jets-liste">${lignesJets}</ol>
          <p class="texte-aide" id="${uid}-aide-formule">Des dés et des nombres : 1d20+3, 2d6+1d4, 1d100. Plusieurs jets sont lancés séparément, dé par dé : par exemple Toucher 5d100 et Dégâts 5d8.</p>
          ${e && e.champ === 'roll' ? `<p class="champ-erreur" id="${uid}-err-roll">${esc(e.message)}</p>` : ''}
          ${d.rolls.length < MAX_ROLLS() ? `<button type="button" class="bouton bouton--discret bouton--petit" data-act="add-roll" ${f('jet-ajouter')}>${ic('ajouter')}Ajouter un jet</button>` : `<p class="texte-aide">${MAX_ROLLS()} jets au plus.</p>`}
        </fieldset>
        <div class="competences__champ competences__champ--large">
          <label class="libelle" for="${uid}-effet">Effet sur la carte <span class="texte-aide">(facultatif)</span></label>
          <select class="champ champ--petit" id="${uid}-effet" data-field="effectId" ${f('champ-effet')} aria-describedby="${uid}-aide-effet">
            <option value="">Aucun</option>
            ${effets.map(x => `<option value="${esc(x.id)}"${d.effectId === x.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}
          </select>
          <p class="texte-aide" id="${uid}-aide-effet">${effets.length ? 'Lancé avec le bouton « Effet » de la compétence, en visant sur la carte.' : 'Créez d\'abord un effet dans la section « Effets » de la fiche.'}</p>
        </div>
        <div class="competences__champ competences__champ--large">
          <label class="libelle" for="${uid}-desc">Description <span class="texte-aide">(facultatif)</span></label>
          <textarea class="champ champ--petit" id="${uid}-desc" data-field="description" ${f('champ-desc')} rows="2" maxlength="${DESC_MAX}">${esc(d.description)}</textarea>
        </div>
        ${etat().erreur && etat().erreur.champ === 'form' ? `<p class="champ-erreur competences__champ--large" role="alert">${esc(etat().erreur.message)}</p>` : ''}
        <div class="competences__boutons">
          <button type="submit" class="bouton bouton--petit" ${f('enregistrer')}>${skill ? 'Enregistrer' : 'Ajouter'}</button>
          <button type="button" class="bouton bouton--discret bouton--petit" data-act="cancel">Annuler</button>
        </div>
      </form>`;
    }

    function render(focusKey) {
      const entity = opts.getEntity();
      if (!entity) { container.innerHTML = ''; return; }
      const active = document.activeElement;
      let key = focusKey || (container.contains(active) ? active.dataset.focus : null);
      if (pendingFocus && pendingFocus.entityId === entity.id) { key = pendingFocus.key; pendingFocus = null; }
      if (etat().editing && etat().editing !== 'new' && !(entity.skills || []).some(s => s.id === etat().editing)) { etat().editing = null; etat().draft = null; etat().erreur = null; }
      const skills = entity.skills || [];

      const lignes = skills.map((s) => {
        if (etat().editing === s.id) return `<li class="competences__ligne">${formHtml(s)}</li>`;
        const nom = esc(s.name);
        const formule = esc(formulaOf(s));
        const sid = esc(s.id);
        const effet = s.effectId && opts.playEffect ? (entity.effects || []).find(x => x.id === s.effectId) : null;
        const boutonEffet = effet ? `
          <button type="button" class="bouton bouton--discret bouton--petit" data-act="effect" data-skill="${sid}" data-effect="${esc(effet.id)}" ${f(`effet-${sid}`)} aria-label="Lancer l'effet ${esc(effet.name)} de ${nom} sur la carte" title="Effet : ${esc(effet.name)}" ${opts.rollAttrs || ''}>${global.Effets ? global.Effets.pastille(effet) : ''}Effet</button>` : '';
        const jets = opts.roll ? `
          <button type="button" class="bouton bouton--petit" data-act="roll" data-skill="${sid}" ${f(`lancer-${sid}`)} aria-label="Lancer ${nom}, ${formule}" ${opts.rollAttrs || ''}>${ic('de')}Lancer</button>
          <button type="button" class="bouton bouton--discret bouton--petit bouton--icone" data-act="roll-secret" data-skill="${sid}" ${f(`secret-${sid}`)} aria-label="Lancer ${nom} en secret, visible du MJ seulement" title="Lancer en secret (MJ seulement)" ${opts.rollAttrs || ''}>${ic('prive')}</button>` : '';
        return `<li class="competence competences__ligne">
          <span class="competence__nom">${nom}</span>
          <span class="competence__actions">${jets}${boutonEffet}
            <button type="button" class="bouton bouton--discret bouton--petit bouton--icone" data-act="edit" data-skill="${sid}" ${f(`modifier-${sid}`)} aria-label="Modifier ${nom}" title="Modifier">${ic('modifier')}</button>
            <button type="button" class="bouton bouton--discret bouton--petit bouton--icone" data-act="delete" data-skill="${sid}" ${f(`supprimer-${sid}`)} aria-label="Supprimer ${nom}" title="Supprimer">${ic('supprimer')}</button>
          </span>
          <span class="competence__detail"><span class="chiffres">${formule}</span>${s.description ? `<span class="competence__desc">${esc(s.description)}</span>` : ''}</span>
        </li>`;
      }).join('');

      container.innerHTML = `<div class="competences">
        ${skills.length ? `<ul class="competences__liste">${lignes}</ul>` : '<p class="fiche__vide">Aucune compétence.</p>'}
        ${etat().editing === 'new' ? formHtml(null) : `<button type="button" class="bouton bouton--discret bouton--petit" data-act="add" ${f('ajouter')}>${ic('ajouter')}Ajouter une compétence</button>`}
      </div>`;

      const cible = key && container.querySelector(`[data-focus="${CSS.escape(key)}"]`);
      if (cible) {
        cible.focus({ preventScroll: true });
        // Champ redessiné : le curseur repart en fin de saisie, pas au début.
        if (typeof cible.setSelectionRange === 'function' && /^(text|search)$|^$/.test(cible.type || '')) {
          const fin = cible.value.length;
          cible.setSelectionRange(fin, fin);
        }
      }
      if (opts.afterRender) opts.afterRender();
    }

    function lireFormulaire(form) {
      return {
        name: form.querySelector('[data-field="name"]').value,
        rolls: [...form.querySelectorAll('.competences__jet')].map(li => ({
          name: li.querySelector('[data-field="roll-name"]').value,
          formula: li.querySelector('[data-field="formula"]').value
        })),
        description: form.querySelector('[data-field="description"]').value,
        effectId: form.querySelector('[data-field="effectId"]')?.value || ''
      };
    }

    function ajouterJet(form) {
      const d = lireFormulaire(form);
      if (d.rolls.length >= MAX_ROLLS()) return;
      d.rolls.push({ name: '', formula: '' });
      etat().draft = d;
      if (etat().erreur && etat().erreur.champ === 'roll') etat().erreur = null;
      render(`jet-nom-${d.rolls.length - 1}`);
      annoncer(`Jet ${d.rolls.length} ajouté.`);
    }
    function retirerJet(form, i) {
      const d = lireFormulaire(form);
      if (d.rolls.length <= 1) return;
      d.rolls.splice(i, 1);
      if (d.rolls.length === 1) d.rolls[0].name = ''; // un jet seul n'a pas de nom (champ masqué)
      etat().draft = d;
      etat().erreur = null;
      // Focus : le jet suivant (qui prend sa place), sinon le précédent.
      render(d.rolls.length > 1 ? `jet-retirer-${Math.min(i, d.rolls.length - 1)}` : 'champ-formule');
      annoncer('Jet retiré.');
    }

    function ouvrir(id) {
      etat().editing = id; etat().draft = null; etat().erreur = null;
      render('champ-nom');
    }
    function fermer(focusKey) {
      etat().editing = null; etat().draft = null; etat().erreur = null;
      render(focusKey);
    }

    async function call(method, url, body, focusKey) {
      busy = true;
      if (opts.onStart) opts.onStart(opts.getEntity().id);
      try {
        const init = { method, headers: {} };
        if (body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
        const res = await fetch(url, init);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) return { error: data.error || 'La compétence n\'a pas pu être enregistrée.' };
        // focusKey peut dépendre de la réponse (ex : la compétence qui vient d'être créée).
        const cle = typeof focusKey === 'function' ? focusKey(data) : focusKey;
        pendingFocus = cle ? { entityId: data.id, key: cle } : null;
        opts.onUpdated(data);
        if (container.isConnected) render();
        pendingFocus = null;
        return { data };
      } catch {
        return { error: 'Impossible de contacter le serveur.' };
      } finally {
        busy = false;
      }
    }

    async function enregistrer(form) {
      const valeurs = lireFormulaire(form);
      etat().draft = valeurs;
      const nom = valeurs.name.trim();
      if (!nom) { etat().erreur = { champ: 'name', message: 'Donnez un nom à la compétence.' }; render('champ-nom'); return; }
      const verdict = global.DiceFormula.parseRolls(valeurs.rolls);
      if (verdict.error) {
        const i = Math.max(0, verdict.index);
        etat().erreur = { champ: 'roll', index: i, message: verdict.error };
        render(i === 0 ? 'champ-formule' : `champ-formule-${i}`);
        return;
      }
      const corps = { name: nom, rolls: verdict.rolls, description: valeurs.description.trim(), effectId: valeurs.effectId || null };
      const nouveau = form.dataset.form === 'new';
      const idAvant = etat().editing;
      etat().editing = null; etat().erreur = null; // la réponse redessine la liste sans le formulaire
      const { error } = nouveau
        ? await call('POST', base(), corps, (rep) => {
          // Le focus va sur « Lancer » de la compétence ajoutée (ou « Modifier » sans boutons de jet).
          const ajoutee = (rep.skills || [])[rep.skills.length - 1];
          return ajoutee ? `${opts.roll ? 'lancer' : 'modifier'}-${ajoutee.id}` : 'ajouter';
        })
        : await call('PUT', `${base()}/${encodeURIComponent(idAvant)}`, corps, `modifier-${idAvant}`);
      if (error) {
        const jetFautif = /formule|dé|terme|nombre|jet/i.test(error);
        etat().editing = idAvant; etat().erreur = jetFautif ? { champ: 'roll', index: 0, message: error } : { champ: 'form', message: error };
        render(jetFautif ? 'champ-formule' : 'enregistrer');
        return;
      }
      etat().draft = null;
      if (nouveau) {
        annoncer(`Compétence « ${nom} » ajoutée.`);
      } else {
        annoncer(`Compétence « ${nom} » enregistrée.`);
      }
    }

    async function supprimer(skillId) {
      const skill = (opts.getEntity().skills || []).find(s => s.id === skillId);
      if (!skill) return;
      const ok = await confirmer(`Supprimer la compétence « ${skill.name} » ?`);
      if (!ok) return;
      const skills = opts.getEntity().skills || [];
      const i = skills.findIndex(s => s.id === skillId);
      const voisine = skills[i + 1] || skills[i - 1];
      const { error } = await call('DELETE', `${base()}/${encodeURIComponent(skillId)}`, undefined, voisine ? `modifier-${voisine.id}` : 'ajouter');
      if (error) { toast(error, 'error'); return; }
      annoncer(`Compétence « ${skill.name} » supprimée.`);
    }

    container.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-act]');
      if (!btn || btn.disabled || btn.getAttribute('aria-disabled') === 'true') return;
      const id = btn.dataset.skill;
      switch (btn.dataset.act) {
        case 'add': ouvrir('new'); break;
        case 'edit': ouvrir(id); break;
        case 'cancel': fermer(etat().editing === 'new' ? 'ajouter' : `modifier-${etat().editing}`); break;
        case 'delete': if (!busy) supprimer(id); break;
        case 'add-roll': ajouterJet(btn.closest('form')); break;
        case 'remove-roll': retirerJet(btn.closest('form'), Number(btn.dataset.index)); break;
        case 'effect': opts.playEffect(btn.dataset.effect); break;
        case 'roll': opts.roll(id, false); break;
        case 'roll-secret': opts.roll(id, true); break;
      }
    });
    container.addEventListener('submit', (ev) => {
      ev.preventDefault();
      if (!busy) enregistrer(ev.target);
    });
    container.addEventListener('input', (ev) => {
      const form = ev.target.closest('.competences__formulaire');
      if (form) etat().draft = lireFormulaire(form);
    });
    container.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Escape' || !ev.target.closest('.competences__formulaire')) return;
      ev.preventDefault();
      ev.stopPropagation();
      fermer(etat().editing === 'new' ? 'ajouter' : `modifier-${etat().editing}`);
    });

    return {
      // Un formulaire ouvert n'est jamais écrasé : ses valeurs (draft) sont redessinées telles quelles.
      render: () => render(),
      isEditing: () => etat().editing !== null
    };
  }

  // Ligne de journal d'un jet de compétence. Les jets d'avant les formules (1d100 + 1dX) gardent
  // leur affichage. d100Span / mentionCritique : ceux de la page (critiques d'un 1d100).
  function formatSkillRoll(e, d100Span, mentionCritique) {
    const quoi = `<span class="entree__quoi">${esc(e.skillName)}</span>`;
    if (!e.formula && !(Array.isArray(e.rolls) && e.rolls.length)) {
      return `${quoi} <span class="des"><span class="des__type">1d100</span>${d100Span(e.percentile)}<span class="des__type">1d${e.diceSides}</span><span class="des__valeur">${e.skillRoll}</span></span>${mentionCritique(e.percentile)}`;
    }
    // Dés d'un jet, un par un. Un d100 parmi plusieurs dés est signalé s'il est critique (≤ 5, ≥ 95).
    const detail = (parts) => (parts || []).map((p, i) => {
      const op = p.sign < 0 ? '− ' : (i ? '+ ' : '');
      if (p.type === 'const') return `${op}${p.value}`;
      const des = p.count === 1 && p.sides === 100
        ? d100Span(p.rolls[0])
        : (p.rolls || []).map(v => (p.sides === 100 && (v <= 5 || v >= 95)) ? `<span class="des__critique des__critique--${v <= 5 ? 'reussite' : 'echec'}">${v} (${v <= 5 ? 'réussite critique' : 'échec critique'})</span>` : v).join(', ');
      return `${op}${p.count}d${p.sides} [${des}]`;
    }).join(' ');
    if (Array.isArray(e.rolls) && e.rolls.length) {
      const lignes = e.rolls.map((r, i) => `<span class="des des--ligne"><span class="des__nom">${esc(r.name || `Jet ${i + 1}`)}</span> <span class="des__type">${detail(r.parts)} =</span> <span class="des__valeur">${r.total}</span></span>`).join('');
      return `${quoi}<span class="des__jets">${lignes}</span>`;
    }
    const critique = typeof e.percentile === 'number' ? mentionCritique(e.percentile) : '';
    return `${quoi} <span class="des"><span class="des__type">${detail(e.parts)} =</span><span class="des__valeur">${e.total}</span></span>${critique}`;
  }

  global.formatSkillRoll = formatSkillRoll;
  global.createSkillList = createSkillList;
  global.skillFormulaOf = formulaOf;
})(window);
