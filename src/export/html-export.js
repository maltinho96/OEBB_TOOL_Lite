// "Speichern unter…": exportiert den aktiven Protokoll-Reiter als
// eigenständige HTML-Datei (Speicherdialog, mit Download-Fallback für
// Firefox). Originalgetreu in der Logik (Zustand sichern, Dateiname
// bauen, Metadaten aktualisieren); die Serialisierung selbst nutzt
// export/html-vorlage.js statt document.documentElement.outerHTML, weil
// die modulare App kein monolithisches Dokument mehr ist (siehe dort).

import { baueMeta, metaSerialisieren } from '../core/meta.js';
import { htmlVorlage } from './html-vorlage.js';
import { bildElementeEinbetten } from '../core/bilder.js';
import { PROTOKOLL_TABS } from '../config/konstanten.js';
import { druckbilderJetzt } from '../ui/kartenbild.js';
import { fussStilText } from '../ui/fusszeile.js';
import { aktuelleFirma } from '../ui/firma.js';
import { feldWert, aktiverTab } from '../core/util.js';
import { gespeicherterProjektordner, istDesktop, speichernUnter } from '../core/storage/index.js';
import { zusatzdatumAufraeumen } from '../ui/zusatzdatum.js';
import { istAndroidApp, androidSpeichern } from '../core/android.js';

// Live-Werte (Inputs/Textareas/Checkboxen/Selects) als Attribute im DOM
// festschreiben, damit sie beim outerHTML-Export erhalten bleiben.
// Nur innerhalb des zu exportierenden Tabs nötig – hier wie im Original
// leicht großzügiger über das ganze Dokument, das schadet nicht.
function zustandSichern(scope) {
  scope.querySelectorAll('input[type=text],input[type=date],input[type=tel],input[type=email]').forEach((i) => {
    i.setAttribute('value', i.value);
  });
  scope.querySelectorAll('textarea').forEach((t) => { t.textContent = t.value; });
  scope.querySelectorAll('input[type=checkbox],input[type=radio]').forEach((c) => {
    if (c.checked) c.setAttribute('checked', '');
    else c.removeAttribute('checked');
  });
  scope.querySelectorAll('select').forEach((s) => {
    Array.from(s.options).forEach((o) => {
      if (o.selected) o.setAttribute('selected', '');
      else o.removeAttribute('selected');
    });
  });
}

// Vorschlagsdateiname (für "Speichern unter…" und als PDF-Name beim Drucken):
//   JJMMTT_NN.ÖBB_Protokoll_Ort      z. B. 260930_06.ÖBB_Protokoll_Potsdam_Westliche_Vorstadt
// Datum = heutiger Tag (Tag der Erstellung), NN = Protokollnummer, Ort aus
// dem Protokoll; Leerzeichen werden zu Unterstrichen.
export function dateinameBauen(tab) {
  const feld = (name) => feldWert(tab, name);
  function sauber(text) {
    return text.replace(/[\\/:*?"<>|]+/g, '').trim().replace(/\s+/g, '_');
  }
  // Datum des Vor-Ort-Termins (Feld "Datum" im Protokoll), nicht das
  // Erstellungsdatum. Nur wenn es fehlt: heute (Ortszeit – toISOString wäre
  // UTC und kurz nach Mitternacht noch "gestern").
  const termin = /^(\d{4})-(\d{2})-(\d{2})$/.exec(feld('datum') || '');
  const h = new Date();
  const datum = termin
    ? termin[1].slice(2) + termin[2] + termin[3]
    : String(h.getFullYear()).slice(2) + String(h.getMonth() + 1).padStart(2, '0') + String(h.getDate()).padStart(2, '0');
  // Einstellige Nummern zweistellig: 6 -> 06.
  const roh = sauber(feld('nummer'));
  const nr = /^\d$/.test(roh) ? '0' + roh : roh;
  const ort = sauber(feld('ort')) || 'Ort';
  const typ = tab.id.replace('tab-', '');

  if (typ === 'protokoll') return datum + '_' + (nr || 'XX') + '.ÖBB_Protokoll_' + ort + '.html';
  if (typ === 'vorbegehung') return datum + (nr ? '_' + nr + '.' : '_') + 'ÖBB_Vorbegehungsprotokoll_' + ort + '.html';
  // Wie die Word-Vorlage: JJMMTT_Belehrungsprotokoll_TIEFBAUFIRMA_AUSBAUGEBIET
  if (typ === 'belehrung-karel') {
    const firma = sauber(feld('tiefbaufirma')) || 'Tiefbaufirma';
    return datum + '_Belehrungsprotokoll_' + firma + '_' + ort + '.html';
  }
  return datum + '_ÖBB_Protokoll.html';
}

// Meta-Objekt aus den Formularfeldern des aktiven Tabs bauen.
function metaAusTab(tab) {
  const feld = (name) => feldWert(tab, name);
  return baueMeta({
    typ: tab.id.replace('tab-', ''),
    firma: aktuelleFirma().name,
    nummer: feld('nummer'),
    projekt: feld('projekt'),
    projektnummer: feld('projektnummer'),
    ort: feld('ort'),
    datum: feld('datum'),
  });
}

// Das Protokoll eines Reiters als vollständige HTML-Datei (Text).
// entwurf=true: für die automatische Entwurfs-Sicherung (ui/entwurf.js) –
// lässt die Oberfläche unverändert (kein Einklappen leerer Felder).
export async function protokollInhalt(tab, entwurf) {
  if (!entwurf) zusatzdatumAufraeumen(tab);
  zustandSichern(tab);
  // Gespeichert wird eine Kopie: die lebenden Karten bleiben unangetastet.
  // Karten, für die ein Druckbild existiert, werden in der Kopie durch das
  // Bild ersetzt (spart die vielen Kachel-Bilder und läuft ohne Leaflet).
  druckbilderJetzt(tab);
  const kopie = tab.cloneNode(true);
  delete kopie.dataset.projektSync; // nur Bildschirm-Zustand (ui/projektwahl.js)
  kopie.querySelectorAll('.hat-druckbild > .leaflet-container').forEach((k) => k.remove());
  await bildElementeEinbetten(kopie);
  const meta = metaAusTab(tab);
  const metaScriptTag =
    '<script type="application/json" id="protokollMeta">' + metaSerialisieren(meta) + '</script>';

  const inhalt = htmlVorlage({
    firmenFarbe: aktuelleFirma().farbe,
    titel: meta.projekt || meta.typ,
    bodyHtml: kopie.outerHTML,
    metaScriptTag,
    fussCss: fussStilText(),
  });
  return inhalt;
}

// Aktiver Protokoll-Reiter oder null (mit Hinweis).
export function protokollTabOderHinweis() {
  const tab = aktiverTab();
  if (tab && PROTOKOLL_TABS.includes(tab.id)) return tab;
  alert('Bitte zuerst einen Protokoll-Reiter öffnen (Begehung/Vorbegehung/Belehrung).');
  return null;
}

// Protokollordner des im Reiter gewählten Projekts (Startordner für
// Speichern-/Öffnen-Dialoge) oder null.
export async function projektStartordner(tab) {
  const pid = tab && tab.dataset.projektId;
  return pid ? gespeicherterProjektordner(pid).catch(() => null) : null;
}

function gespeichertMelden(tab) {
  document.dispatchEvent(new CustomEvent('protokoll-gespeichert', { detail: { tabId: tab.id } }));
}

async function alsHtmlSpeichern() {
  const tab = protokollTabOderHinweis();
  if (!tab) return;
  const inhalt = await protokollInhalt(tab, false);
  const vorschlag = dateinameBauen(tab);
  const start = await projektStartordner(tab);

  // Desktop-Programm: Speichern-Dialog im Protokollordner des Projekts.
  if (istDesktop()) {
    try {
      if (await speichernUnter(vorschlag, start, { text: inhalt }, { name: 'HTML-Protokoll', extensions: ['html'] })) {
        gespeichertMelden(tab);
      }
    } catch (e) {
      alert('Speichern fehlgeschlagen:\n' + (e && e.message ? e.message : e));
    }
    return;
  }

  // Android-App: Android-Speichern-Dialog (Ordner frei wählbar, z. B. Dokumente).
  if (istAndroidApp()) {
    if (await androidSpeichern(vorschlag, 'text/html', inhalt, false)) gespeichertMelden(tab);
    return;
  }

  if (window.showSaveFilePicker) {
    try {
      // Dialog im Protokollordner des gewählten Projekts öffnen. Ohne
      // Projekt merkt sich Chrome den zuletzt genutzten Ordner (id).
      const optionen = {
        suggestedName: vorschlag,
        types: [{ description: 'HTML-Protokoll', accept: { 'text/html': ['.html'] } }],
      };
      if (start) optionen.startIn = start;
      else optionen.id = 'oebb-protokoll';
      const handle = await window.showSaveFilePicker(optionen);
      try {
        const schreibbar = await handle.createWritable();
        await schreibbar.write(inhalt);
        await schreibbar.close();
      } catch (e) {
        // Datei ist dann im Ordner, aber leer (0 KB) – deutlich melden und
        // stattdessen herunterladen, statt still in den Download auszuweichen.
        alert('Speichern in den gewählten Ordner ist fehlgeschlagen' + (e && e.message ? ':\n' + e.message : '.') +
          '\n\nDas Protokoll wird stattdessen in den Download-Ordner geladen – bitte von dort in den Projektordner ' +
          'verschieben und die leere Datei „' + handle.name + '“ löschen.');
        throw e;
      }
      gespeichertMelden(tab);
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return; // Dialog abgebrochen
      // sonst auf Download zurückfallen
    }
  }
  // Fallback (z. B. Firefox): klassischer Download
  const blob = new Blob([inhalt], { type: 'text/html;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = vorschlag;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // Erst später freigeben – sofortiges Freigeben bricht den Download manchmal ab.
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  gespeichertMelden(tab);
}

// Verdrahtet den Werkzeugleisten-Knopf data-aktion="speichern" (index.html).
export function htmlExportInit() {
  document.querySelectorAll('[data-aktion="speichern"]').forEach((btn) => {
    btn.addEventListener('click', alsHtmlSpeichern);
  });
}

// PDF-Dateiname beim Drucken: Chrome schlägt bei "Als PDF speichern" den
// Seitentitel als Dateinamen vor. Direkt vor dem Drucken (Knopf oder Strg+P)
// wird der Titel deshalb auf denselben Namen gesetzt wie bei "Speichern
// unter…" (ohne .html), danach wieder auf den Firmennamen zurückgestellt.
export function druckTitelInit() {
  let vorher = null;
  window.addEventListener('beforeprint', () => {
    const tab = aktiverTab();
    if (!tab || !PROTOKOLL_TABS.includes(tab.id) || vorher !== null) return;
    vorher = document.title;
    // Chrome hält alles nach dem letzten Punkt für die Endung und schneidet
    // es ab ("261103_08.ÖBB_Protokoll_Ort" -> "261103_08.pdf"). Mit ".pdf"
    // am Ende bleibt der ganze Name stehen. Firefox hängt .pdf selbst an.
    const name = dateinameBauen(tab).replace(/\.html$/, '');
    document.title = /firefox/i.test(navigator.userAgent) ? name : name + '.pdf';
  });
  window.addEventListener('afterprint', () => {
    if (vorher !== null) document.title = vorher;
    vorher = null;
  });
}
