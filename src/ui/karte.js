// Projektkarte (tab-karte): Übersichtskarte mit einer Nadel je Projekt,
// darunter die Verwaltung der Fachdaten-Ebenen (ui/ebenenverwaltung.js).
// Enthält auch die gemeinsamen Leaflet-Helfer (Nadel-Icon, OSM-Kachelebene),
// die auch ui/projektformular.js für die Nadel-Platzierung beim Anlegen/
// Bearbeiten eines Projekts verwendet.

import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { KARTE_START } from '../config/konstanten.js';
import { esc } from '../core/util.js';
import { reiterAnlegen } from './tabs.js';
import { dbLaden } from '../core/db.js';
import { dbHolen } from '../core/zustand.js';
import { logo } from '../schema/felder.js';
import { EBENEN_HTML, ebenenverwaltungInit, ebenenProjektZeigen } from './ebenenverwaltung.js';

// ---------- gemeinsame Leaflet-Helfer ----------

// 📍-Nadel als DivIcon (statt Marker-PNG).
export function nadelIcon() {
  return L.divIcon({
    className: '',
    html: '<div class="oebb-nadel">📍</div>',
    iconSize: [26, 26],
    iconAnchor: [13, 26],
  });
}

// OpenStreetMap-Kachelebene.
export function osmEbene() {
  return L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '© OpenStreetMap-Mitwirkende',
    // Kacheln mit CORS laden, damit ui/kartenbild.js sie für das
    // Druckbild auf ein Canvas zeichnen darf (OSM erlaubt das).
    crossOrigin: true,
  });
}

// ---------- Projektkarte (tab-karte) ----------

// HTML des Karten-Reiters. logo() wie bei den Protokoll-Templates.
function karteTabHtml() {
  return `
${logo()}
<h1>Projektkarte</h1>
<p class="kein-druck" style="display:flex; gap:10px; align-items:center; flex-wrap:wrap;">
  <span id="karteStatus" style="color:#555;"></span>
  <button class="ordner-knopf" data-aktion="karte-alle" title="Ausschnitt mit allen Projekten">🌍 Alle Projekte zeigen</button>
</p>
<div class="karte" id="projektKarte" style="height:520px"></div>
<p style="font-size:11.5px; color:#777;">Nadeln setzt du beim Anlegen oder Bearbeiten (✎) eines Projekts im Reiter „Projekte“.
Klick auf eine Nadel zeigt Projektdetails.</p>
${EBENEN_HTML}
`;
}

let projektKarte = null;
let projektGruppe = null; // Nadeln + Projektflächen (Fachebenen liegen getrennt)

// Zeichnet alle Projekt-Nadeln aus der zuletzt geladenen DB neu.
function projektKarteZeigen() {
  if (!projektKarte) return;
  projektGruppe.clearLayers();
  const db = dbHolen();
  if (!db) return;

  const punkte = [];
  Object.keys(db.projekte).forEach((pid) => {
    const p = db.projekte[pid];
    if (p.lat != null && p.lng != null) {
      const m = L.marker([p.lat, p.lng], { icon: nadelIcon() }).addTo(projektGruppe);
      const anzahl = Object.keys(p.eintraege || {}).length;
      m.bindPopup(
        '<b>' + esc(p.name || '') + '</b><br>' + esc(p.projektnummer || '') +
        (p.ort ? '<br>' + esc(p.ort) : '') + '<br>' + anzahl + ' Protokolle' +
        (p.infos && p.infos.auftraggeber ? '<br>AG: ' + esc(p.infos.auftraggeber) : '')
      );
      punkte.push([p.lat, p.lng]);
    }
    // Hochgeladene Shapefiles (Trassen/Schutzgebiete) des Projekts mitzeichnen.
    (p.flaechen || []).forEach((f) => {
      const layer = L.geoJSON(f.geojson, { style: { color: '#1f3864', weight: 2, fillOpacity: 0.1 } }).addTo(projektGruppe);
      layer.bindTooltip(esc(p.name || '') + ' – ' + esc(f.name));
      const b = layer.getBounds();
      if (b.isValid()) { punkte.push([b.getSouth(), b.getWest()]); punkte.push([b.getNorth(), b.getEast()]); }
    });
  });
  if (punkte.length) projektKarte.fitBounds(punkte, { padding: [40, 40], maxZoom: 12, animate: false });
}

// Karte anzeigen/aktualisieren: Datenbank lesen, Nadeln neu zeichnen. Nur
// still (Reiterwechsel) – nach der Ordnerfreigabe fragt „Aktualisieren“.
async function karteTabAnzeigen() {
  const status = document.getElementById('karteStatus');
  if (!projektKarte) {
    projektKarte = L.map('projektKarte').setView([KARTE_START.lat, KARTE_START.lng], 8);
    osmEbene().addTo(projektKarte);
    projektGruppe = L.layerGroup().addTo(projektKarte);
    projektKarte.attributionControl.setPrefix('');
    ebenenverwaltungInit(document.getElementById('tab-karte'), projektKarte);
  }
  setTimeout(() => projektKarte.invalidateSize(), 120);

  const db = await dbLaden(false);
  if (!db) {
    if (status) status.textContent = 'Grundordner noch nicht freigegeben – oben „🔄 Aktualisieren“ klicken.';
    return;
  }
  if (status) status.textContent = Object.keys(db.projekte).length + ' Projekte geladen.';
  projektKarteZeigen();
  ebenenProjektZeigen();
}

// Reiter in den Mount-Punkt einhängen. Einmalig von main.js aufgerufen.
export function karteTabInit(mount) {
  const section = reiterAnlegen(mount, 'tab-karte', karteTabHtml());
  section.querySelector('[data-aktion="karte-alle"]').addEventListener('click', projektKarteZeigen);
}

// Wird beim Wechsel auf den Karten-Reiter aufgerufen (siehe ui/tabs.js
// tabWechselHook).
export function karteBeiAnzeigeAktualisieren(id) {
  if (id === 'tab-karte') karteTabAnzeigen();
}
