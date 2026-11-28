'use strict';
/* Connexion Google et lecture / écriture du classeur « Mes cagnottes ». Les données restent dans le Drive de l'utilisateur. */
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets/';
const NOM_CLASSEUR = 'Mes cagnottes';
/* Une colonne par champ, l'identifiant toujours en premier. */
const TABLES = {
  amis: { titre: 'Amis', gid: 101, champs: ['id', 'prenom', 'naissance', 'tel'], entetes: ['Identifiant', 'Prénom', 'Date de naissance', 'Téléphone'] },
  cagnottes: { titre: 'Cagnottes', gid: 102, champs: ['id', 'ami', 'prenom', 'date', 'limite', 'message', 'etat', 'invites'], entetes: ['Identifiant', 'Ami', 'Pour', 'Anniversaire', 'Participer avant', 'Message', 'État', 'Invités'] },
  paiements: { titre: 'Paiements', gid: 103, champs: ['id', 'cagnotte', 'participant', 'prenom', 'montant'], entetes: ['Identifiant', 'Cagnotte', 'Participant', 'Prénom', 'Montant'] }
};

/* Préfixe « cg- » : l'application « Mes comptes » partage la même adresse. */
const memoire = {
  lire(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  ecrire(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* stockage indisponible */ } },
  oter(k) { try { localStorage.removeItem(k); } catch (e) { /* stockage indisponible */ } }
};

let jeton = null, expire = 0, client = null, refus = null, classeur = null;
try {
  const j = JSON.parse(memoire.lire('cg-jeton') || 'null');
  if (j) { jeton = j.t; expire = j.x; }
} catch (e) { /* ancien format */ }

class Reconnexion extends Error {}
class ChoixFichier extends Error {}

const connecte = () => !!jeton && Date.now() < expire - 60000;
function oublierJeton() { jeton = null; expire = 0; memoire.oter('cg-jeton'); }

/** À appeler directement depuis un appui de l'utilisateur (fenêtre Google). */
function connecter() {
  return new Promise((ok, ko) => {
    if (!window.google || !google.accounts) return ko(new Error('Google indisponible'));
    if (!client) {
      client = google.accounts.oauth2.initTokenClient({
        client_id: CONFIG.CLIENT_ID, scope: SCOPE, callback: () => {},
        error_callback: e => { if (refus) refus(e); }
      });
    }
    refus = ko;
    client.callback = r => {
      if (r.error || !google.accounts.oauth2.hasGrantedAllScopes(r, SCOPE)) return ko(new Error('Accès refusé'));
      jeton = r.access_token;
      expire = Date.now() + Number(r.expires_in) * 1000;
      memoire.ecrire('cg-jeton', JSON.stringify({ t: jeton, x: expire }));
      ok();
    };
    client.requestAccessToken({ prompt: '' });
  });
}

async function api(url, corps) {
  if (!connecte()) throw new Reconnexion();
  const entetes = { Authorization: 'Bearer ' + jeton };
  if (corps) entetes['Content-Type'] = 'application/json';
  const r = await fetch(url, { method: corps ? 'POST' : 'GET', headers: entetes, body: corps ? JSON.stringify(corps) : undefined, cache: 'no-store' });
  if (r.status === 401) { oublierJeton(); throw new Reconnexion(); }
  if (!r.ok) { const e = new Error('Erreur Google ' + r.status); e.status = r.status; throw e; }
  return r.json();
}

const texte = s => ({ userEnteredValue: s ? { stringValue: String(s).slice(0, 5000) } : undefined, userEnteredFormat: { numberFormat: { type: 'TEXT' } } });
const somme = n => ({ userEnteredValue: { numberValue: Number(n) || 0 }, userEnteredFormat: { numberFormat: { type: 'CURRENCY', pattern: '#,##0.00 €' } } });
const CHAMPS = 'userEnteredValue,userEnteredFormat.numberFormat';
/* Valeurs envoyées typées : un texte commençant par « = » reste du texte. */
const cellules = (table, v) => ({ values: TABLES[table].champs.map(c => c === 'montant' ? somme(v[c]) : texte(v[c])) });

/**
 * Renvoie { id, gids } si le fichier est le classeur des cagnottes, sinon null.
 * Les onglets manquants ne sont créés que dans un fichier nommé « Mes cagnottes… ».
 */
async function examiner(id) {
  try {
    const url = SHEETS + id + '?fields=properties.title,sheets.properties(sheetId,title)';
    let meta = await api(url);
    if (!String(meta.properties.title).startsWith(NOM_CLASSEUR)) return null;
    const onglets = () => (meta.sheets || []).map(s => s.properties);
    const manquants = Object.keys(TABLES).filter(t => !onglets().some(o => o.title === TABLES[t].titre));
    if (manquants.length) {
      const requetes = [];
      // Un fichier neuf a un seul onglet vide : il est renommé au lieu d'être laissé de côté.
      let vide = null;
      if (manquants.length === 3 && onglets().length === 1) {
        const o = onglets()[0];
        const r = await api(SHEETS + id + '/values/' + encodeURIComponent("'" + o.title.replace(/'/g, "''") + "'"));
        if (!(r.values || []).length) vide = o;
      }
      manquants.forEach((t, i) => {
        const d = TABLES[t];
        const reprise = vide && i === 0;
        const gid = reprise ? vide.sheetId : d.gid;
        if (reprise) requetes.push({ updateSheetProperties: { properties: { sheetId: gid, title: d.titre, gridProperties: { frozenRowCount: 1 } }, fields: 'title,gridProperties.frozenRowCount' } });
        else requetes.push({ addSheet: { properties: { sheetId: gid, title: d.titre, gridProperties: { frozenRowCount: 1 } } } });
        requetes.push({ updateCells: { start: { sheetId: gid, rowIndex: 0, columnIndex: 0 }, rows: [{ values: d.entetes.map(e => ({ userEnteredValue: { stringValue: e }, userEnteredFormat: { textFormat: { bold: true } } })) }], fields: 'userEnteredValue,userEnteredFormat.textFormat.bold' } });
      });
      await api(SHEETS + id + ':batchUpdate', { requests: requetes });
      meta = await api(url);
    }
    const gids = {};
    for (const t of Object.keys(TABLES)) gids[t] = onglets().find(o => o.title === TABLES[t].titre).sheetId;
    return { id, gids };
  } catch (e) {
    if (e.status === 403 || e.status === 404) return null;
    throw e;
  }
}

async function trouverClasseur() {
  if (classeur) return classeur;
  const connu = memoire.lire('cg-fichier');
  if (connu) classeur = await examiner(connu);
  if (!classeur) {
    // Avec l'accès « drive.file », Google ne liste que les fichiers déjà confiés à l'application.
    const q = encodeURIComponent("mimeType='application/vnd.google-apps.spreadsheet' and trashed=false and name contains '" + NOM_CLASSEUR + "'");
    const liste = await api('https://www.googleapis.com/drive/v3/files?q=' + q + '&orderBy=modifiedTime desc&pageSize=10&fields=files(id)');
    for (const f of liste.files || []) { classeur = await examiner(f.id); if (classeur) break; }
  }
  if (!classeur) throw new ChoixFichier();
  memoire.ecrire('cg-fichier', classeur.id);
  return classeur;
}

async function retenirClasseur(id) {
  const c = await examiner(id);
  if (!c) return false;
  classeur = c;
  memoire.ecrire('cg-fichier', id);
  return true;
}

/** Fenêtre Google de choix du fichier (une seule fois par appareil au plus). */
function choisirFichier() {
  return new Promise((ok, ko) => {
    if (!window.gapi) return ko(new Error('Google indisponible'));
    gapi.load('picker', () => {
      const vue = new google.picker.DocsView(google.picker.ViewId.SPREADSHEETS)
        .setMode(google.picker.DocsViewMode.LIST);
      vue.setQuery(NOM_CLASSEUR);
      new google.picker.PickerBuilder()
        .setAppId(CONFIG.APP_ID)
        .setDeveloperKey(CONFIG.API_KEY)
        .setOAuthToken(jeton)
        .setOrigin(location.protocol + '//' + location.host)
        .setLocale('fr')
        .addView(vue)
        .setCallback(d => {
          if (d.action === google.picker.Action.PICKED) ok(d.docs[0].id);
          else if (d.action === google.picker.Action.CANCEL) ko(new Error('Annulé'));
        })
        .build()
        .setVisible(true);
    });
  });
}

async function brut() {
  const c = await trouverClasseur();
  const plages = Object.values(TABLES).map(d => 'ranges=' + encodeURIComponent("'" + d.titre + "'!A2:H")).join('&');
  const r = await api(SHEETS + c.id + '/values:batchGet?' + plages + '&valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING');
  const lu = {};
  Object.keys(TABLES).forEach((t, i) => { lu[t] = (r.valueRanges[i] || {}).values || []; });
  return lu;
}

/** { amis: {id: {...}}, cagnottes: {...}, paiements: {...} } */
async function lire() {
  const lu = await brut(), etat = {};
  for (const [t, d] of Object.entries(TABLES)) {
    etat[t] = {};
    for (const l of lu[t]) {
      if (!l[0]) continue;
      const v = {};
      d.champs.forEach((c, i) => { v[c] = c === 'montant' ? Number(String(l[i] || 0).replace(',', '.')) || 0 : String(l[i] == null ? '' : l[i]); });
      etat[t][v.id] = v;
    }
  }
  return etat;
}

/** Applique une liste de [table, id, valeur] ; valeur null = effacer la ligne. */
async function ecrire(operations) {
  const c = await trouverClasseur();
  const lu = await brut();
  const requetes = [];
  for (const [t, id, v] of operations) {
    const i = lu[t].findIndex(l => String(l[0]) === id);
    const gid = c.gids[t];
    if (v && i >= 0) requetes.push({ updateCells: { start: { sheetId: gid, rowIndex: i + 1, columnIndex: 0 }, rows: [cellules(t, v)], fields: CHAMPS } });
    else if (v) requetes.push({ appendCells: { sheetId: gid, rows: [cellules(t, v)], fields: CHAMPS } });
    // La ligne est vidée et non retirée : les autres lignes ne bougent pas pendant qu'un autre appareil écrit.
    else if (i >= 0) requetes.push({ updateCells: { range: { sheetId: gid, startRowIndex: i + 1, endRowIndex: i + 2, startColumnIndex: 0, endColumnIndex: TABLES[t].champs.length }, fields: 'userEnteredValue' } });
  }
  if (requetes.length) await api(SHEETS + c.id + ':batchUpdate', { requests: requetes });
  return lire();
}
