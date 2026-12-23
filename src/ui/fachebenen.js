// Fachdaten-Ebenen (WMS/WFS) auf Leaflet-Karten zeigen.
//
// fachebenenAnwenden(karte, projekt) setzt die eingeschalteten Ebenen eines
// Projekts auf eine Karte (vorherige werden entfernt). Jede Ebene erscheint
// erst ab ihrer Zoomstufe (minZoom), damit die Dienste nicht riesige
// Ausschnitte laden müssen.
//  - WMS: fertige Bildkacheln vom Dienst (L.tileLayer.wms).
//  - WFS: Objekte als GeoJSON nur für den sichtbaren Ausschnitt (+ Rand);
//    geladene Ausschnitte werden gemerkt und wiederverwendet.
//
// Druck: Damit ui/kartenbild.js die WMS-Bilder ins Druckbild zeichnen darf,
// werden sie zuerst mit CORS-Freigabe angefragt. Erlaubt der Dienst das
// nicht, lädt die Ebene ohne – die Karte wird dann "live" gedruckt.

import L from 'leaflet';
import {
  getFeatureUrl, GEOJSON_FORMATE, achsenPruefen, projektEbenen, WFS_SEITE, WFS_HOECHSTENS,
} from '../domain/fachebenen.js';
import { druckbildPlanen } from './kartenbild.js';
import { esc } from '../core/util.js';
import { beschriftungPlatzieren } from '../domain/beschriftung.js';
import { dbHolen } from '../core/zustand.js';

const FARBEN = ['#7b2cbf', '#e76f00', '#00897b', '#c2185b', '#5d4037', '#1565c0'];
const ohneCors = new Set();            // WMS-Adressen ohne CORS-Freigabe
const wfsFormat = new Map();           // WFS-Adresse -> funktionierendes Ausgabeformat
const zustand = new WeakMap();         // karte -> { gruppe, p, schluessel }
const meldungen = new Map();           // ebene.id -> letzte Meldung (Fehler, „⏳ Lädt …“)
const felder = new Map();              // ebene.id -> Attributnamen (für die Nummerierung)
const MAX_NUMMERN = 600;               // mehr Beschriftungen im Ausschnitt werden unleserlich

// Attributnamen der WFS-Objekte (sobald einmal geladen).
export function ebenenFelder(id) {
  return felder.get(id) || [];
}

export function ebenenMeldung(id) {
  return meldungen.get(id) || '';
}

function melden(id, text) {
  if ((meldungen.get(id) || '') === (text || '')) return; // nichts Neues
  if (text) meldungen.set(id, text); else meldungen.delete(id);
  document.dispatchEvent(new CustomEvent('fachebenen-meldung', { detail: { id, text } }));
}

// „⏳ Lädt …“ wieder wegnehmen (andere Meldungen bleiben stehen).
function ladenFertig(id) {
  if (ebenenMeldung(id).startsWith('⏳')) melden(id, '');
}

function wmsEbene(karte, e) {
  const optionen = {
    layers: e.layer,
    format: 'image/png',
    transparent: true,
    minZoom: e.minZoom,
    maxZoom: 19,
    opacity: 0.85,
    attribution: e.name,
  };
  if (!ohneCors.has(e.url)) optionen.crossOrigin = 'anonymous';
  const ebene = L.tileLayer.wms(e.url, optionen);
  let fehler = 0;
  ebene.on('tileerror', () => {
    fehler++;
    if (fehler !== 3) return;
    if (!ohneCors.has(e.url)) {
      // Mehrere Kacheln mit CORS gescheitert -> ohne Freigabe neu laden.
      ohneCors.add(e.url);
      const z = zustand.get(karte);
      if (z) fachebenenAnwenden(karte, z.p);
    } else {
      melden(e.id, 'Kacheln konnten nicht geladen werden – Link oder Ebenenname prüfen.');
    }
  });
  ebene.on('load', () => { if (fehler < 3) melden(e.id, ''); druckbildPlanen(karte); });
  return ebene;
}

// ---------- WFS: Objekte holen ----------

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// Höchstens 2 Anfragen gleichzeitig je Dienst – manche Dienste (z. B. der
// Berliner Baumbestand) verlieren sonst Anfragen.
const GLEICHZEITIG = 2;
const warteschlangen = new Map(); // Host -> { laufend, wartend: [] }
async function inReihe(url, fn) {
  const host = new URL(url).host;
  let w = warteschlangen.get(host);
  if (!w) { w = { laufend: 0, wartend: [] }; warteschlangen.set(host, w); }
  if (w.laufend >= GLEICHZEITIG) await new Promise((r) => w.wartend.push(r));
  w.laufend++;
  try {
    return await fn();
  } finally {
    w.laufend--;
    const naechster = w.wartend.shift();
    if (naechster) naechster();
  }
}

const abgebrochen = () => { const f = new Error('abgebrochen'); f.abgebrochen = true; return f; };

// Eine Seite als JSON holen. Netzfehler (Dienst überlastet, Verbindung weg)
// zweimal wiederholen. signal: Abbruch, wenn die Karte inzwischen woanders ist.
async function jsonHolen(url, signal) {
  for (let versuch = 0; ; versuch++) {
    if (signal && signal.aborted) throw abgebrochen();
    let antwort;
    try {
      antwort = await inReihe(url, () => {
        if (signal && signal.aborted) throw abgebrochen();
        return fetch(url, { signal });
      });
    } catch (err) {
      if (err.abgebrochen || (signal && signal.aborted)) throw abgebrochen();
      if (versuch < 2) { await pause(1500 * (versuch + 1)); continue; }
      const f = new Error('netz');
      f.netz = true;
      throw f;
    }
    const text = await antwort.text();
    try {
      return JSON.parse(text);
    } catch {
      throw new Error('kein GeoJSON');
    }
  }
}

function fehlerText(err) {
  return err && err.netz
    ? 'Der Dienst antwortet nicht oder erlaubt keinen Zugriff von dieser Seite (CORS) – später „🔄 Aktualisieren“ versuchen.'
    : 'Der Dienst liefert kein GeoJSON (nur GML) – als WMS-Link versuchen.';
}

// Alle Objekte in einem Rechteck (WGS84) seitenweise holen, höchstens
// `hoechstens`. Ergebnis: FeatureCollection, .voll = Obergrenze erreicht.
async function objekteHolen(e, grenzen, hoechstens, signal) {
  const formate = wfsFormat.has(e.url) ? [wfsFormat.get(e.url)] : GEOJSON_FORMATE;
  let letzterFehler = null;
  for (const format of formate) {
    try {
      const features = [];
      let start = 0;
      let ersteId = null;
      for (;;) {
        const daten = await jsonHolen(getFeatureUrl(e, grenzen, format, start), signal);
        if (!daten || !Array.isArray(daten.features)) throw new Error('kein GeoJSON');
        wfsFormat.set(e.url, format);
        const n = daten.features.length;
        // Dienst ignoriert das Blättern (liefert dieselbe Seite)? Dann abbrechen.
        const id = n ? JSON.stringify(daten.features[0].id || daten.features[0].geometry) : null;
        if (start > 0 && id === ersteId) break;
        if (start === 0) ersteId = id;
        features.push(...achsenPruefen(daten).features);
        start += n;
        if (n < WFS_SEITE || start >= hoechstens) break;
      }
      return { type: 'FeatureCollection', features, voll: start >= hoechstens };
    } catch (err) {
      letzterFehler = err;
      if (err.netz || err.abgebrochen) break; // andere Formate helfen da nicht
    }
  }
  throw letzterFehler;
}

// ---------- WFS: geladene Ausschnitte merken ----------
// Die Fotokarten zeigen immer denselben Ausschnitt, die Projektkarte meist
// ähnliche – schon geladene Bereiche werden deshalb wiederverwendet (auch
// von anderen Karten, z. B. beim Druck). Geladen wird etwas mehr als sichtbar,
// damit kleines Verschieben keine neue Anfrage braucht.
const gemerkt = new Map();  // Dienst|Ebene -> [{ grenzen, daten }] (neueste zuerst)
const MERKEN_HOECHSTENS = 40;

function ausSpeicher(e, b) {
  const liste = gemerkt.get(e.url + '|' + e.layer) || [];
  const t = liste.find((x) => x.grenzen.contains(b));
  return t ? t.daten : null;
}

function merken(e, grenzen, daten) {
  if (daten.voll) return; // abgeschnitten – taugt nicht für kleinere Ausschnitte
  const k = e.url + '|' + e.layer;
  const liste = gemerkt.get(k) || [];
  liste.unshift({ grenzen, daten });
  liste.length = Math.min(liste.length, MERKEN_HOECHSTENS);
  gemerkt.set(k, liste);
}

// Nur die Objekte im (etwas vergrößerten) Ausschnitt zeigen – das hält auch
// kleine Fotokarten flott, auch wenn der gemerkte Bereich viel größer ist.
function imAusschnitt(daten, b) {
  const erste = (c) => (typeof c[0] === 'number' ? c : erste(c[0]));
  return {
    type: 'FeatureCollection',
    features: daten.features.filter((f) => {
      if (!f.geometry || !f.geometry.coordinates) return false;
      const c = erste(f.geometry.coordinates);
      return b.contains([c[1], c[0]]);
    }),
  };
}

function wfsEbene(karte, e, farbe) {
  // Canvas statt SVG: zeichnet auch tausende Objekte (z. B. Baumkataster)
  // flüssig. ui/kartenbild.js übernimmt das Canvas ins Druckbild.
  const renderer = L.canvas({ padding: 0.2 });
  const gruppe = L.geoJSON(null, {
    renderer,
    style: { color: farbe, weight: 2, fillColor: farbe, fillOpacity: 0.12 },
    pointToLayer: (_, ll) => L.circleMarker(ll, { renderer, radius: 4, color: farbe, weight: 1.5, fillOpacity: 0.45 }),
    onEachFeature: (f, l) => {
      const p = f.properties || {};
      const text = Object.keys(p).slice(0, 6).map((k) => k + ': ' + p[k]).join('\n');
      if (text) l.bindTooltip(text.replace(/[<>&]/g, ''), { sticky: true });
    },
  });
  // Nummern (Wert eines gewählten Attributs) als kleine Schilder neben den
  // Objekten. Als Marker, damit ui/kartenbild.js sie mitdruckt.
  const beschriftung = L.layerGroup();
  const ebene = L.layerGroup([gruppe, beschriftung]);
  // Nummern dicht stehender Objekte so setzen, dass sie sich nicht
  // überdecken (domain/beschriftung.js): daneben, abgerückt mit Linie oder
  // zusammengefasst („54–58“). Bei jedem Verschieben/Zoomen neu berechnet.
  function nummernZeigen() {
    beschriftung.clearLayers();
    if (!e.nummer) return '';
    const b = karte.getBounds();
    const punkte = [];
    gruppe.eachLayer((l) => {
      const p = l.feature && l.feature.properties;
      const v = p ? p[e.nummer] : null;
      if (v == null || v === '') return;
      const ll = l.getLatLng ? l.getLatLng() : l.getBounds().getCenter();
      if (!b.contains(ll)) return;
      const px = karte.latLngToContainerPoint(ll);
      punkte.push({ x: px.x, y: px.y, text: String(v).slice(0, 14), ll });
    });
    if (punkte.length > MAX_NUMMERN) return 'Für die Nummern weiter hineinzoomen (' + punkte.length.toLocaleString('de-DE') + ' Objekte im Ausschnitt).';
    const groesse = karte.getSize();
    const breite = (t) => Math.round(8 + t.length * 6.2);
    beschriftungPlatzieren(punkte, { w: groesse.x, h: groesse.y }, breite, 14).forEach((s) => {
      const p = punkte[s.punkt];
      if (s.linie) {
        L.polyline([p.ll, karte.containerPointToLatLng([s.linie[2], s.linie[3]])],
          { renderer, color: farbe, weight: 1, opacity: 0.9, interactive: false }).addTo(beschriftung);
      }
      const m = L.marker(p.ll, {
        icon: L.divIcon({ className: 'eb-nummer', html: esc(s.text), iconSize: [s.w, s.h], iconAnchor: [p.x - s.x, p.y - s.y] }),
        interactive: false,
        keyboard: false,
      });
      m.on('add', () => { const el = m.getElement(); if (el) el.style.borderColor = farbe; });
      m.addTo(beschriftung);
    });
    return '';
  }

  function zeigen(daten) {
    gruppe.clearLayers();
    const f0 = daten.features[0];
    const namen = f0 ? Object.keys(f0.properties || {}) : [];
    if (namen.length && JSON.stringify(namen) !== JSON.stringify(felder.get(e.id) || [])) {
      felder.set(e.id, namen);
      document.dispatchEvent(new CustomEvent('fachebenen-meldung', { detail: { id: e.id, felder: namen } }));
    }
    gruppe.addData(daten);
  }

  let anfrage = 0;
  let timer = null;
  let laufend = null; // AbortController der laufenden Anfrage

  async function laden() {
    if (!karte._loaded) return;
    const nr = ++anfrage;
    if (laufend) laufend.abort(); // Karte ist woanders – alte Anfrage verwerfen
    laufend = null;
    if (karte.getZoom() < e.minZoom) {
      gruppe.clearLayers(); beschriftung.clearLayers();
      ladenFertig(e.id);
      return;
    }
    const b = karte.getBounds();
    let daten = ausSpeicher(e, b);
    if (daten) {
      daten = imAusschnitt(daten, b.pad(0.5));
      ladenFertig(e.id); // von einer eben abgebrochenen Anfrage
    } else {
      // Bisherige Objekte bleiben stehen, bis die neuen da sind.
      const weit = b.pad(0.25);
      const g = { sued: weit.getSouth(), west: weit.getWest(), nord: weit.getNorth(), ost: weit.getEast() };
      melden(e.id, '⏳ Lädt Objekte im Kartenausschnitt …');
      const ctrl = new AbortController();
      laufend = ctrl;
      try {
        daten = await objekteHolen(e, g, WFS_HOECHSTENS, ctrl.signal);
      } catch (err) {
        if (err.abgebrochen || nr !== anfrage) return;
        melden(e.id, fehlerText(err));
        return;
      } finally {
        if (laufend === ctrl) laufend = null;
      }
      if (nr !== anfrage) return; // inzwischen neuer Ausschnitt
      merken(e, weit, daten);
      melden(e.id, daten.voll ? 'Sehr viele Objekte – im Ausschnitt werden höchstens ' +
        WFS_HOECHSTENS.toLocaleString('de-DE') + ' gezeigt. Weiter hineinzoomen.' : '');
    }
    zeigen(daten);
    const hinweis = nummernZeigen();
    if (hinweis) melden(e.id, hinweis);
    else if (ebenenMeldung(e.id).startsWith('Für die Nummern')) melden(e.id, '');
    druckbildPlanen(karte);
  }
  const planen = () => { clearTimeout(timer); timer = setTimeout(laden, 350); };
  ebene.on('add', () => { karte.on('moveend', planen); planen(); });
  ebene.on('remove', () => {
    karte.off('moveend', planen); clearTimeout(timer);
    anfrage++; // laufende Anfrage verwerfen
    if (laufend) { laufend.abort(); laufend = null; ladenFertig(e.id); }
    // Der Canvas-Renderer bleibt sonst als leere Fläche auf der Karte liegen.
    if (karte.hasLayer(renderer)) karte.removeLayer(renderer);
  });
  return ebene;
}

// Nadel bzw. Mitte der Flächen eines Projekts (für „zum Projekt zoomen“).
// null, wenn nichts davon da ist.
export function projektOrt(p) {
  if (!p) return null;
  const punkte = [];
  if (p.lat != null && p.lng != null) punkte.push([p.lat, p.lng]);
  (p.flaechen || []).forEach((f) => {
    const b = L.geoJSON(f.geojson).getBounds();
    if (b && b.isValid()) punkte.push([b.getSouth(), b.getWest()], [b.getNorth(), b.getEast()]);
  });
  if (!punkte.length) return null;
  const grenzen = L.latLngBounds(punkte);
  return { grenzen, mitte: p.lat != null && p.lng != null ? L.latLng(p.lat, p.lng) : grenzen.getCenter() };
}

// Ebenen eines Projekts auf die Karte setzen; nur eingeschaltete.
// p = Projekt (Standard- und eigene Ebenen).
export function fachebenenAnwenden(karte, p) {
  const ebenen = projektEbenen(p, dbHolen());
  let z = zustand.get(karte);
  if (!z) {
    z = { gruppe: L.layerGroup().addTo(karte) };
    zustand.set(karte, z);
  }
  // Unverändert? Dann nichts neu laden (sonst flackert es bei jedem Foto).
  const schluessel = JSON.stringify(ebenen.filter((e) => e.an)) + '|' + [...ohneCors].join(',');
  if (z.schluessel === schluessel) return;
  z.schluessel = schluessel;
  z.gruppe.clearLayers();
  z.p = p;
  ebenen.forEach((e, i) => {
    if (!e.an || !e.url || !e.layer) return;
    const layer = e.typ === 'wfs' ? wfsEbene(karte, e, ebenenFarbe(i, e)) : wmsEbene(karte, e);
    layer.addTo(z.gruppe);
  });
}

// Eigene Farbe der Ebene (e.farbe) oder eine aus der Standardreihe.
export function ebenenFarbe(i, e) {
  if (e && /^#[0-9a-f]{6}$/i.test(e.farbe || '')) return e.farbe;
  return FARBEN[i % FARBEN.length];
}
