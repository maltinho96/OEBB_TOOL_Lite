// Kleiner geteilter Zustand:
//  - die zuletzt aus dem Grundordner gelesene Datenbank. Dashboard, Karte
//    und Stundenansicht teilen sich dieselbe Kopie, damit z. B. ein Klick auf
//    eine Kartennadel sofort die Projektdaten kennt, ohne erneut von der
//    Festplatte zu lesen.
//  - das oben in der Leiste gewählte Projekt (ui/projektwahl.js). Es gilt
//    für alle Reiter (Protokolle, Karte, Stunden) und bleibt auch nach einem
//    Neustart gewählt (localStorage, nur auf diesem Rechner).
//
// Ereignisse auf document:
//   'db-gesetzt'          – neue Datenbank geladen/gespeichert
//   'projekt-gewechselt'  – anderes Projekt gewählt (detail.id)

let letzteDb = null;

const SCHLUESSEL = 'oebb-projekt';
let aktivesProjekt = '';
try {
  aktivesProjekt = localStorage.getItem(SCHLUESSEL) || '';
} catch {
  // privater Modus o. ä. – dann eben ohne Erinnerung
}

function melden(name, detail) {
  if (typeof document !== 'undefined') document.dispatchEvent(new CustomEvent(name, { detail }));
}

export function dbSetzen(db) {
  letzteDb = db;
  melden('db-gesetzt');
}

export function dbHolen() {
  return letzteDb;
}

// Id des gewählten Projekts ('' = keins).
export function projektAktiv() {
  return aktivesProjekt;
}

// Ein Projekt aus der geladenen Datenbank (oder null).
export function projektDaten(id) {
  return (id && letzteDb && letzteDb.projekte && letzteDb.projekte[id]) || null;
}

// Das gewählte Projekt (oder null).
export function projektAktivDaten() {
  return projektDaten(aktivesProjekt);
}

export function projektAktivSetzen(id) {
  const neu = id || '';
  if (neu === aktivesProjekt) return;
  aktivesProjekt = neu;
  try {
    localStorage.setItem(SCHLUESSEL, neu);
  } catch {
    // s. o.
  }
  melden('projekt-gewechselt', { id: neu });
}
