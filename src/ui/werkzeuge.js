// Verdrahtet die Werkzeugleisten-Knöpfe fürs PDF:
//  - Windows-Programm: „PDF speichern…“ – PDF direkt in den Protokollordner
//    des gewählten Projekts (ersetzt dort „Drucken / PDF“),
//  - sonst „Drucken / PDF“ (Druckdialog, druckt den sichtbaren Reiter über
//    druck.css).
// 'speichern' verdrahtet export/html-export.js.

import { statusText } from '../core/util.js';
import { pdfDirektMoeglich, pdfSpeichern } from '../core/storage/index.js';
import { dateinameBauen, protokollTabOderHinweis, projektStartordner } from '../export/html-export.js';

// Die Fußzeile mit "Seite x/y" (ui/fusszeile.js) beherrschen nur Chrome
// und Edge ab Version 131. Firefox und Safari lassen sie weg.
function fusszeileMoeglich() {
  const m = /Chrome\/(\d+)/.exec(navigator.userAgent);
  return !!m && Number(m[1]) >= 131 && !/Firefox\//.test(navigator.userAgent);
}

let gewarnt = false;

function drucken() {
  if (!fusszeileMoeglich() && !gewarnt) {
    gewarnt = true;
    const weiter = confirm(
      'Hinweis: Dieser Browser druckt die Fußzeile (Datum · Auftrag · Seite x/y) nicht mit.\n\n' +
      'Für das fertige PDF bitte Google Chrome oder Microsoft Edge verwenden.\n\n' +
      'Trotzdem jetzt drucken?'
    );
    if (!weiter) return;
  }
  window.print();
}

// Windows-Programm: PDF über den Speichern-Dialog (Start im Projektordner)
// direkt aus der Druckansicht erzeugen. vorbereiten/aufraeumen umschließen
// die Erzeugung (z. B. Druckbilder der Karten, nur Stundenzettel zeigen).
export async function pdfMitDialog(name, start, vorbereiten, aufraeumen) {
  let bereit = false;
  try {
    const ziel = await pdfSpeichern(name, start, async () => {
      await vorbereiten();
      bereit = true;
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 300)));
    });
    if (ziel) statusText('📄 PDF gespeichert: ' + ziel);
  } catch (e) {
    alert('PDF konnte nicht gespeichert werden:\n' + (e && e.message ? e.message : e));
  } finally {
    if (bereit) aufraeumen();
  }
}

// Protokoll als PDF in den Protokollordner des gewählten Projekts (der
// Druckdialog kann keinen Zielordner vorgeben). Dieselben Vorbereitungen wie
// beim Drucken (Kartenbilder, Fußzeile, Textfelder) über before/afterprint.
async function alsPdfSpeichern() {
  const tab = protokollTabOderHinweis();
  if (!tab) return;
  await pdfMitDialog(dateinameBauen(tab).replace(/\.html$/, '.pdf'), await projektStartordner(tab),
    () => window.dispatchEvent(new Event('beforeprint')),
    () => window.dispatchEvent(new Event('afterprint')));
}

export function werkzeugeInit() {
  const leiste = document.querySelector('.werkzeuge');
  if (!leiste) return;
  const direkt = pdfDirektMoeglich();
  leiste.querySelectorAll('[data-aktion="pdf-speichern"]').forEach((btn) => {
    btn.hidden = !direkt;
    if (direkt) btn.addEventListener('click', alsPdfSpeichern);
  });
  leiste.querySelectorAll('[data-aktion="drucken"]').forEach((btn) => {
    btn.hidden = direkt;
    if (!direkt) btn.addEventListener('click', drucken);
  });
}
