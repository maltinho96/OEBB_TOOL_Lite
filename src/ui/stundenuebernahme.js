// „⏱ In Stunden überführen“ am Ende jedes Protokolls.
//
// Legt im gewählten Projekt einen Stunden-Eintrag für dieses Protokoll an:
//   Schlüssel = Dateiname des Protokolls (wie beim Speichern),
//   typ / nummer / datum(2) / ort aus dem Protokoll,
//   Zeilen je nach Abrechnung des Projekts (Stunden- oder Tagessatz).
// Gibt es den Eintrag schon, bleiben die erfassten Stunden unangetastet.
// Danach öffnet sich der Reiter „Stunden“ mit diesem Projekt.

import { feldWert, protokollTyp, statusText } from '../core/util.js';
import { dbSpeichern } from '../core/db.js';
import { projektAktivSetzen } from '../core/zustand.js';
import { stVorschlag, abrechnungVon } from '../domain/stunden.js';
import { dateinameBauen } from '../export/html-export.js';
import { tabZeigen } from './tabs.js';

function eintragAusProtokoll(tab) {
  return {
    typ: protokollTyp(tab),
    nummer: feldWert(tab, 'nummer'),
    datum: feldWert(tab, 'datum'),
    datum2: feldWert(tab, 'datum2'),
    ort: feldWert(tab, 'ort'),
  };
}

async function inStundenUeberfuehren(tab) {
  const pid = tab.dataset.projektId;
  if (!pid) {
    alert('Bitte oben in der Leiste zuerst das Projekt wählen – der Eintrag kommt in dessen Stundentabelle.');
    return;
  }
  const e = eintragAusProtokoll(tab);
  if (!e.datum) {
    alert('Bitte zuerst das Datum der Begehung eintragen.');
    return;
  }
  const name = dateinameBauen(tab);
  let neu = false;
  const db = await dbSpeichern((db) => {
    const p = db.projekte[pid];
    if (!p) return;
    const alt = p.eintraege[name];
    if (alt && alt.stunden && alt.stunden.length) {
      // Stunden schon erfasst: nur Angaben zum Protokoll auffrischen.
      Object.assign(alt, e);
    } else {
      p.eintraege[name] = { ...e, stunden: stVorschlag(e, abrechnungVon(p)) };
      neu = true;
    }
  });
  if (!db) return;
  if (!db.projekte[pid]) { alert('Das gewählte Projekt gibt es nicht mehr in der Datenbank.'); return; }
  statusText(neu ? '⏱ In Stunden übernommen: ' + name : 'Eintrag war schon da – Stunden unverändert: ' + name);
  // Zum Stunden-Reiter mit diesem Projekt.
  projektAktivSetzen(pid);
  tabZeigen('tab-stunden');
}

export function stundenuebernahmeInit() {
  document.addEventListener('click', (ev) => {
    const b = ev.target.closest && ev.target.closest('[data-aktion="in-stunden"]');
    if (b) inStundenUeberfuehren(b.closest('.tab'));
  });
}
