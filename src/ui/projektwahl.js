// Projektauswahl oben in der schwarzen Leiste (#kopfProjekt). Das hier
// gewählte Projekt gilt für alle Reiter (Protokolle, Karte, Stunden) und
// bleibt auch nach einem Neustart gewählt (core/zustand.js).
//
// Protokolle: Beim Anzeigen eines Protokoll-Reiters (oder beim Wechsel des
// Projekts, während eins offen ist) wird das Projekt übernommen:
//   - Projekt-Name und Projektnummer werden ins Protokoll eingetragen,
//   - Auftraggeber, Ort, Baufirma, Landkreis, Haupt-Aktenzeichen und
//     "Adressiert an" (= Verteiler des Projekts) nur, wenn das Feld noch
//     leer ist; neben dem Aktenzeichen-Feld erscheint eine Auswahl aller
//     Aktenzeichen des Projekts (mit Kommentar), um das passende zu wählen,
//   - die Flächen (Shapes) des Projekts erscheinen im Übersichtsplan und
//     in den Karten über den Foto-Blöcken (ui/fotokarte.js).
// tab.dataset.projektId = Projekt des Protokolls (wird mitgespeichert),
// tab.dataset.projektSync = zuletzt übernommene Auswahl der Leiste – so wird
// ein Protokoll nur dann neu befüllt, wenn oben wirklich gewechselt wurde.

import { dbHolen, projektAktiv, projektAktivSetzen } from '../core/zustand.js';
import { anlassAktualisieren } from './anlass.js';
import { esc, projektOptionen } from '../core/util.js';
import { karteAktualisieren } from './fotokarte.js';
import { aktenzeichenListe, hauptAktenzeichen, verteilerListe, projektIdsSortiert } from '../domain/projekt.js';

import { PROTOKOLL_TABS } from '../config/konstanten.js';

const kopfSelect = () => document.getElementById('kopfProjekt');

// Liste oben aus der aktuellen Datenbank füllen (Projekte können dazukommen
// oder gelöscht werden).
function kopfFuellen() {
  const sel = kopfSelect();
  if (!sel) return;
  const db = dbHolen();
  const ids = db && db.projekte ? projektIdsSortiert(db) : [];
  if (!db) {
    sel.innerHTML = '<option value="">– Projekte noch nicht geladen –</option>';
    sel.disabled = true;
    sel.title = 'Erst in der Übersicht den Grundordner verbinden.';
    return;
  }
  if (!ids.length) {
    sel.innerHTML = '<option value="">– noch keine Projekte –</option>';
    sel.disabled = true;
    sel.title = 'Noch keine Projekte angelegt (Projekte → Projekt anlegen).';
    projektAktivSetzen('');
    return;
  }
  sel.disabled = false;
  sel.title = 'Projekt für Protokolle, Karte und Stunden';
  sel.innerHTML = '<option value="">– Projekt wählen –</option>' + projektOptionen(db, ids, true);
  // Gelöschtes Projekt nicht weiter "gewählt" lassen.
  if (projektAktiv() && !db.projekte[projektAktiv()]) projektAktivSetzen('');
  sel.value = projektAktiv();
}

// Feld setzen und ein input-Event auslösen (damit z. B. die Fußzeile mit
// dem Auftraggeber sofort mitzieht).
function feldSetzen(tab, selektor, wert, nurWennLeer) {
  const el = tab.querySelector(selektor);
  if (!el || !wert) return;
  if (nurWennLeer && el.value.trim()) return;
  el.value = wert;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function projektUebernehmen(tab, pid) {
  tab.dataset.projektId = pid || '';
  tab.dataset.projektSync = pid || '';
  const db = dbHolen();
  const p = pid && db && db.projekte ? db.projekte[pid] : null;
  if (p) {
    feldSetzen(tab, '[data-feld="projekt"]', p.name);
    feldSetzen(tab, '[data-feld="projektnummer"]', p.projektnummer);
    feldSetzen(tab, '[data-feld="auftraggeber-fuss"]', p.infos && p.infos.auftraggeber, true);
    feldSetzen(tab, '[data-feld="ort"]', p.ort, true);
    feldSetzen(tab, '[data-feld="baufirma"]', p.infos && p.infos.baufirma, true);
    feldSetzen(tab, '[data-feld="tiefbaufirma"]', p.infos && p.infos.baufirma, true);
    feldSetzen(tab, '[data-feld="landkreis"]', p.infos && p.infos.landkreis, true);
    feldSetzen(tab, '[data-feld="aktenzeichen"]', hauptAktenzeichen(p), true);
    feldSetzen(tab, '[data-feld="adressiert"]', adressaten(p), true);
  }
  anzeigenAuffrischen(tab);
}

// Aktenzeichen-Auswahl, Anlass-Text und Karten zum Projekt des Protokolls.
function anzeigenAuffrischen(tab) {
  const db = dbHolen();
  const pid = tab.dataset.projektId;
  azAuswahl(tab, pid && db && db.projekte ? db.projekte[pid] : null);
  anlassAktualisieren(tab);
  karteAktualisieren(tab);
}

// "Adressiert an": eine Zeile je Empfänger*in aus dem Verteiler des Projekts,
// z. B. "UNB Potsdam (unb@potsdam.de)".
function adressaten(p) {
  return verteilerListe(p)
    .map((v) => (v.name && v.name !== v.email ? v.name + ' (' + v.email + ')' : v.email))
    .join('\n');
}

// Auswahlliste neben dem Aktenzeichen-Feld (nur am Bildschirm). Erscheint,
// sobald das Projekt mindestens ein Aktenzeichen hat.
function azAuswahl(tab, p) {
  const feld = tab.querySelector('[data-feld="aktenzeichen"]');
  if (!feld) return;
  let sel = feld.parentElement.querySelector('select.az-wahl');
  const liste = aktenzeichenListe(p);
  if (!liste.length) { if (sel) sel.remove(); return; }
  if (!sel) {
    sel = document.createElement('select');
    sel.className = 'az-wahl kein-druck';
    sel.title = 'Aktenzeichen aus dem Projekt übernehmen';
    sel.addEventListener('change', () => {
      if (sel.value === '') return;
      feld.value = sel.value;
      feld.dispatchEvent(new Event('input', { bubbles: true }));
      sel.value = '';
    });
    feld.after(sel);
  }
  sel.innerHTML = '<option value="">▾ Aktenzeichen aus Projekt wählen …</option>' +
    liste.map((a) => '<option value="' + esc(a.az) + '">' + (a.haupt ? '★ ' : '') + esc(a.az) +
      (a.kommentar ? ' – ' + esc(a.kommentar) : '') + '</option>').join('');
}

// Protokoll an die Auswahl oben angleichen (nur wenn sich die geändert hat).
function protokollAngleichen(tab) {
  if (tab.dataset.projektSync !== projektAktiv()) projektUebernehmen(tab, projektAktiv());
  else anzeigenAuffrischen(tab);
}

// Geladenes Protokoll (Datei oder Entwurf): Sein Projekt wird oben gewählt.
// Ohne (bekanntes) Projekt bleibt die Auswahl oben, das Protokoll wird aber
// nicht damit überschrieben.
export function protokollProjektGeladen(tab, pid) {
  const db = dbHolen();
  const bekannt = pid && (!db || !db.projekte || db.projekte[pid]);
  tab.dataset.projektId = bekannt ? pid : '';
  tab.dataset.projektSync = bekannt ? pid : projektAktiv();
  if (bekannt) projektAktivSetzen(pid);
  anzeigenAuffrischen(tab);
}

// Als tabWechselHook registriert: Protokoll angleichen und Karten neu
// zeichnen (Leaflet braucht nach dem Sichtbarwerden eine Größen-Neuberechnung).
export function projektwahlBeiAnzeige(id) {
  if (!PROTOKOLL_TABS.includes(id)) return;
  const tab = document.getElementById(id);
  if (tab) protokollAngleichen(tab);
}

export function projektwahlInit() {
  kopfFuellen();
  const sel = kopfSelect();
  if (sel) sel.addEventListener('change', () => projektAktivSetzen(sel.value));
  document.addEventListener('db-gesetzt', kopfFuellen);
  document.addEventListener('projekt-gewechselt', () => {
    if (sel && sel.value !== projektAktiv()) sel.value = projektAktiv();
    const offen = document.querySelector('.tab.aktiv');
    if (offen && PROTOKOLL_TABS.includes(offen.id)) protokollAngleichen(offen);
  });
}
