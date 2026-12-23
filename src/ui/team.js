// Team-Verwaltung: die Liste der Mitarbeitenden, aus der die Haupt-/
// Zweitverantwortlichen-Auswahl im Projektformular gespeist wird.
// Eigenständiges Modul, keine Abhängigkeit zu Projektformular/Dashboard.

import { esc, statusText } from '../core/util.js';
import { dbSpeichern } from '../core/db.js';
import { dbHolen } from '../core/zustand.js';
import { aktuellerNutzer, nutzerSetzen } from '../core/nutzer.js';
import { PROTOKOLL_TABS } from '../config/konstanten.js';

// Auswahlfeld mit allen Team-Namen füllen und wert auswählen. Ein inzwischen
// aus dem Team entferntes Mitglied bleibt sichtbar (keine verlorenen Daten,
// keine kaputten Referenzen).
function namenAuswahl(sel, namen, leer, wert) {
  if (!sel) return;
  const option = (n, zusatz) => '<option value="' + esc(n) + '">' + esc(n) + zusatz + '</option>';
  sel.innerHTML = '<option value="">' + leer + '</option>' + namen.map((n) => option(n, '')).join('') +
    (wert && !namen.includes(wert) ? option(wert, ' (nicht mehr im Team)') : '');
  sel.value = wert;
}

// Zeigt die Team-Liste (mit Entfernen-Knöpfen) und befüllt die beiden
// Verantwortlichen-Selects im Projektformular. vorbelegtHaupt/vorbelegtZweit:
// Werte des bearbeiteten Projekts; ohne Angabe bleibt die aktuelle Auswahl
// stehen (das Formular kann gerade offen sein, während die Liste neu lädt).
export function teamAnzeigen(vorbelegtHaupt, vorbelegtZweit) {
  const db = dbHolen();
  const namen = (db && db.mitarbeitende) || [];

  const listeZiel = document.getElementById('teamListe');
  if (listeZiel) {
    listeZiel.innerHTML = namen.length
      ? namen.map((n) => `<span style="display:inline-flex; align-items:center; gap:4px; margin:2px 6px 2px 0; padding:2px 6px; background:#eef; border-radius:4px;">
          👤 ${esc(n)}${telefonVon(n) ? ' · 📞 ' + esc(telefonVon(n)) : ''} <button data-aktion="team-entfernen" data-name="${esc(n)}" style="border:none;background:none;color:#a00;cursor:pointer;font-size:12px;">✕</button>
        </span>`).join('')
      : '<span style="color:#777">Noch niemand im Team – oben Namen hinzufügen.</span>';
  }

  [
    ['npHauptverantwortlich', '– wählen –', vorbelegtHaupt],
    ['npZweitverantwortlich', '– keine/r –', vorbelegtZweit],
  ].forEach(([id, leer, wert]) => {
    const sel = document.getElementById(id);
    namenAuswahl(sel, namen, leer, wert === undefined && sel ? sel.value : wert);
  });

  // "Ich bin"-Auswahl: aus derselben Team-Liste, aktueller Nutzer aus
  // localStorage vorausgewählt.
  namenAuswahl(document.getElementById('nutzerAuswahl'), namen, '– niemand ausgewählt –', aktuellerNutzer());
}

// Handynummer einer Person aus dem Team ('' wenn keine).
// Gespeichert in db.telefone { Name: Nummer } – die Namensliste
// db.mitarbeitende bleibt dadurch unverändert (ältere Versionen lesen sie weiter).
function telefonVon(name) {
  const db = dbHolen();
  return (db && db.telefone && name && db.telefone[name]) || '';
}

async function mitarbeiterHinzufuegen() {
  const feld = document.getElementById('teamNeuerName');
  const telFeld = document.getElementById('teamNeuesTelefon');
  const name = feld.value.trim();
  const telefon = telFeld ? telFeld.value.trim() : '';
  if (!name) return;
  const db = await dbSpeichern((db) => {
    db.mitarbeitende = db.mitarbeitende || [];
    if (!db.mitarbeitende.includes(name)) db.mitarbeitende.push(name);
    if (telefon) {
      db.telefone = db.telefone || {};
      db.telefone[name] = telefon;
    }
  });
  if (!db) return;
  feld.value = '';
  if (telFeld) telFeld.value = '';
  teamAnzeigen();
}

// Über den Namen statt über die Position in der Liste: Hat inzwischen jemand
// anderes das Team geändert, träfe die Position die falsche Person.
async function mitarbeiterEntfernen(name) {
  const db = await dbSpeichern((db) => {
    db.mitarbeitende = (db.mitarbeitende || []).filter((n) => n !== name);
  });
  if (db) teamAnzeigen();
}

// Verdrahtet die Team-UI (Hinzufügen-Knopf, Entfernen-Knöpfe, Enter-Taste
// im Namensfeld), unabhängig vom Rest des Übersicht-Reiters.
export function teamInit(section) {
  section.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-aktion]');
    if (!btn) return;
    if (btn.dataset.aktion === 'team-hinzufuegen') mitarbeiterHinzufuegen();
    if (btn.dataset.aktion === 'team-entfernen') mitarbeiterEntfernen(btn.dataset.name);
  });
  section.addEventListener('keydown', (e) => {
    if ((e.target.id === 'teamNeuerName' || e.target.id === 'teamNeuesTelefon') && e.key === 'Enter') {
      e.preventDefault();
      mitarbeiterHinzufuegen();
    }
  });
  section.addEventListener('change', (e) => {
    if (e.target.id === 'nutzerAuswahl') {
      nutzerSetzen(e.target.value);
      statusText(e.target.value ? 'Angemeldet als: ' + e.target.value : 'Keine Person ausgewählt.');
    }
  });
}

// Beim Öffnen eines Protokoll-Reiters den Namen der aktuellen Person ins
// Feld "Ökologische*r Baubegleiter*in" setzen – aber NUR, wenn es noch
// leer ist. So wird ein geladenes oder schon ausgefülltes Protokoll nicht
// überschrieben. Wird via tabWechselHook aus main.js registriert (UI-Aufgabe, deshalb hier
// und nicht in core/nutzer.js).
export function baubegleiterVorbelegen(id) {
  if (!PROTOKOLL_TABS.includes(id)) return;
  const name = aktuellerNutzer();
  if (!name) return;
  const tab = document.getElementById(id);
  if (!tab) return;
  const feld = tab.querySelector('[data-feld="baubegleiter"]');
  if (feld && !feld.value.trim()) feld.value = name;
  telefonEinsetzen(tab);
}

// Telefon der Baubegleitung aus dem Team eintragen – nur in ein leeres Feld.
function telefonEinsetzen(tab) {
  const name = tab.querySelector('[data-feld="baubegleiter"]');
  const tel = tab.querySelector('[data-feld="baubegleiter-telefon"]');
  if (!name || !tel || tel.value.trim()) return;
  const nummer = telefonVon(name.value.trim());
  if (nummer) {
    tel.value = nummer;
    tel.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

// Wird der Name der Baubegleitung von Hand auf ein Teammitglied gesetzt,
// dessen Nummer übernehmen (sofern das Telefonfeld leer ist).
export function telefonAutomatikInit() {
  document.addEventListener('change', (e) => {
    if (e.target && e.target.matches && e.target.matches('[data-feld="baubegleiter"]')) {
      telefonEinsetzen(e.target.closest('.tab'));
    }
  });
}
