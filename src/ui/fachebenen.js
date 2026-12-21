// Fachdaten-Ebenen (WMS/WFS) auf Leaflet-Karten zeigen.
//
// fachebenenAnwenden(karte, ebenen) setzt die eingeschalteten Ebenen eines
// Projekts auf eine Karte (vorherige werden entfernt). Jede Ebene erscheint
// erst ab ihrer Zoomstufe (minZoom), damit die Dienste nicht riesige
// Ausschnitte laden müssen.
//  - WMS: fertige Bildkacheln vom Dienst (L.tileLayer.wms).
//  - WFS: Objekte als GeoJSON – im Umkreis der Projekt-Nadel einmal geladen
//    und gemerkt, außerhalb davon für den sichtbaren Ausschnitt.
//
// Druck: Damit ui/kartenbild.js die WMS-Bilder ins Druckbild zeichnen darf,
// werden sie zuerst mit CORS-Freigabe angefragt. Erlaubt der Dienst das
// nicht, lädt die Ebene ohne – die Karte wird dann "live" gedruckt.

import L from 'leaflet';
import {
  getFeatureUrl, GEOJSON_FORMATE, achsenPruefen, projektEbenen, WFS_SEITE, WFS_HOECHSTENS, UMKREIS_KM, UMKREIS_HOECHSTENS,
} from '../domain/fachebenen.js';
import { druckbildPlanen } from './kartenbild.js';
import { esc } from '../core/util.js';
import { dbHolen } from '../core/zustand.js';

const FARBEN = ['#7b2cbf', '#e76f00', '#00897b', '#c2185b', '#5d4037', '#1565c0'];
const ohneCors = new Set();            // WMS-Adressen ohne CORS-Freigabe
const wfsFormat = new Map();           // WFS-Adresse -> funktionierendes Ausgabeformat
const zustand = new WeakMap();         // karte -> { gruppe, ebenen }
const meldungen = new Map();           // ebene.id -> letzte Fehlermeldung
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

// Eine Seite als JSON holen. Netzfehler (Dienst überlastet, Verbindung weg)
// zweimal wiederholen – manche Dienste verlieren unter Last Anfragen.
async function jsonHolen(url) {
  for (let versuch = 0; ; versuch++) {
    let antwort;
    try {
      antwort = await fetch(url);
    } catch {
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
async function objekteHolen(e, grenzen, hoechstens, fortschritt) {
  const formate = wfsFormat.has(e.url) ? [wfsFormat.get(e.url)] : GEOJSON_FORMATE;
  let letzterFehler = null;
  for (const format of formate) {
    try {
      const features = [];
      let start = 0;
      let ersteId = null;
      for (;;) {
        const daten = await jsonHolen(getFeatureUrl(e, grenzen, format, start));
        if (!daten || !Array.isArray(daten.features)) throw new Error('kein GeoJSON');
        wfsFormat.set(e.url, format);
        const n = daten.features.length;
        // Dienst ignoriert das Blättern (liefert dieselbe Seite)? Dann abbrechen.
        const id = n ? JSON.stringify(daten.features[0].id || daten.features[0].geometry) : null;
        if (start > 0 && id === ersteId) break;
        if (start === 0) ersteId = id;
        features.push(...achsenPruefen(daten).features);
        start += n;
        if (fortschritt) fortschritt(start);
        if (n < WFS_SEITE || start >= hoechstens) break;
      }
      return { type: 'FeatureCollection', features, voll: start >= hoechstens };
    } catch (err) {
      letzterFehler = err;
      if (err.netz) break; // andere Formate helfen bei Netzfehlern nicht
    }
  }
  throw letzterFehler;
}

// ---------- WFS: Umkreis um die Projekt-Nadel, einmal laden und merken ----------
// Statt bei jedem Verschieben/Zoomen (und für jede Fotokarte) neu zu fragen,
// werden die Objekte im Umkreis der Nadel einmal geholt – schon im
// Hintergrund, bevor man heranzoomt – und von allen Karten gemeinsam genutzt.
const umkreise = new Map();   // Dienst|Ebene|Mitte -> { grenzen, promise }

function umkreisGrenzen(m) {
  const dLat = UMKREIS_KM / 111.32;
  const dLng = UMKREIS_KM / (111.32 * Math.cos((m.lat * Math.PI) / 180));
  return { sued: m.lat - dLat, nord: m.lat + dLat, west: m.lng - dLng, ost: m.lng + dLng };
}

function umkreisHolen(e, mitte) {
  const schluessel = e.url + '|' + e.layer + '|' + mitte.lat.toFixed(5) + ',' + mitte.lng.toFixed(5);
  let u = umkreise.get(schluessel);
  if (u) return u;
  const g = umkreisGrenzen(mitte);
  u = { grenzen: L.latLngBounds([g.sued, g.west], [g.nord, g.ost]) };
  melden(e.id, '⏳ Lädt Objekte im Umkreis von ' + UMKREIS_KM + ' km um die Nadel …');
  u.promise = objekteHolen(e, g, UMKREIS_HOECHSTENS, (n) =>
    melden(e.id, '⏳ Lädt Objekte im Umkreis von ' + UMKREIS_KM + ' km um die Nadel … (' + n.toLocaleString('de-DE') + ')'));
  u.promise.then(
    (d) => melden(e.id, d.voll ? 'Sehr viele Objekte – im Umkreis wurden nur ' + UMKREIS_HOECHSTENS.toLocaleString('de-DE') + ' geladen.' : ''),
    (err) => { umkreise.delete(schluessel); melden(e.id, fehlerText(err)); }, // beim nächsten Mal neu versuchen
  );
  umkreise.set(schluessel, u);
  return u;
}

// Nur die Objekte im (etwas vergrößerten) Ausschnitt zeigen – das hält auch
// kleine Fotokarten flott, selbst wenn im Umkreis zehntausende liegen.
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

// mitte: Nadel (bzw. Mitte der Flächen) des Projekts oder null.
function wfsEbene(karte, e, farbe, mitte) {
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
  function nummernZeigen() {
    beschriftung.clearLayers();
    if (!e.nummer) return '';
    const b = karte.getBounds();
    const liste = [];
    gruppe.eachLayer((l) => {
      const p = l.feature && l.feature.properties;
      const v = p ? p[e.nummer] : null;
      if (v == null || v === '') return;
      const ll = l.getLatLng ? l.getLatLng() : l.getBounds().getCenter();
      if (b.contains(ll)) liste.push([ll, String(v).slice(0, 14)]);
    });
    if (liste.length > MAX_NUMMERN) return 'Für die Nummern weiter hineinzoomen (' + liste.length.toLocaleString('de-DE') + ' Objekte im Ausschnitt).';
    liste.forEach(([ll, t]) => {
      const breite = Math.round(8 + t.length * 6.2);
      const m = L.marker(ll, {
        icon: L.divIcon({ className: 'eb-nummer', html: esc(t), iconSize: [breite, 14], iconAnchor: [-5, 7] }),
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

  async function laden() {
    if (!karte._loaded) return;
    const nr = ++anfrage;
    const umkreis = mitte ? umkreisHolen(e, mitte) : null; // startet das Laden schon vor dem Heranzoomen
    if (karte.getZoom() < e.minZoom) { gruppe.clearLayers(); beschriftung.clearLayers(); return; }
    const b = karte.getBounds();
    let daten;
    try {
      if (umkreis && umkreis.grenzen.contains(b)) {
        daten = imAusschnitt(await umkreis.promise, b.pad(0.5));
      } else {
        // Außerhalb des Umkreises (oder Projekt ohne Nadel): nur den Ausschnitt holen.
        const g = { sued: b.getSouth(), west: b.getWest(), nord: b.getNorth(), ost: b.getEast() };
        daten = await objekteHolen(e, g, WFS_HOECHSTENS);
        if (nr === anfrage) {
          melden(e.id, daten.voll ? 'Sehr viele Objekte – im Ausschnitt werden höchstens ' +
            WFS_HOECHSTENS.toLocaleString('de-DE') + ' gezeigt. Weiter hineinzoomen.' : '');
        }
      }
    } catch (err) {
      if (nr === anfrage && !umkreis) melden(e.id, fehlerText(err)); // Umkreis meldet selbst
      return;
    }
    if (nr !== anfrage) return; // inzwischen neuer Ausschnitt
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
    // Der Canvas-Renderer bleibt sonst als leere Fläche auf der Karte liegen.
    if (karte.hasLayer(renderer)) karte.removeLayer(renderer);
  });
  return ebene;
}

// Nadel bzw. Mitte der Flächen eines Projekts (für den Umkreis der
// WFS-Ebenen und „zum Projekt zoomen“). null, wenn nichts davon da ist.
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
// p = Projekt (Standard- und eigene Ebenen, Nadel für den Umkreis der WFS-Ebenen).
export function fachebenenAnwenden(karte, p) {
  const ebenen = projektEbenen(p, dbHolen());
  const ort = projektOrt(p);
  const mitte = ort ? ort.mitte : null;
  let z = zustand.get(karte);
  if (!z) {
    z = { gruppe: L.layerGroup().addTo(karte) };
    zustand.set(karte, z);
  }
  // Unverändert? Dann nichts neu laden (sonst flackert es bei jedem Foto).
  const schluessel = JSON.stringify(ebenen.filter((e) => e.an)) + '|' + [...ohneCors].join(',') +
    '|' + (mitte ? mitte.lat + ',' + mitte.lng : '');
  if (z.schluessel === schluessel) return;
  z.schluessel = schluessel;
  z.gruppe.clearLayers();
  z.p = p;
  ebenen.forEach((e, i) => {
    if (!e.an || !e.url || !e.layer) return;
    const layer = e.typ === 'wfs' ? wfsEbene(karte, e, ebenenFarbe(i, e), mitte) : wmsEbene(karte, e);
    layer.addTo(z.gruppe);
  });
}

// Eigene Farbe der Ebene (e.farbe) oder eine aus der Standardreihe.
export function ebenenFarbe(i, e) {
  if (e && /^#[0-9a-f]{6}$/i.test(e.farbe || '')) return e.farbe;
  return FARBEN[i % FARBEN.length];
}
