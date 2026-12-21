// Kartenreiter: Fachdaten-Ebenen (WMS/WFS) pro Projekt verwalten.
// Standard-Ebenen (db.standardEbenen) stehen in jedem Projekt in der Tabelle
// und lassen sich dort nur an-/ausschalten (p.standardAn); verwaltet werden
// sie unter „⚙ Standard-Ebenen verwalten“.
//   Projekt (oben in der Leiste) -> Link einfügen -> Typ/Ebene prüfen (GetCapabilities)
//   -> Name und Zoomstufe -> übernehmen. Gespeichert in p.ebenen der
//   gemeinsamen Datenbank; angezeigt im Kartenreiter und in den Karten über
//   den Foto-Blöcken der Protokolle (nicht im Übersichtsplan).

import { esc, statusText } from '../core/util.js';
import { grundordnerHolen } from '../core/storage/index.js';
import { dbAendern } from '../core/db.js';
import { dbSetzen, dbHolen, projektAktiv, projektAktivDaten } from '../core/zustand.js';
import {
  ebenenListe, projektEbenen, standardEbenen, dienstAusLink, capabilitiesUrl, ebenenAusCapabilities, STANDARD_MINZOOM,
} from '../domain/fachebenen.js';
import { fachebenenAnwenden, ebenenMeldung, ebenenFarbe, ebenenFelder, projektOrt } from './fachebenen.js';

let karte = null;      // Leaflet-Karte des Reiters
let entwurf = null;    // Ebene, die gerade hinzugefügt wird

export const EBENEN_HTML = `
<h2 class="c-grau">Fachdaten-Ebenen (WMS / WFS)</h2>
<p class="kein-druck eb-kopf">
  <b id="ebProjektName"></b>
  <span id="ebZoom" class="eb-zoom"></span>
</p>
<p class="eb-warn" id="ebOhneOrt" hidden>⚠ Für dieses Projekt ist weder eine Nadel noch eine Fläche hinterlegt – die Karte kann nicht
hinspringen. Im Reiter „Projekte“ beim Projekt auf ✎ klicken und eine Nadel setzen (oder selbst hineinzoomen).</p>
<p class="eb-info">Links aus Geoportalen (z. B. Schutzgebiete, Biotope, Gewässer) einfügen. Eine Ebene erscheint erst ab
ihrer Zoomstufe – auch in den Karten über den Fotos der Protokolle dieses Projekts (nicht im Übersichtsplan).
WFS-Objekte (z. B. Bäume) im Umkreis von 5 km um die Projekt-Nadel werden einmal geladen und dann gemerkt.</p>
<div id="ebListe"></div>
<div class="eb-neu kein-druck">
  <input type="url" id="ebLink" placeholder="WMS- oder WFS-Link einfügen, z. B. den GetCapabilities-Link aus dem Geoportal">
  <button class="ordner-knopf" data-aktion="eb-pruefen">＋ Ebene hinzufügen</button>
</div>
<div id="ebEntwurf"></div>
<details class="kein-druck eb-std"><summary>⚙ Standard-Ebenen verwalten (für alle Projekte)</summary>
  <p class="eb-info">Standard-Ebenen stehen in jedem Projekt in der Tabelle und lassen sich dort nur an- und ausschalten.
  Ob eine Ebene Standard ist, stellst du oben in der Tabelle mit dem Haken „Standard“ ein (Haken weg = wieder nur Ebene
  des gewählten Projekts). Hier: Farbe, Nummern, Zoomstufe für alle Projekte; ✕ löscht sie aus allen Projekten.</p>
  <div id="ebStdListe"></div>
</details>`;

const projekt = projektAktivDaten;

// Eine Tabellenzeile. art: 'eigen' (Ebene des Projekts, alles änderbar),
// 'standard' (Standard-Ebene im Projekt: nur an/aus), 'verwalten'
// (Standard-Ebene unter „Standard-Ebenen verwalten“: alles außer an/aus).
function zeileHtml(e, i, art) {
  const id = esc(e.id);
  const std = art === 'eigen' ? '' : ' data-std';
  const m = ebenenMeldung(e.id);
  const fest = art === 'standard';
  const farbe = e.typ !== 'wfs' ? '<span class="eb-klein">–</span>'
    : fest ? '<span class="eb-farbfeld" style="background:' + ebenenFarbe(i, e) + '"></span>'
      : '<input type="color" class="eb-farbwahl" value="' + ebenenFarbe(i, e) + '" data-eb-farbe="' + id + '"' + std + ' title="Farbe ändern">';
  const nummer = e.typ !== 'wfs' ? '<span class="eb-klein">–</span>'
    : fest ? '<span class="eb-klein">' + esc(e.nummer || '–') + '</span>' : nummernWahl(e, std);
  const zoom = fest ? Number(e.minZoom)
    : '<input type="number" min="5" max="19" value="' + Number(e.minZoom) + '" data-eb-zoom="' + id + '"' + std + ' style="width:56px">';
  const knoepfe = art === 'standard' ? ''
    : '<button class="vt-weg" data-aktion="eb-weg" data-id="' + id + '"' + std + ' title="Ebene entfernen">✕</button>';
  // Haken „Standard“: an = für alle Projekte, aus = nur dieses Projekt.
  const standardHaken = art === 'verwalten' ? ''
    : '<td class="mitte"><input type="checkbox" data-eb-standard="' + id + '"' + (fest ? ' checked' : '') +
      ' title="Standard-Ebene: steht in allen Projekten in der Tabelle"></td>';
  return '<tr' + (fest ? ' class="eb-standard"' : '') + '>' +
    (art === 'verwalten' ? '' : '<td class="mitte"><input type="checkbox" data-eb-an="' + id + '"' + std + (e.an ? ' checked' : '') + '></td>') +
    '<td class="mitte">' + farbe + '</td>' +
    '<td>' + esc(e.name) + (fest ? ' <span class="eb-stern" title="Standard-Ebene (für alle Projekte)">★ Standard</span>' : '') +
    '<div class="eb-klein">' + esc(e.layer) + ' · ' + esc(new URL(e.url).host) + '</div>' +
    (m && art !== 'verwalten' ? '<div class="eb-warn">' + (m.startsWith('⏳') ? '' : '⚠ ') + esc(m) + '</div>' : '') +
    (art === 'verwalten' ? '' : '<div class="eb-warn" data-eb-minzoom="' + Number(e.minZoom) + '"' + (e.an ? '' : ' data-aus') + '></div>') + '</td>' +
    '<td>' + e.typ.toUpperCase() + '</td>' +
    '<td>' + nummer + '</td>' +
    '<td>' + zoom + '</td>' +
    standardHaken +
    '<td class="kein-druck mitte" style="white-space:nowrap">' + knoepfe + '</td></tr>';
}

const KOPF = '<th>Farbe</th><th>Ebene</th><th>Typ</th><th>Nummern aus</th><th>ab Zoom</th>';
const ENDE = '<th class="kein-druck"></th></tr>';

function listeZeigen() {
  standardListeZeigen();
  const ziel = document.getElementById('ebListe');
  if (!ziel) return;
  const p = projekt();
  const kopf = document.getElementById('ebProjektName');
  if (kopf) kopf.textContent = p ? 'Projekt: ' + (p.name || '') : '';
  const ohneOrt = document.getElementById('ebOhneOrt');
  if (ohneOrt) ohneOrt.hidden = !p || !!projektOrt(p);
  if (!p) { ziel.innerHTML = '<p style="color:#777">Zuerst oben in der Leiste ein Projekt wählen.</p>'; return; }
  const ebenen = projektEbenen(p, dbHolen());
  if (!ebenen.length) { ziel.innerHTML = '<p style="color:#777">Für dieses Projekt sind noch keine Ebenen hinterlegt.</p>'; return; }
  ziel.innerHTML = '<table class="uebersicht eb-tabelle"><tr><th>an</th>' + KOPF +
    '<th title="Standard-Ebene für alle Projekte">Standard</th>' + ENDE +
    ebenen.map((e, i) => zeileHtml(e, i, e.standard ? 'standard' : 'eigen')).join('') + '</table>';
  zoomHinweise();
}

function standardListeZeigen() {
  const ziel = document.getElementById('ebStdListe');
  if (!ziel) return;
  const liste = standardEbenen(dbHolen());
  ziel.innerHTML = liste.length
    ? '<table class="uebersicht eb-tabelle"><tr>' + KOPF + ENDE + liste.map((e, i) => zeileHtml(e, i, 'verwalten')).join('') + '</table>'
    : '<p style="color:#777">Noch keine Standard-Ebenen.</p>';
}

// Ebenen laden erst ab ihrer Zoomstufe – sonst sieht man nichts und weiß
// nicht, warum. Deshalb je Ebene ein Hinweis, solange die Karte zu weit
// draußen ist, mit Knopf zum Hineinzoomen.
function zoomHinweise() {
  const z = karte ? karte.getZoom() : null;
  document.querySelectorAll('#ebListe [data-eb-minzoom]').forEach((el) => {
    const min = Number(el.dataset.ebMinzoom);
    const zuWeit = z != null && z < min && !('aus' in el.dataset);
    el.innerHTML = zuWeit
      ? 'Erscheint erst ab Zoom ' + min + ' (Karte jetzt: ' + z + ') – ' +
        '<button type="button" class="eb-hinein" data-aktion="eb-hinein">🔍 zum Projekt heranzoomen</button>'
      : '';
  });
}

// Auswahl, welches Attribut als Nummer neben die Objekte geschrieben wird.
function nummernWahl(e, std) {
  const namen = ebenenFelder(e.id).slice();
  if (e.nummer && !namen.includes(e.nummer)) namen.unshift(e.nummer);
  if (!namen.length) return '<span class="eb-klein">erscheint, sobald Objekte geladen sind</span>';
  return '<select data-eb-nummer="' + esc(e.id) + '"' + (std || '') + '><option value="">– keine –</option>' +
    namen.map((n) => '<option value="' + esc(n) + '"' + (n === e.nummer ? ' selected' : '') + '>' + esc(n) + '</option>').join('') + '</select>';
}

function anwenden() {
  if (karte) fachebenenAnwenden(karte, projekt());
}

// Karte auf das gewählte Projekt zoomen – nah genug, dass die eingeschalteten
// Ebenen erscheinen: Passt das ganze Projekt (z. B. mehrere Straßen) nur
// weiter draußen ins Bild, wird auf die Nadel bzw. die Mitte herangezoomt.
function zumProjekt() {
  const p = projekt();
  if (!karte || !p) return;
  const ort = projektOrt(p);
  if (!ort) return;
  karte.fitBounds(ort.grenzen, { padding: [40, 40], maxZoom: STANDARD_MINZOOM, animate: false });
  const an = projektEbenen(p, dbHolen()).filter((e) => e.an);
  const noetig = an.length ? Math.min(...an.map((e) => Number(e.minZoom) || STANDARD_MINZOOM)) : 0;
  if (karte.getZoom() < noetig) karte.setView(ort.mitte, noetig, { animate: false });
}

// Änderung in die gemeinsame Datenbank schreiben, dann Liste und Karte auffrischen.
async function dbAendernUndZeigen(fn) {
  const ordner = await grundordnerHolen(true);
  if (!ordner) { statusText('Bitte zuerst den Grundordner festlegen.'); return; }
  const db = await dbAendern(ordner, fn);
  dbSetzen(db);
  listeZeigen();
  anwenden();
}

// Eigene Ebenen des gewählten Projekts ändern.
function speichern(aenderung) {
  const pid = projektAktiv();
  if (!pid) return Promise.resolve();
  return dbAendernUndZeigen((db) => {
    const p = db.projekte[pid];
    if (!p) return;
    p.ebenen = Array.isArray(p.ebenen) ? p.ebenen : [];
    aenderung(p.ebenen);
  });
}

// Standard-Ebenen (für alle Projekte) ändern.
function standardSpeichern(aenderung) {
  return dbAendernUndZeigen((db) => {
    db.standardEbenen = Array.isArray(db.standardEbenen) ? db.standardEbenen : [];
    aenderung(db.standardEbenen, db);
  });
}

// Eine Ebene (eigene oder Standard) ändern.
function ebeneAendern(id, std, fn) {
  const aendern = (l) => { const x = l.find((e2) => e2.id === id); if (x) fn(x); };
  return std ? standardSpeichern(aendern) : speichern(aendern);
}

// Standard-Ebene im gewählten Projekt an-/ausschalten.
function standardAnSetzen(id, an) {
  const pid = projektAktiv();
  if (!pid) return;
  dbAendernUndZeigen((db) => {
    const p = db.projekte[pid];
    if (!p) return;
    p.standardAn = p.standardAn || {};
    p.standardAn[id] = an;
  });
}

// Haken „Standard“ gesetzt: eigene Ebene des Projekts zur Standard-Ebene machen (bleibt hier eingeschaltet).
function zumStandard(id) {
  const pid = projektAktiv();
  const e = ebenenListe(projekt()).find((x) => x.id === id);
  if (!pid || !e || !confirm('„' + e.name + '“ als Standard-Ebene für ALLE Projekte übernehmen?\n\n' +
    'Sie steht dann in jedem Projekt in der Tabelle (zunächst ausgeschaltet) und lässt sich dort an- und ausschalten.')) { listeZeigen(); return; }
  standardSpeichern((liste, db) => {
    const p = db.projekte[pid];
    if (!p || !Array.isArray(p.ebenen)) return;
    const i = p.ebenen.findIndex((x) => x.id === id);
    if (i < 0) return;
    const [ebene] = p.ebenen.splice(i, 1);
    p.standardAn = p.standardAn || {};
    p.standardAn[id] = !!ebene.an;
    delete ebene.an;
    liste.push(ebene);
  });
}

// Haken „Standard“ weg: Standard-Ebene wieder zur eigenen Ebene des gewählten Projekts
// machen (an/aus wie bisher dort); aus den anderen Projekten verschwindet sie.
function standardZurueck(id) {
  const pid = projektAktiv();
  const e = standardEbenen(dbHolen()).find((x) => x.id === id);
  if (!e || !pid) return;
  const name = projekt() ? projekt().name : '';
  if (!confirm('„' + e.name + '“ ist dann keine Standard-Ebene mehr, sondern nur noch eine Ebene von „' + name + '“.\n' +
    'In den anderen Projekten verschwindet sie aus der Tabelle.')) { listeZeigen(); return; }
  standardSpeichern((liste, db) => {
    const i = liste.findIndex((x) => x.id === id);
    const p = db.projekte[pid];
    if (i < 0 || !p) return;
    const [ebene] = liste.splice(i, 1);
    ebene.an = !!(p.standardAn && p.standardAn[id]);
    p.ebenen = Array.isArray(p.ebenen) ? p.ebenen : [];
    p.ebenen.push(ebene);
    Object.values(db.projekte).forEach((q) => { if (q && q.standardAn) delete q.standardAn[id]; });
  });
}

// Standard-Ebene ganz entfernen (aus allen Projekten).
function standardEntfernen(id) {
  const e = standardEbenen(dbHolen()).find((x) => x.id === id);
  if (!e || !confirm('Standard-Ebene „' + e.name + '“ aus ALLEN Projekten entfernen?')) return;
  standardSpeichern((liste, db) => {
    const i = liste.findIndex((x) => x.id === id);
    if (i >= 0) liste.splice(i, 1);
    Object.values(db.projekte).forEach((p) => { if (p && p.standardAn) delete p.standardAn[id]; });
  });
}

// ---------- Neue Ebene: prüfen und übernehmen ----------

function entwurfZeigen(meldung) {
  const ziel = document.getElementById('ebEntwurf');
  if (!entwurf) { ziel.innerHTML = ''; return; }
  const ebeneFeld = entwurf.auswahl && entwurf.auswahl.length
    ? '<select id="ebEbene">' + entwurf.auswahl.map((a) => '<option value="' + esc(a.name) + '"' + (a.name === entwurf.layer ? ' selected' : '') + '>' +
        esc(a.titel ? a.titel + ' (' + a.name + ')' : a.name) + '</option>').join('') + '</select>'
    : '<input type="text" id="ebEbene" value="' + esc(entwurf.layer || '') + '" placeholder="Ebenenname (z. B. aus dem Geoportal)">';
  ziel.innerHTML = '<div class="eb-entwurf">' +
    (meldung ? '<div class="eb-warn">' + esc(meldung) + '</div>' : '') +
    '<label>Typ <select id="ebTyp"><option value="wms"' + (entwurf.typ === 'wms' ? ' selected' : '') + '>WMS (Kartenbild)</option>' +
    '<option value="wfs"' + (entwurf.typ === 'wfs' ? ' selected' : '') + '>WFS (Objekte)</option></select></label>' +
    '<label>Ebene ' + ebeneFeld + '</label>' +
    '<label>Name <input type="text" id="ebName" value="' + esc(entwurf.name || '') + '" placeholder="z. B. Naturschutzgebiete"></label>' +
    '<label>ab Zoom <input type="number" id="ebMinZoom" min="5" max="19" value="' + STANDARD_MINZOOM + '" style="width:56px"></label>' +
    '<label title="Steht dann in jedem Projekt in der Tabelle"><input type="checkbox" id="ebAlsStandard"> als Standard-Ebene für alle Projekte</label>' +
    '<button class="ordner-knopf" data-aktion="eb-uebernehmen">✔ Übernehmen</button>' +
    '<button class="ordner-knopf" data-aktion="eb-abbrechen">Abbrechen</button></div>';
}

async function capabilitiesLaden() {
  entwurf.auswahl = null;
  if (!entwurf.typ) { entwurfZeigen('Typ bitte wählen – aus dem Link nicht erkennbar.'); return; }
  entwurfZeigen('Dienst wird abgefragt …');
  try {
    const antwort = await fetch(capabilitiesUrl(entwurf));
    const liste = ebenenAusCapabilities(await antwort.text(), entwurf.typ, new DOMParser());
    if (!liste.length) throw new Error('leer');
    // Ebene aus dem eingefügten Link, die der Dienst nicht auflistet, trotzdem anbieten.
    if (entwurf.layer && !liste.some((a) => a.name === entwurf.layer)) liste.unshift({ name: entwurf.layer, titel: '' });
    entwurf.auswahl = liste;
    if (!entwurf.layer) entwurf.layer = liste[0].name;
    const treffer = liste.find((a) => a.name === entwurf.layer);
    if (!entwurf.name) entwurf.name = (treffer && treffer.titel) || entwurf.layer;
    entwurfZeigen('');
  } catch {
    entwurfZeigen('Der Dienst lässt sich von hier nicht abfragen (oder der Typ passt nicht). Den Ebenennamen bitte von Hand eintragen.');
  }
}

async function pruefen() {
  if (!projekt()) { alert('Bitte zuerst oben ein Projekt wählen.'); return; }
  const link = document.getElementById('ebLink').value;
  const d = dienstAusLink(link);
  if (d.fehler) { alert(d.fehler); return; }
  entwurf = { ...d, name: '' };
  await capabilitiesLaden();
}

async function uebernehmen() {
  const ebene = document.getElementById('ebEbene').value.trim();
  if (!ebene) { alert('Bitte eine Ebene wählen oder eintragen.'); return; }
  const neu = {
    id: 'e' + Date.now(),
    name: document.getElementById('ebName').value.trim() || ebene,
    typ: document.getElementById('ebTyp').value,
    url: entwurf.url,
    layer: ebene,
    minZoom: Math.min(19, Math.max(5, parseInt(document.getElementById('ebMinZoom').value, 10) || STANDARD_MINZOOM)),
    an: true,
  };
  const alsStandard = document.getElementById('ebAlsStandard').checked;
  entwurf = null;
  entwurfZeigen();
  document.getElementById('ebLink').value = '';
  if (alsStandard) {
    const pid = projektAktiv();
    delete neu.an;
    await standardSpeichern((liste, db) => {
      liste.push(neu);
      const p = db.projekte[pid];
      if (p) { p.standardAn = p.standardAn || {}; p.standardAn[neu.id] = true; } // hier gleich an
    });
  } else {
    await speichern((liste) => liste.push(neu));
  }
  zumProjekt();
}

// ---------- Anbindung an den Kartenreiter ----------

// Nach dem Laden der Datenbank (Reiter geöffnet, Aktualisieren) und beim
// Projektwechsel oben: Liste, Ebenen und Ausschnitt zum gewählten Projekt.
export function ebenenProjektZeigen() {
  listeZeigen();
  anwenden();
  zumProjekt();
}

export function ebenenverwaltungInit(section, leafletKarte) {
  karte = leafletKarte;
  const zoomAnzeige = () => {
    const el = document.getElementById('ebZoom');
    if (el && karte) el.textContent = 'aktuelle Zoomstufe: ' + karte.getZoom();
    zoomHinweise();
  };
  karte.on('zoomend', zoomAnzeige);
  zoomAnzeige();

  section.addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'ebTyp' && entwurf) { entwurf.typ = t.value; entwurf.layer = ''; entwurf.name = ''; capabilitiesLaden(); }
    if (t.id === 'ebEbene' && entwurf && entwurf.auswahl) {
      const a = entwurf.auswahl.find((x) => x.name === t.value);
      const name = document.getElementById('ebName');
      if (a && name) name.value = a.titel || a.name;
    }
    const std = 'std' in t.dataset; // Standard-Ebene (für alle Projekte)
    if (t.dataset.ebStandard) { if (t.checked) zumStandard(t.dataset.ebStandard); else standardZurueck(t.dataset.ebStandard); }
    if (t.dataset.ebAn) {
      const id = t.dataset.ebAn; const an = t.checked;
      if (std) standardAnSetzen(id, an); else ebeneAendern(id, false, (x) => { x.an = an; });
    }
    if (t.dataset.ebFarbe) {
      const f = /^#[0-9a-f]{6}$/i.test(t.value) ? t.value : '';
      ebeneAendern(t.dataset.ebFarbe, std, (x) => { x.farbe = f; });
    }
    if (t.dataset.ebNummer !== undefined) {
      const n = t.value;
      ebeneAendern(t.dataset.ebNummer, std, (x) => { if (n) x.nummer = n; else delete x.nummer; });
    }
    if (t.dataset.ebZoom) {
      const z = Math.min(19, Math.max(5, parseInt(t.value, 10) || STANDARD_MINZOOM));
      ebeneAendern(t.dataset.ebZoom, std, (x) => { x.minZoom = z; });
    }
  });
  section.addEventListener('click', (e) => {
    const b = e.target.closest('[data-aktion]');
    if (!b) return;
    if (b.dataset.aktion === 'eb-pruefen') pruefen();
    if (b.dataset.aktion === 'eb-hinein') zumProjekt();
    if (b.dataset.aktion === 'eb-uebernehmen') uebernehmen();
    if (b.dataset.aktion === 'eb-abbrechen') { entwurf = null; entwurfZeigen(); }
    if (b.dataset.aktion === 'eb-weg') {
      const id = b.dataset.id;
      if ('std' in b.dataset) standardEntfernen(id);
      else if (confirm('Diese Ebene aus dem Projekt entfernen?')) speichern((l) => { const i = l.findIndex((x) => x.id === id); if (i >= 0) l.splice(i, 1); });
    }
  });
  section.addEventListener('keydown', (e) => {
    if (e.target.id === 'ebLink' && e.key === 'Enter') { e.preventDefault(); pruefen(); }
  });
  document.addEventListener('fachebenen-meldung', listeZeigen);
  // Unsichtbare Karte nicht verschieben – beim Öffnen des Reiters kommt das ohnehin.
  document.addEventListener('projekt-gewechselt', () => { if (section.classList.contains('aktiv')) ebenenProjektZeigen(); });
}
