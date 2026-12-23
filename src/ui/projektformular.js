// Projektformular: Anlegen/Bearbeiten mit Kartennadel, Protokollordner,
// Abrechnung (Stunden-/Tagessatz), Löschen, Statuswechsel. Nutzt
// domain/projekt.js für die DB-Logik, ui/karte.js für die Leaflet-Helfer,
// ui/team.js und ui/shapefiles.js für die jeweiligen Formularabschnitte.
//
// projektOrdnerVerknuepfen, projektStatusSetzen und
// projektLoeschenMitBestaetigung nutzt ui/dashboard.js (Tabellen-Aktionen).

import L from 'leaflet';
import { statusText } from '../core/util.js';
import { KARTE_START } from '../config/konstanten.js';
import { waehleProjektordner } from '../core/storage/index.js';
import { dbSpeichern } from '../core/db.js';
import { projektDaten, projektAktivSetzen } from '../core/zustand.js';
import { nadelIcon, osmEbene } from './karte.js';
import { teamAnzeigen } from './team.js';
import { listenFuellen, listenLesen } from './projektlisten.js';
import { flaechenLayerInit, flaechenLeeren, flaechenLaden, flaechenAktuelle } from './shapefiles.js';
import {
  projektSchreiben,
  projektLoeschen as projektAusDbLoeschen,
  neueProjektId,
  aktenzeichenListe,
  hauptAktenzeichen,
  verteilerListe,
  projektStatus,
  EMAIL_MUSTER,
} from '../domain/projekt.js';
import { abrechnungVon } from '../domain/stunden.js';

// Einfache Formularfelder: Feld-Id -> Name im Projekt bzw. in p.infos.
// Leeren, Laden und Speichern laufen über diese beiden Listen – ein neues
// Feld muss nur hier (und im HTML in ui/dashboard.js) eingetragen werden.
const PROJEKT_FELDER = {
  npName: 'name',
  npNummer: 'projektnummer',
  npOrt: 'ort',
  npStart: 'start',
  npEnde: 'ende',
};
const INFO_FELDER = {
  npAuftraggeber: 'auftraggeber',
  npAnsprechpartner: 'ansprechpartner',
  npAnsprechpartnerTelefon: 'ansprechpartnerTelefon',
  npAnsprechpartnerEmail: 'ansprechpartnerEmail',
  npBaufirma: 'baufirma',
  npLandkreis: 'landkreis',
  npBehoerde: 'behoerde',
  npBehoerdeTelefon: 'behoerdeTelefon',
  npBehoerdeEmail: 'behoerdeEmail',
  npNotizen: 'notizen',
};
const el = (id) => document.getElementById(id);

function felderFuellen(felder, werte) {
  Object.entries(felder).forEach(([id, name]) => { el(id).value = (werte && werte[name]) || ''; });
}
function felderLesen(felder) {
  return Object.fromEntries(Object.entries(felder).map(([id, name]) => [name, el(id).value.trim()]));
}

// Wird von ui/dashboard.js gesetzt: nach jeder Datenänderung hier soll
// die Tabelle/die Kacheln neu gezeichnet werden. Vermeidet einen
// Rück-Import von dashboard.js hierher (keine Zirkularität).
let aufAenderung = () => {};
export function setAufAenderung(fn) {
  aufAenderung = fn;
}

// ---------- Kartennadel ----------

let npKarte = null;
let npMarker = null;
let npLat = null;
let npLng = null;
let bearbeitePid = null;

function npKarteInit() {
  if (npKarte) { setTimeout(() => npKarte.invalidateSize(), 120); return; }
  npKarte = L.map('npKarte').setView([KARTE_START.lat, KARTE_START.lng], 9);
  osmEbene().addTo(npKarte);
  flaechenLayerInit(npKarte);
  npKarte.on('click', (ev) => nadelSetzen(ev.latlng.lat, ev.latlng.lng));
  setTimeout(() => npKarte.invalidateSize(), 120);
}

function nadelSetzen(lat, lng) {
  npLat = Math.round(lat * 1e5) / 1e5;
  npLng = Math.round(lng * 1e5) / 1e5;
  if (npMarker) npMarker.setLatLng([npLat, npLng]);
  else npMarker = L.marker([npLat, npLng], { icon: nadelIcon() }).addTo(npKarte);
  document.getElementById('npKoord').textContent = '📍 ' + npLat + ', ' + npLng;
}

function nadelEntfernen() {
  if (npMarker) { npKarte.removeLayer(npMarker); npMarker = null; }
  npLat = npLng = null;
  document.getElementById('npKoord').textContent = 'Noch keine Nadel gesetzt – auf die Karte klicken.';
}

// ---------- Formular öffnen/schließen/leeren ----------

function formularLeeren() {
  felderFuellen(PROJEKT_FELDER, null);
  felderFuellen(INFO_FELDER, null);
  document.getElementById('npStatus').value = 'aktuell';
  document.getElementById('npAbrechnung').value = 'stunde';
  teamAnzeigen('', '');
  listenFuellen([], []);
  nadelEntfernen();
  flaechenLeeren();
  bearbeitePid = null;
  document.getElementById('npKnopfText').innerHTML = '＋ Anlegen &amp; Protokollordner wählen';
  const na = document.getElementById('npAbbrechen');
  if (na) na.style.display = '';
  const t = document.getElementById('npTitel');
  if (t) t.textContent = 'Neues Projekt anlegen';
  // Beim Anlegen wird der Ordner ohnehin abgefragt – Zeile nur beim Bearbeiten.
  document.getElementById('npOrdnerZeile').style.display = 'none';
}

// Knopf „＋ Neues Projekt anlegen“. Steht noch ein Projekt zum Bearbeiten im
// Formular, erst leeren – sonst würde dieses überschrieben.
function neuesProjekt() {
  if (bearbeitePid) formularLeeren();
  projektFormularOeffnen();
}

function projektFormularOeffnen() {
  // Neues Projekt: je eine leere Zeile in den Tabellen anbieten.
  if (!document.querySelector('#npAzZeilen tr')) listenFuellen([], []);
  const d = document.getElementById('npDetails');
  d.style.display = '';
  npKarteInit();
  d.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function projektFormularSchliessen() {
  document.getElementById('npDetails').style.display = 'none';
}

function bearbeitenAbbrechen() {
  formularLeeren();
  projektFormularSchliessen();
}

export function projektBearbeiten(pid) {
  const p = projektDaten(pid);
  if (!p) return;
  projektFormularOeffnen();
  felderFuellen(PROJEKT_FELDER, p);
  felderFuellen(INFO_FELDER, p.infos);
  document.getElementById('npStatus').value = projektStatus(p);
  document.getElementById('npAbrechnung').value = abrechnungVon(p);
  teamAnzeigen(p.hauptverantwortlich || '', p.zweitverantwortlich || '');
  listenFuellen(aktenzeichenListe(p), verteilerListe(p));
  if (p.lat != null && p.lng != null) { nadelSetzen(p.lat, p.lng); npKarte.setView([p.lat, p.lng], 12); }
  else nadelEntfernen();
  flaechenLaden(p.flaechen);
  bearbeitePid = pid;
  ordnerAnzeigen(pid);
  document.getElementById('npKnopfText').textContent = '💾 Änderungen speichern';
  const t2 = document.getElementById('npTitel');
  if (t2) t2.textContent = 'Projekt bearbeiten';
  document.getElementById('npAbbrechen').style.display = '';
}

// Zeile "Protokollordner" im Bearbeiten-Formular: Name des verknüpften
// Ordners (steht in der Datenbank, gilt damit auf allen Rechnern).
function ordnerAnzeigen(pid) {
  const zeile = document.getElementById('npOrdnerZeile');
  const name = document.getElementById('npOrdnerName');
  zeile.style.display = '';
  const o = (projektDaten(pid) || {}).ordner;
  name.textContent = o && o.name ? '📁 ' + (o.pfad || o.name) : 'noch keiner verknüpft';
}

async function ordnerAendern() {
  if (!bearbeitePid) return;
  if (await projektOrdnerVerknuepfen(bearbeitePid)) ordnerAnzeigen(bearbeitePid);
}

// Gewählten Ordner als { name, pfad }. Den Pfad kennt nur das Programm, der
// Browser verrät ihn nicht: Wählt jemand im Browser denselben Ordner noch
// einmal, bleibt der schon bekannte Pfad für die Kolleg*innen erhalten.
function ordnerDaten(h, bisher) {
  const pfad = h.pfad || (bisher && bisher.name === h.name ? bisher.pfad : '') || '';
  return { name: h.name || '', pfad };
}

// ---------- Anlegen / Ordner verknüpfen / Löschen / Status ----------

// Speichern läuft gerade (ein zweiter Klick würde das Projekt doppelt anlegen).
let speichert = false;

async function projektAnlegen() {
  if (speichert) return;
  speichert = true;
  try {
    await formularSpeichern();
  } finally {
    speichert = false;
  }
}

async function formularSpeichern() {
  const grunddaten = felderLesen(PROJEKT_FELDER);
  const infos = felderLesen(INFO_FELDER);
  if (!grunddaten.name && !grunddaten.projektnummer) { alert('Bitte mindestens Projektname oder Projektnummer angeben.'); return; }
  const { aktenzeichen, verteiler, ungueltig } = listenLesen();
  if (infos.behoerdeEmail && !EMAIL_MUSTER.test(infos.behoerdeEmail)) ungueltig.push(infos.behoerdeEmail + ' (Behörde)');
  if (ungueltig.length) {
    alert('Diese E-Mail-Adressen sind ungültig:\n' + ungueltig.join('\n') + '\n\nBitte korrigieren.');
    return;
  }

  const daten = {
    ...grunddaten,
    status: document.getElementById('npStatus').value,
    abrechnung: document.getElementById('npAbrechnung').value,
    hauptverantwortlich: document.getElementById('npHauptverantwortlich').value,
    zweitverantwortlich: document.getElementById('npZweitverantwortlich').value,
    lat: npLat,
    lng: npLng,
    flaechen: flaechenAktuelle(),
    aktenzeichen,
    verteiler,
    // Haupt-Aktenzeichen zusätzlich als Text (für ältere Auswertungen).
    infos: { ...infos, aktenzeichen: hauptAktenzeichen({ aktenzeichen }) },
  };
  const pid = bearbeitePid || neueProjektId();
  const warBearbeitung = !!bearbeitePid;

  // Neues Projekt: den Protokollordner ZUERST wählen lassen. Der Browser
  // öffnet den Ordner-Dialog nur direkt nach einem Klick – nach dem
  // Speichern (das auf Netzlaufwerken ein paar Sekunden dauern kann) wäre
  // diese Frist abgelaufen und der Dialog ginge nicht mehr auf.
  if (!warBearbeitung) {
    statusText('Bitte den Protokollordner des Projekts wählen (dort wird gespeichert) …');
    const h = await waehleProjektordner(pid);
    if (h) daten.ordner = ordnerDaten(h);
    else statusText('Kein Protokollordner gewählt – später in der Tabelle über 📂 verknüpfen.');
  }

  const db = await dbSpeichern((db) => { projektSchreiben(db, pid, daten, warBearbeitung); });
  if (!db) return; // nicht gespeichert – Formular mit den Eingaben offen lassen
  if (!warBearbeitung) projektAktivSetzen(pid); // neues Projekt gleich oben wählen
  aufAenderung(db);

  formularLeeren();
  projektFormularSchliessen();
}

// Protokollordner wählen und in der Datenbank vermerken. true = geändert.
export async function projektOrdnerVerknuepfen(id) {
  const h = await waehleProjektordner(id);
  if (!h) return false;
  const db = await projektAendern(id, (p) => { p.ordner = ordnerDaten(h, p.ordner); });
  if (!db) return false;
  statusText('Protokollordner verknüpft: ' + (h.pfad || h.name));
  return true;
}

// Ein Projekt in der Datenbank ändern und die Tabelle neu zeichnen.
async function projektAendern(id, fn) {
  const db = await dbSpeichern((db) => { if (db.projekte[id]) fn(db.projekte[id]); });
  if (db) aufAenderung(db);
  return db;
}

export function projektStatusSetzen(id, neuerStatus) {
  return projektAendern(id, (p) => { p.status = neuerStatus; });
}

export async function projektLoeschenMitBestaetigung(id) {
  const p = projektDaten(id);
  if (!p) return;
  if (!confirm('Projekt „' + (p.name || p.projektnummer) + '“ mit ' + Object.keys(p.eintraege).length +
    ' Einträgen aus der Datenbank löschen?\n(Die Protokoll-Dateien selbst bleiben unberührt.)')) return;

  const db = await dbSpeichern((db) => { projektAusDbLoeschen(db, id); });
  if (db) aufAenderung(db);
}

// ---------- Initialisierung ----------

// Verdrahtet ausschließlich die formular-internen Knöpfe. Die Zeilen-
// Aktionen der Projekttabelle (Ordner/Bearbeiten/Löschen/Status-Wechsel)
// verdrahtet ui/dashboard.js selbst und ruft dafür die oben exportierten
// Funktionen auf.
export function projektformularInit(section) {
  section.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-aktion]');
    if (!btn) return;
    switch (btn.dataset.aktion) {
      case 'projekt-formular-oeffnen': neuesProjekt(); break;
      case 'nadel-entfernen': nadelEntfernen(); break;
      case 'projekt-anlegen': projektAnlegen(); break;
      case 'bearbeiten-abbrechen': bearbeitenAbbrechen(); break;
      case 'projekt-ordner-aendern': ordnerAendern(); break;
    }
  });
}
