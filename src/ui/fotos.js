// Fotodokumentation: Einzelbildfelder (Unterschrift/Vis), die
// Abbildungs-Blöcke der Fotodokumentation (1/2 Bilder je Abb.) und
// Drag&Drop. Die Karte über jedem Block entsteht automatisch aus den
// GPS-Daten der Fotos (ui/fotokarte.js).
//
// fotosInit(root) einmalig nach formularInit() aufrufen (root = #app oder
// document). Verdrahtet alle data-einzelbild / data-dropzone / data-aktion
// Elemente sowie die drei versteckten <input type=file> aus index.html.

import { bildAlsDataUrl } from '../core/bilder.js';
import { BILD_MAX, BILD_QUALITAET } from '../config/konstanten.js';
import { gpsAusDatei } from '../core/exif.js';
import { karteAktualisieren } from './fotokarte.js';
import { aktiverTab } from '../core/util.js';

// ---------- Hilfsfunktionen ----------

// Zielelement für den nächsten Einzelbild-Upload (Unterschrift/Vis-Bild).
let zielEinzelbild = null;
let einzelbildMax = BILD_MAX.visualisierung;

// Zielblock für "＋ Foto" (weiteres Foto in einen bestehenden Block).
let zielBlock = null;

function nichtLesbar(file) {
  alert('Bild konnte nicht gelesen werden: ' + file.name);
}

// ---------- Einzelbildfelder (Unterschrift, Vis-Bild) ----------

function einzelbildWaehlen(el, typ) {
  zielEinzelbild = el;
  einzelbildMax = typ === 'unterschrift' ? BILD_MAX.unterschrift : BILD_MAX.visualisierung;
}

async function einzelbildEinsetzen(file) {
  if (!file || !zielEinzelbild) return;
  const ziel = zielEinzelbild;
  try {
    const img = document.createElement('img');
    img.src = await bildAlsDataUrl(file, einzelbildMax, BILD_QUALITAET);
    ziel.replaceChildren(img);
  } catch {
    nichtLesbar(file);
  }
}

// ---------- Abbildungs-Blöcke (Fotodokumentation, 1/2 Bilder) ----------

function neuerAbbBlock(container = aktiverTab().querySelector('.fotoContainer')) {
  if (!container) return null;
  const block = document.createElement('div');
  block.className = 'abb modus-2';
  block.innerHTML =
    '<div class="abb-kopf kein-druck">' +
    '<button data-aktion="abb-modus">🔁 1 / 2 Bilder</button>' +
    '<button data-aktion="abb-foto-hinzu">＋ Foto</button>' +
    '<button class="entfernen" data-aktion="abb-entfernen">✕ entfernen</button>' +
    '</div>' +
    '<div class="abb-karte"></div>' +
    '<div class="abb-bilder"></div>' +
    '<div class="abb-titel">Abb.</div>' +
    '<div class="abb-text" contenteditable="true"></div>';
  container.appendChild(block);
  return block;
}

// Liest GPS aus der Original-Datei (vor dem Verkleinern, das EXIF entfernt),
// verkleinert das Bild und hängt die Koordinate als data-lat/-lng an.
// ersatzGps: Standort des Handys beim Aufnehmen (Kamera-Knopf) – viele
// Android-Kameras/Browser liefern das Foto ohne GPS in den EXIF-Daten.
async function fotoMitGps(file, ersatzGps) {
  const gps = (await gpsAusDatei(file)) || ersatzGps || null;
  const url = await bildAlsDataUrl(file, BILD_MAX.foto, BILD_QUALITAET);
  const img = document.createElement('img');
  img.src = url;
  img.title = 'Klicken, um Stellen rot einzukreisen';
  if (gps) {
    img.dataset.lat = gps.lat;
    img.dataset.lng = gps.lng;
  }
  return img;
}

function abbNummerieren() {
  document.querySelectorAll('.fotoContainer').forEach((container) => {
    let nr = 1;
    container.querySelectorAll('.abb').forEach((b) => {
      const anzahl = b.querySelectorAll('.abb-bilder img').length;
      const titel = b.querySelector('.abb-titel');
      titel.textContent =
        anzahl > 1 ? `Abb. ${nr} und ${nr + anzahl - 1}:` : `Abb. ${nr}:`;
      nr += Math.max(anzahl, 1);
    });
  });
}

// Ein Foto in einen Block einsetzen; ein nicht lesbares Bild wird gemeldet
// und übersprungen.
async function fotoEinsetzen(block, file, ersatzGps) {
  try {
    block.querySelector('.abb-bilder').appendChild(await fotoMitGps(file, ersatzGps));
  } catch {
    nichtLesbar(file);
  }
}

async function fotosVerarbeiten(files, ersatzGps) {
  const tab = aktiverTab();
  if (!tab.querySelector('.fotoContainer')) {
    alert('Dieses Protokoll hat keine Fotodokumentation. Bitte zuerst den passenden Reiter öffnen.');
    return;
  }
  const liste = Array.from(files).filter((f) => f.type.indexOf('image/') === 0);
  let block = null;
  for (let i = 0; i < liste.length; i++) {
    if (i % 2 === 0) block = neuerAbbBlock();
    await fotoEinsetzen(block, liste[i], ersatzGps);
  }
  abbNummerieren();
  karteAktualisieren(tab);
}

// Standort des Geräts (für Kamerafotos ohne GPS im Bild). Wird schon beim
// Klick auf „Foto aufnehmen“ gestartet, damit er beim Zurückkommen aus der
// Kamera meist schon da ist. null, wenn abgelehnt / nicht verfügbar.
let standortAnfrage = null;
function standortStarten() {
  if (!navigator.geolocation) { standortAnfrage = Promise.resolve(null); return; }
  standortAnfrage = new Promise((ok) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => ok({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => ok(null),
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 },
    );
  });
}
async function standortHolen() {
  if (!standortAnfrage) standortStarten();
  // Nicht ewig warten – notfalls ohne Standort.
  return Promise.race([standortAnfrage, new Promise((ok) => setTimeout(() => ok(null), 8000))]);
}

// ---------- Initialisierung ----------

export function fotosInit(root) {
  root = root || document;

  const fotoInput = document.getElementById('fotoInput');
  const einzelbildInput = document.getElementById('einzelbildInput');

  // Verstecktes <input type=file multiple> für Block-Fotos wird bei Bedarf
  // einmalig erzeugt (index.html hat nur fotoInput + einzelbildInput).
  let blockFotoInput = document.getElementById('blockFotoInput');
  if (!blockFotoInput) {
    blockFotoInput = document.createElement('input');
    blockFotoInput.type = 'file';
    blockFotoInput.id = 'blockFotoInput';
    blockFotoInput.accept = 'image/*';
    blockFotoInput.multiple = true;
    blockFotoInput.hidden = true;
    document.body.appendChild(blockFotoInput);
  }

  // Einzelbildfelder (Unterschrift/Vis) per Klick.
  root.querySelectorAll('[data-einzelbild]').forEach((el) => {
    el.addEventListener('click', () => {
      einzelbildWaehlen(el, el.dataset.einzelbild);
      einzelbildInput.click();
    });
  });
  einzelbildInput.addEventListener('change', async (e) => {
    if (!e.target.files.length) return;
    const datei = e.target.files[0];
    e.target.value = ''; // sonst löst dieselbe Datei beim nächsten Mal nichts aus
    await einzelbildEinsetzen(datei);
  });

  // Fotodokumentations-Dropzone: Klick öffnet den Mehrfach-Dateidialog.
  root.querySelectorAll('[data-dropzone]').forEach((dz) => {
    dz.addEventListener('click', () => fotoInput.click());
    ['dragenter', 'dragover'].forEach((ev) =>
      dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('aktiv'); })
    );
    ['dragleave', 'drop'].forEach((ev) =>
      dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove('aktiv'); })
    );
    dz.addEventListener('drop', (e) => fotosVerarbeiten(e.dataTransfer.files));
  });
  fotoInput.addEventListener('change', (e) => {
    fotosVerarbeiten(e.target.files);
    e.target.value = '';
  });
  const kameraInput = document.getElementById('kameraInput');
  if (kameraInput) {
    kameraInput.addEventListener('change', async (e) => {
      const dateien = Array.from(e.target.files);
      e.target.value = '';
      if (!dateien.length) return;
      await fotosVerarbeiten(dateien, await standortHolen());
      standortAnfrage = null; // nächstes Foto: frischer Standort
    });
  }

  // Block-Aktionen (Delegation über den Mount-Punkt, da Blöcke dynamisch entstehen).
  root.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-aktion]');
    if (!btn) return;
    switch (btn.dataset.aktion) {
      case 'foto-kamera':
        standortStarten();
        if (kameraInput) kameraInput.click();
        break;
      case 'foto-galerie':
        fotoInput.click();
        break;
      case 'abb-modus': {
        const block = btn.closest('.abb');
        block.classList.toggle('modus-1');
        block.classList.toggle('modus-2');
        break;
      }
      case 'abb-foto-hinzu':
        zielBlock = btn.closest('.abb');
        blockFotoInput.click();
        break;
      case 'abb-entfernen':
        btn.closest('.abb').remove();
        abbNummerieren();
        karteAktualisieren(aktiverTab());
        break;
      case 'vis-entfernen':
        btn.closest('.vis-zeile').remove();
        break;
    }
  });

  blockFotoInput.addEventListener('change', async (e) => {
    if (!e.target.files.length || !zielBlock) return;
    const block = zielBlock;
    const dateien = Array.from(e.target.files);
    e.target.value = '';
    for (const datei of dateien) await fotoEinsetzen(block, datei);
    abbNummerieren();
    karteAktualisieren(block.closest('.tab'));
  });
}

// ---------- Fotos aus einem gespeicherten Protokoll übernehmen ----------
// Für "Protokoll laden" im Korrektur-Modus. Die Blöcke werden neu aufgebaut
// (nicht als HTML kopiert), und nur eingebettete Bilder (data:image/…) werden
// übernommen – eine geladene Datei kann so kein fremdes Markup und keine
// externen Bildquellen einschleusen. Die Fotos werden nicht neu kodiert,
// es geht also keine Qualität verloren.
const DATA_BILD = /^data:image\/(jpeg|png|webp);base64,/;

// Text eines (geladenen, nicht angezeigten) Elements mit Zeilenumbrüchen:
// <br> und Absatz-Elemente werden zu \n. Liest nur Textknoten, übernimmt
// also kein Markup.
export function textMitUmbruechen(el) {
  let out = '';
  const lauf = (knoten) => {
    knoten.childNodes.forEach((k) => {
      if (k.nodeType === 3) out += k.data;
      else if (k.nodeName === 'BR') out += '\n';
      else if (k.nodeType === 1) {
        if (/^(DIV|P)$/.test(k.nodeName) && out && !out.endsWith('\n')) out += '\n';
        lauf(k);
      }
    });
  };
  lauf(el);
  return out.replace(/\n+$/, '');
}

export function fotosUebernehmen(quelle, ziel) {
  const container = ziel.querySelector('.fotoContainer');
  if (!container) return 0;
  container.innerHTML = '';
  let anzahl = 0;
  quelle.querySelectorAll('.fotoContainer .abb').forEach((alt) => {
    const bilder = Array.from(alt.querySelectorAll('.abb-bilder img'))
      .filter((i) => DATA_BILD.test(i.getAttribute('src') || ''));
    if (!bilder.length) return;
    const block = neuerAbbBlock(container);
    if (alt.classList.contains('modus-1')) {
      block.classList.remove('modus-2');
      block.classList.add('modus-1');
    }
    bilder.forEach((q) => {
      const img = document.createElement('img');
      img.src = q.getAttribute('src');
      img.title = 'Klicken, um Stellen rot einzukreisen';
      const lat = parseFloat(q.getAttribute('data-lat'));
      const lng = parseFloat(q.getAttribute('data-lng'));
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        img.dataset.lat = lat;
        img.dataset.lng = lng;
      }
      block.querySelector('.abb-bilder').appendChild(img);
      anzahl++;
    });
    const text = alt.querySelector('.abb-text');
    if (text) block.querySelector('.abb-text').innerText = textMitUmbruechen(text);
  });
  abbNummerieren();
  karteAktualisieren(ziel);
  return anzahl;
}

// Unterschrift-Bilder positionsweise übernehmen (ebenfalls nur data:image).
export function unterschriftenUebernehmen(quelle, ziel) {
  const q = quelle.querySelectorAll('.unterschrift-feld');
  const z = ziel.querySelectorAll('.unterschrift-feld');
  q.forEach((feld, i) => {
    const bild = feld.querySelector('img');
    const src = bild && bild.getAttribute('src');
    if (!z[i] || !src || !DATA_BILD.test(src)) return;
    z[i].innerHTML = '';
    const img = document.createElement('img');
    img.src = src;
    z[i].appendChild(img);
  });
}
