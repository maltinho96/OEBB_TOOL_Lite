// Ein einziger „🔄 Aktualisieren“-Knopf oben in der Leiste: liest die
// gemeinsame Datenbank neu ein (z. B. nachdem Kolleg*innen etwas geändert
// haben) und zeichnet den offenen Reiter neu. Ordner werden nicht mehr
// durchsucht – Stunden-Einträge entstehen über „⏱ In Stunden überführen“
// am Ende eines Protokolls.

import { dbLaden } from '../core/db.js';
import { statusText } from '../core/util.js';
import { aktivenReiterNeuZeigen } from './tabs.js';

let laeuft = false;

async function allesAktualisieren() {
  if (laeuft) return;
  laeuft = true;
  const knopf = document.querySelector('[data-aktion="alles-aktualisieren"]');
  if (knopf) { knopf.disabled = true; knopf.textContent = '⏳ Aktualisiere …'; }
  let ergebnis = '';
  try {
    const db = await dbLaden(true);
    if (!db) {
      statusText('Kein Grundordner verbunden.');
      return;
    }
    aktivenReiterNeuZeigen();
    const n = Object.keys(db.projekte).length;
    ergebnis = '✅ ' + n + (n === 1 ? ' Projekt' : ' Projekte');
    statusText('✅ Datenbank neu eingelesen.');
  } catch {
    // Lesefehler meldet db.js selbst.
  } finally {
    laeuft = false;
    if (knopf) {
      knopf.disabled = false;
      knopf.textContent = ergebnis || '🔄 Aktualisieren';
      if (ergebnis) setTimeout(() => { knopf.textContent = '🔄 Aktualisieren'; }, 2500);
    }
  }
}

export function aktualisierenInit() {
  const knopf = document.querySelector('[data-aktion="alles-aktualisieren"]');
  if (knopf) knopf.addEventListener('click', allesAktualisieren);
}
