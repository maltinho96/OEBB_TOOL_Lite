// Übersicht- und Projekte-Reiter.
//  - Übersicht: Einrichtung (Grundordner, Firmen), Team.
//  - Projekte: Statistik-Kacheln, Projektformular, Projekttabelle.
// Das Projektformular selbst lebt in
// ui/projektformular.js, die Team-Verwaltung in ui/team.js, die
// Shapefile-Flächen in ui/shapefiles.js – diese Datei bindet alle drei
// nur noch ein und kümmert sich um Laden/Rendern der Übersicht.

import { esc, statusText, datumDeutsch } from '../core/util.js';
import { grundordnerHolen, waehleGrundordner, gespeicherterGrundordner, istDesktop, dateiSchreiben } from '../core/storage/index.js';
import { KENNUNG_DATEI, kennungVorlage } from '../config/grundordner.js';
import { dbLaden } from '../core/db.js';
import { dbHolen } from '../core/zustand.js';
import { aktuellerNutzer } from '../core/nutzer.js';
import { logo } from '../schema/felder.js';
import { firmenLaden } from './firma.js';
import { haftungshinweisLaden } from './haftungshinweis.js';
import { grundordnerPruefen, bekannterPfad, istGekennzeichnet } from './grundordnerpruefung.js';
import { teamAnzeigen, teamInit } from './team.js';
import { projektlistenInit } from './projektlisten.js';
import { aktenzeichenListe, hauptAktenzeichen, verteilerListe, projektIdsSortiert, projektStatus, istHauptverantwortlich } from '../domain/projekt.js';
import { shapefilesInit } from './shapefiles.js';
import { reiterAnlegen } from './tabs.js';
import {
  projektformularInit,
  setAufAenderung,
  projektBearbeiten,
  projektOrdnerVerknuepfen,
  projektStatusSetzen,
  projektLoeschenMitBestaetigung,
} from './projektformular.js';
import { statusIcon, eintragTitel, stundenSumme, projektSumme, summe, einheit, abrechnungVon } from '../domain/stunden.js';

// ---------- HTML des Übersicht-Reiters ----------

function uebersichtTabHtml() {
  return `
${logo()}
<h1>Übersicht</h1>
<p style="margin-top:2px; color:#555">Protokolle, Projekte und Stundennachweise – gemeinsam über den Grundordner.</p>

<p class="nur-android" style="font-size:13px; color:#555;">📱 <b>Handy-App:</b> Protokolle hier ausfüllen (Fotos direkt
mit der Kamera) und mit „💾 Speichern unter…“ auf dem Handy sichern – später am PC in den Projektordner legen.
Ein angefangenes Protokoll wird automatisch als Entwurf gesichert.</p>
<h2 class="c-grau nur-web">Einrichtung</h2>
<p class="nur-web">Der <b>Grundordner</b> ist der gemeinsame Ordner mit der Datenbank
(<code>oebb_datenbank.json</code>), den Firmen und Logos.
Beim ersten Start hier klicken – danach merkt sich der Browser die Verknüpfung.
Jedes Projekt (Reiter „Projekte“) kann einen Protokollordner bekommen – dort öffnet sich dann „💾 Speichern unter…“. Stunden kommen über „⏱ In Stunden überführen“ unten im Protokoll in die Tabelle.</p>
<p class="kein-druck">
  <button class="haupt-knopf" data-aktion="grundordner-festlegen">📂 Grundordner festlegen</button>
  <span id="grundordnerStatus" style="margin-left:10px; color:#555;">Noch nicht festgelegt.</span>
</p>
<p class="nur-web" style="font-size:11.5px; color:#777;">Den Grundordner merkt sich der Browser pro Person (Chromium/Chrome/Edge).
Protokollordner stehen in der Datenbank; als Startordner für „Speichern unter…“ muss ihn jede*r im eigenen Browser einmal über 📂 wählen.</p>
<p class="nur-web" style="font-size:11.5px; color:#777;">Firmen stehen im Grundordner in <code>firmen.txt</code>
(je Zeile: <code>Firmenname | Logo-Datei | Farbe | Adresse</code>), die Logos im Unterordner <code>logos</code>.
Fehlt die Datei, legt die App sie beim Verbinden mit den Standard-Firmen an.
<span id="logoStatus" class="kein-druck" style="display:block; margin-top:2px; white-space:pre-line;"></span></p>

<h3 style="margin:16px 0 4px; font-size:13px; color:#555;">Team (für Verantwortliche in Projekten)</h3>
<p style="font-size:11.5px; color:#777; margin:0 0 4px;">Die Handynummer wird in Protokollen beim Namen der Baubegleitung eingetragen.
Gleichen Namen nochmal hinzufügen = Nummer ändern.</p>
<p class="kein-druck" style="display:flex; gap:6px; align-items:center;">
  <input type="text" id="teamNeuerName" placeholder="Name eingeben …" style="max-width:220px;">
  <input type="tel" id="teamNeuesTelefon" placeholder="Handynummer …" style="max-width:170px;">
  <button class="ordner-knopf" data-aktion="team-hinzufuegen">＋ Hinzufügen</button>
</p>
<div id="teamListe" style="font-size:11.5px; margin-top:6px;"></div>

<p class="kein-druck" style="margin-top:10px; display:flex; gap:6px; align-items:center;">
  <b style="font-size:13px; color:#555;">Ich bin:</b>
  <select id="nutzerAuswahl" style="font:inherit; padding:3px; min-width:200px;"></select>
  <span style="font-size:11.5px; color:#777;">– wird bei neuen Protokollen automatisch als Baubegleiter*in eingetragen.</span>
</p>
`;
}

function projekteTabHtml() {
  return `
${logo()}
<h1>Projekte</h1>
<p id="projekteOhneOrdner" style="color:#555">Bitte zuerst in der <b>Übersicht</b> den Grundordner verbinden.</p>
<div id="uebersichtProjekteBereich" style="display:none">
<div class="dash-zahlen" id="startZahlen"></div>
<div class="aktionsleiste kein-druck">
  <button class="haupt-knopf" data-aktion="projekt-formular-oeffnen">＋ Neues Projekt anlegen</button>
  <label style="font-size:12.5px; color:#555;">Anzeigen:
    <select id="projektStatusFilter" style="font:inherit; padding:3px;">
      <option value="aktuell" selected>▶ Aktuelle Projekte</option>
      <option value="geplant">🕓 Geplante Projekte</option>
      <option value="abgeschlossen">✔ Abgeschlossene Projekte</option>
      <option value="alle">Alle Projekte</option>
    </select>
  </label>
  <span id="projektMeldung" style="color:#555;"></span>
</div>
<div class="kein-druck projektformular" id="npDetails" style="display:none">
<h3 id="npTitel">Neues Projekt anlegen</h3>
<table class="form" style="max-width:900px; margin-top:6px">
  <tr class="bg-grau-h"><td class="label" style="width:200px">Projektname:</td><td><input type="text" id="npName" placeholder="z. B. Telekom Treuenbrietzen"></td></tr>
  <tr class="bg-grau-h"><td class="label">Projektnummer:</td><td><input type="text" id="npNummer" placeholder="z. B. SM4214114269"></td></tr>
  <tr class="bg-grau-h"><td class="label">Ort Bvh:</td><td><input type="text" id="npOrt" placeholder="z. B. Treuenbrietzen"></td></tr>
  <tr class="bg-grau-h"><td class="label">Ort auf Karte:</td><td>
    <div class="karte" id="npKarte"></div>
    <span class="koord-anzeige" id="npKoord">Noch keine Nadel gesetzt – auf die Karte klicken.</span>
    <button style="font-size:11px; margin-left:8px" data-aktion="nadel-entfernen">Nadel entfernen</button>
  </td></tr>
  <tr class="bg-grau-h"><td class="label">Flächen <small>(optional, Shapefiles)</small>:</td><td>
    <input type="file" id="npShapeInput" accept=".shp,.dbf,.prj,.cpg,.shx,.zip" multiple>
    <div style="font-size:11px; color:#666; margin-top:3px;">.shp, .dbf und .prj gemeinsam auswählen (Strg+Klick). Mehrere Shapes auf einmal gehen auch.</div>
    <div id="npFlaechenListe" style="font-size:11.5px; margin-top:6px;"></div>
  </td></tr>
  <tr class="bg-grau-h" id="npOrdnerZeile" style="display:none"><td class="label">Protokollordner:</td><td>
    <span id="npOrdnerName" style="margin-right:8px;"></span>
    <button type="button" class="ordner-knopf klein" data-aktion="projekt-ordner-aendern">📂 Ordner ändern</button>
  </td></tr>
  <tr class="bg-grau-h"><td class="label">Status:</td><td>
    <select id="npStatus">
      <option value="aktuell">▶ Aktuell</option>
      <option value="geplant">🕓 Geplant / kommend</option>
      <option value="abgeschlossen">✔ Abgeschlossen</option>
    </select>
  </td></tr>
  <tr class="bg-grau-h"><td class="label">Abrechnung:</td><td>
    <select id="npAbrechnung">
      <option value="stunde">Stundensatz (Außen- und Innendienst je eine Zeile, in Stunden)</option>
      <option value="tag">Tagessatz (eine Zeile je Tag mit Außen- und Innendienst, in Tagen)</option>
    </select>
  </td></tr>
  <tr class="bg-grau-h"><td class="label">Geplanter Start <small>(optional)</small>:</td><td><input type="date" id="npStart"></td></tr>
  <tr class="bg-grau-h"><td class="label">Geplantes Ende <small>(optional)</small>:</td><td><input type="date" id="npEnde"></td></tr>
  <tr class="bg-grau-h"><td class="label">Hauptverantwortlich:</td><td>
    <select id="npHauptverantwortlich"></select>
  </td></tr>
  <tr class="bg-grau-h"><td class="label">Zweitverantwortlich <small>(optional)</small>:</td><td>
    <select id="npZweitverantwortlich"></select>
  </td></tr>
  <tr class="bg-grau-h"><td class="label">Auftraggeber <small>(optional)</small>:</td><td><input type="text" id="npAuftraggeber"></td></tr>
  <tr class="bg-grau-h"><td class="label">Baufirma <small>(optional)</small>:</td><td><input type="text" id="npBaufirma" placeholder="ausführende Tiefbaufirma"></td></tr>
  <tr class="bg-grau-h"><td class="label">Ansprechpartner (AG) <small>(optional)</small>:</td><td><input type="text" id="npAnsprechpartner" placeholder="Name"></td></tr>
  <tr class="bg-grau-h"><td class="label">Telefon Ansprechpartner <small>(optional)</small>:</td><td><input type="tel" id="npAnsprechpartnerTelefon"></td></tr>
  <tr class="bg-grau-h"><td class="label">E-Mail Ansprechpartner <small>(optional)</small>:</td><td><input type="email" id="npAnsprechpartnerEmail"></td></tr>
  <tr class="bg-grau-h"><td class="label">Landkreis <small>(optional)</small>:</td><td><input type="text" id="npLandkreis"></td></tr>
  <tr class="bg-gruen-h"><td class="label">Genehmigende Behörde (Grün) <small>(optional)</small>:</td><td><input type="text" id="npBehoerde" placeholder="z. B. Straßen- und Grünflächenamt Mitte / UNB Landkreis Potsdam-Mittelmark"></td></tr>
  <tr class="bg-gruen-h"><td class="label">Telefon Behörde <small>(optional)</small>:</td><td><input type="tel" id="npBehoerdeTelefon"></td></tr>
  <tr class="bg-gruen-h"><td class="label">E-Mail Behörde <small>(optional)</small>:</td><td><input type="email" id="npBehoerdeEmail"></td></tr>
  <tr class="bg-grau-h"><td class="label">Aktenzeichen <small>(optional)</small>:
    <div style="font-size:11px; color:#777; font-weight:400; margin-top:3px;">Haupt-Aktenzeichen per Punkt markieren (falls es eins gibt).</div></td><td>
    <table class="uebersicht projektliste"><thead><tr><th>Aktenzeichen</th><th>Kommentar</th><th class="schmal" title="Haupt-Aktenzeichen">Haupt</th><th class="schmal"></th></tr></thead>
    <tbody id="npAzZeilen"></tbody></table>
    <button type="button" class="ordner-knopf klein" data-aktion="az-zeile-hinzu">＋ Aktenzeichen</button>
  </td></tr>
  <tr class="bg-grau-h"><td class="label">Verteiler <small>(optional)</small>:
    <div style="font-size:11px; color:#777; font-weight:400; margin-top:3px;">Empfänger*innen der Begehungs- und Vorbegehungsprotokolle.</div></td><td>
    <table class="uebersicht projektliste"><thead><tr><th>Name</th><th>E-Mail</th><th class="schmal"></th></tr></thead>
    <tbody id="npVtZeilen"></tbody></table>
    <button type="button" class="ordner-knopf klein" data-aktion="vt-zeile-hinzu">＋ Empfänger*in</button>
  </td></tr>
  <tr class="bg-grau-h"><td class="label">Notizen <small>(optional)</small>:<textarea id="npNotizen" rows="2"></textarea></td><td style="vertical-align:bottom">
    <button class="ordner-knopf" data-aktion="projekt-anlegen"><span id="npKnopfText">＋ Anlegen &amp; Protokollordner wählen</span></button>
    <button class="ordner-knopf kein-druck" id="npAbbrechen" data-aktion="bearbeiten-abbrechen">Abbrechen</button>
  </td></tr>
</table></div>
<div id="uebersichtErgebnis"></div>
</div>
`;
}

// ---------- Laden + Rendern ----------

async function grundordnerFestlegen() {
  // Desktop-Programm: Grundordner ist bei der Einrichtung festgelegt –
  // der Knopf versucht nur erneut zu verbinden (z. B. nach VPN-Start).
  if (istDesktop()) { uebersichtAktualisieren(); return; }
  // Nicht verbunden, aber gespeichert? Dann per Berechtigungs-Nachfrage
  // reaktivieren (ein Klick, kein Dateidialog). Ist er schon verbunden, will
  // der Klick bewusst einen ANDEREN Ordner -> gleich der volle Dialog.
  const verbunden = await grundordnerHolen(false).catch(() => null);
  const gespeichert = verbunden ? null : await gespeicherterGrundordner().catch(() => null);
  if (gespeichert) {
    const reaktiviert = await grundordnerHolen(true);
    if (reaktiviert && await grundordnerPruefen(reaktiviert)) {
      statusText('Grundordner verbunden: ' + reaktiviert.name);
      uebersichtAktualisieren();
      return;
    }
  }
  const h = await waehleGrundordner(grundordnerPruefen);
  if (!h) return;
  statusText('Grundordner: ' + h.name);
  uebersichtAktualisieren();
}

async function uebersichtAktualisieren() {
  const ordner = await grundordnerHolen(false);
  const bereich = document.getElementById('uebersichtProjekteBereich');
  const status = document.getElementById('grundordnerStatus');
  const knopf = document.querySelector('[data-aktion="grundordner-festlegen"]');
  const hinweis = document.getElementById('projekteOhneOrdner');
  if (hinweis) hinweis.style.display = ordner ? 'none' : '';
  if (!ordner) {
    if (bereich) bereich.style.display = 'none';
    // Handle gespeichert, aber Berechtigung (noch) nicht erteilt? Dann
    // beim naechsten Klick reicht die Berechtigungs-Nachfrage – kein
    // erneutes Ordner-Suchen. Knopf und Text entsprechend anpassen.
    const gespeichert = await gespeicherterGrundordner().catch(() => null);
    if (gespeichert && gespeichert.pfad) {
      // Desktop-Programm: Pfad aus oebb-konfig.txt, aber nicht erreichbar.
      if (status) status.textContent = '⚠️ Grundordner nicht erreichbar: ' + gespeichert.pfad + ' – Netzlaufwerk / VPN verbunden?';
      if (knopf) { knopf.textContent = '🔄 Erneut verbinden'; knopf.style.display = 'inline-block'; }
    } else if (gespeichert) {
      if (status) status.textContent = '🔗 „' + gespeichert.name + '“ gespeichert – zum Verbinden anklicken.';
      if (knopf) knopf.textContent = '🔗 Grundordner „' + gespeichert.name + '“ verbinden';
    } else {
      if (status) status.textContent = bekannterPfad() ? 'Noch nicht festgelegt – bitte wählen: ' + bekannterPfad() : 'Noch nicht festgelegt.';
      if (knopf) knopf.textContent = '📂 Grundordner festlegen';
    }
    return;
  }
  if (bereich) bereich.style.display = '';
  let gekennzeichnet = await istGekennzeichnet(ordner);
  // Desktop: der Ordner steht fest in oebb-konfig.txt – Kennung ggf. nachholen.
  if (!gekennzeichnet && istDesktop() && ordner.pfad) {
    gekennzeichnet = await dateiSchreiben(ordner, KENNUNG_DATEI, kennungVorlage(ordner.pfad)).then(() => true, () => false);
    if (gekennzeichnet) await istGekennzeichnet(ordner);
  }
  if (status) {
    status.textContent = gekennzeichnet
      ? '✅ verknüpft: ' + (bekannterPfad() || ordner.name)
      : '⚠️ „' + ordner.name + '“ ist nicht als gemeinsamer Grundordner gekennzeichnet – bitte „Anderen Grundordner wählen“ und den richtigen Ordner nehmen.';
  }
  const firmenStatus = await firmenLaden(ordner);
  const hinweisStatus = await haftungshinweisLaden(ordner);
  if (hinweisStatus) firmenStatus.push(hinweisStatus);
  const logoStatus = document.getElementById('logoStatus');
  if (logoStatus) logoStatus.textContent = firmenStatus.join('\n');
  if (knopf) knopf.textContent = '📂 Anderen Grundordner wählen';
  // Desktop: kein Wechsel im Programm (nur über Neu-Installation).
  if (knopf) knopf.style.display = istDesktop() ? 'none' : '';
  const db = await dbLaden(false);
  if (!db) return;
  const anzahl = Object.keys(db.projekte).length;
  statusText(anzahl + (anzahl === 1 ? ' Projekt' : ' Projekte') + ' in der Datenbank (' + ordner.name + ').');
  neuZeichnen(db);
  teamAnzeigen();
}

function neuZeichnen(db) {
  uebersichtRendern(db);
  startRendern(db);
}

// Gewählter Status-Filter der Projekttabelle (Standard: aktuelle Projekte).
function statusFilter() {
  const sel = document.getElementById('projektStatusFilter');
  return sel ? sel.value : 'aktuell';
}

function uebersichtRendern(db) {
  const ziel = document.getElementById('uebersichtErgebnis');
  // Eigene Projekte (angemeldete Person ist hauptverantwortlich) stehen oben
  // und sind grün hinterlegt.
  const ich = aktuellerNutzer();
  const ids = projektIdsSortiert(db, statusFilter(), ich);
  if (!Object.keys(db.projekte).length) {
    ziel.innerHTML = '<p>Noch keine Projekte angelegt. Über „＋ Projekt anlegen“ starten.</p>';
    return;
  }
  if (!ids.length) {
    ziel.innerHTML = '<p>Keine Projekte mit diesem Status. <button class="ordner-knopf" data-aktion="filter-alle">Alle anzeigen</button></p>';
    return;
  }
  const statusLabel = { aktuell: '▶ Aktuell', geplant: '🕓 Geplant', abgeschlossen: '✔ Abgeschlossen' };
  let html = '<table class="uebersicht"><tr>' +
    '<th>Projekt</th><th>Projektnummer</th><th>Ort</th><th>Status</th>' +
    '<th>Σ Std./Tage</th><th class="kein-druck">Aktionen</th></tr>';

  ids.forEach((pid) => {
    const p = db.projekte[pid];
    // Kopien – die Objekte im Zustand nicht verändern. Neueste zuerst.
    const dateien = Object.keys(p.eintraege).map((k) => ({ ...p.eintraege[k], datei: k }));
    const liste = dateien
      .sort((a, b) => (b.datum || '').localeCompare(a.datum || ''))
      .map((d) => {
        const su = stundenSumme(d);
        return '<li>' + statusIcon(d) + ' ' + esc(eintragTitel(d)) +
          (d.typ === 'termin' ? '' : ' <span style="color:#777">(' + esc(d.datei) + ')</span>') +
          (su > 0 ? ' – <b>' + su + ' ' + einheit(p, true) + '</b>' : ' – <i>noch keine Stunden → Reiter „🕒 Stunden“</i>') + '</li>';
      })
      .join('');

    html += (istHauptverantwortlich(p, ich) ? '<tr class="eigenes-projekt" title="Dein Projekt (hauptverantwortlich)">' : '<tr>') +
      '<td><details><summary>' + (esc(p.name) || '<i>ohne Namen</i>') + ' <span style="color:#777">(' + dateien.length + (dateien.length === 1 ? ' Eintrag' : ' Einträge') + ')</span></summary>' +
      (dateien.length ? '<ul class="datei-liste">' + liste + '</ul>' : '<p style="font-size:11.5px">Noch keine Einträge – im Protokoll unten „⏱ In Stunden überführen“ klicken.</p>') + '</details></td>' +
      '<td>' + esc(p.projektnummer) + '</td>' +
      '<td>' + esc(p.ort) + (p.lat != null ? ' <span title="' + p.lat + ', ' + p.lng + '">📍</span>' : '') +
      (p.infos && (p.infos.auftraggeber || p.infos.baufirma || p.infos.landkreis || p.infos.behoerde || p.infos.ansprechpartner) || aktenzeichenListe(p).length || verteilerListe(p).length || p.hauptverantwortlich || p.start || p.ende
        ? '<div style="font-size:11px;color:#666">' +
          (p.infos && p.infos.auftraggeber ? 'AG: ' + esc(p.infos.auftraggeber) + ' ' : '') +
          (p.infos && p.infos.ansprechpartner ? '· AP: ' + esc(p.infos.ansprechpartner) +
            (p.infos.ansprechpartnerTelefon ? ' (Tel. ' + esc(p.infos.ansprechpartnerTelefon) + ')' : '') + ' ' : '') +
          (p.infos && p.infos.baufirma ? '· Baufirma: ' + esc(p.infos.baufirma) + ' ' : '') +
          (p.infos && p.infos.landkreis ? '· LK ' + esc(p.infos.landkreis) + ' ' : '') +
          (p.infos && p.infos.behoerde ? '· Behörde: ' + esc(p.infos.behoerde) +
            (p.infos.behoerdeTelefon ? ' (Tel. ' + esc(p.infos.behoerdeTelefon) + ')' : '') +
            (p.infos.behoerdeEmail ? ' ' + esc(p.infos.behoerdeEmail) : '') + ' ' : '') +
          azText(p) +
          (verteilerListe(p).length ? '· ✉ ' + verteilerListe(p).length + ' im Verteiler ' : '') +
          (p.hauptverantwortlich ? '· 👤 ' + esc(p.hauptverantwortlich) +
            (p.zweitverantwortlich ? ' (Vertr.: ' + esc(p.zweitverantwortlich) + ')' : '') : '') +
          (p.start || p.ende
            ? '· 📅 ' + (datumDeutsch(p.start) || '?') + ' – ' + (datumDeutsch(p.ende) || '?')
            : '') + '</div>'
        : '') + '</td>' +
      '<td class="mitte">' + statusLabel[projektStatus(p)] + '</td>' +
      '<td class="mitte"><b>' + projektSumme(p) + '</b> <span style="font-size:11px;color:#666">' + einheit(p, true) + '</span></td>' +
      '<td class="kein-druck"><div class="projekt-aktionen">' +
      '<button class="ordner-knopf" data-aktion="projekt-ordner-verknuepfen" data-pid="' + esc(pid) + '" title="' +
        (p.ordner ? 'Protokollordner: ' + esc(p.ordner.pfad || p.ordner.name) + ' – klicken zum Ändern' : 'Protokollordner wählen (Startordner für „Speichern unter…“)') + '">📂' +
        (p.ordner ? ' ' + esc(p.ordner.name) : '') + '</button>' +
      '<button class="ordner-knopf" data-aktion="projekt-bearbeiten" data-pid="' + esc(pid) + '">✎</button>' +
      (projektStatus(p) === 'abgeschlossen'
        ? '<button class="ordner-knopf" data-aktion="projekt-reaktivieren" data-pid="' + esc(pid) + '">↩ Reaktivieren</button>'
        : (p.status === 'geplant'
          ? '<button class="ordner-knopf" data-aktion="projekt-starten" data-pid="' + esc(pid) + '">▶ Starten</button>'
          : '') +
          '<button class="ordner-knopf" data-aktion="projekt-abschliessen" data-pid="' + esc(pid) + '">✔ Abschließen</button>') +
      '<button class="ordner-knopf" style="color:#a00" data-aktion="projekt-loeschen" data-pid="' + esc(pid) + '">✕</button>' +
      '</div></td></tr>';
  });
  html += '</table>';
  ziel.innerHTML = '<div style="overflow-x:auto; max-width:100%;">' + html + '</div>';
}

// "· Az. 4713-B-178/2025 (+2)" – Haupt-Aktenzeichen bzw. das erste, plus Anzahl weiterer.
function azText(p) {
  const liste = aktenzeichenListe(p);
  if (!liste.length) return '';
  const erstes = hauptAktenzeichen(p) || liste[0].az;
  return '· Az. ' + esc(erstes) + (liste.length > 1 ? ' (+' + (liste.length - 1) + ')' : '') + ' ';
}

function startRendern(db) {
  if (!document.getElementById('startZahlen')) return;
  const ids = projektIdsSortiert(db, statusFilter());
  // Protokolle und Termine zählen; Stunden und Tage getrennt summieren
  // (Projekte mit Stundensatz bzw. Tagessatz).
  const projekte = ids.map((pid) => db.projekte[pid]);
  const eintraege = summe(projekte.map((p) => Object.keys(p.eintraege).length));
  const summeFuer = (art) => summe(projekte.filter((p) => abrechnungVon(p) === art).map(projektSumme));
  const stunden = summeFuer('stunde');
  const tage = summeFuer('tag');

  // Status-Aufschlüsselung: immer über ALLE Projekte, unabhängig vom
  // Anzeigen-Filter oben – so bleibt der Gesamtüberblick sichtbar.
  const anzahl = { aktuell: 0, geplant: 0, abgeschlossen: 0 };
  Object.values(db.projekte).forEach((p) => { anzahl[projektStatus(p)] = (anzahl[projektStatus(p)] || 0) + 1; });

  const kachel = (zahl, text) => '<div class="dash-kachel"><b>' + zahl + '</b><span>' + text + '</span></div>';
  document.getElementById('startZahlen').innerHTML =
    kachel(ids.length, 'Projekte') +
    kachel(eintraege, 'Einträge') +
    kachel(stunden, 'Σ Stunden') +
    (tage ? kachel(tage, 'Σ Tage') : '') +
    kachel(anzahl.aktuell, '▶ Aktuell') +
    kachel(anzahl.geplant, '🕓 Geplant') +
    kachel(anzahl.abgeschlossen, '✔ Abgeschlossen');
}

// ---------- Initialisierung ----------

export function uebersichtTabInit(mount) {
  const uebersicht = reiterAnlegen(mount, 'tab-uebersicht', uebersichtTabHtml(), true);
  const projekte = reiterAnlegen(mount, 'tab-projekte', projekteTabHtml(), false);

  // Untermodule verdrahten. Jedes hört selbst auf seine Section, nur nach
  // seinen eigenen data-aktion-Werten filternd – keine Überschneidung.
  teamInit(uebersicht);
  projektformularInit(projekte);
  projektlistenInit(projekte);
  shapefilesInit(projekte);
  // Wenn das Formular etwas an der DB ändert, hier neu zeichnen (statt
  // dass projektformular.js dashboard.js importieren müsste).
  setAufAenderung(neuZeichnen);

  const klick = (e) => {
    const btn = e.target.closest('[data-aktion]');
    if (!btn) return;
    const pid = btn.dataset.pid;
    switch (btn.dataset.aktion) {
      case 'grundordner-festlegen': grundordnerFestlegen(); break;
      case 'projekt-ordner-verknuepfen': projektOrdnerVerknuepfen(pid); break;
      case 'projekt-bearbeiten': projektBearbeiten(pid); break;
      case 'projekt-loeschen': projektLoeschenMitBestaetigung(pid); break;
      case 'projekt-abschliessen': projektStatusSetzen(pid, 'abgeschlossen'); break;
      case 'projekt-starten': projektStatusSetzen(pid, 'aktuell'); break;
      case 'projekt-reaktivieren': projektStatusSetzen(pid, 'aktuell'); break;
      case 'filter-alle': {
        const sel = document.getElementById('projektStatusFilter');
        if (sel) { sel.value = 'alle'; neuZeichnen(dbHolen()); }
        break;
      }
    }
  };
  uebersicht.addEventListener('click', klick);
  projekte.addEventListener('click', klick);

  // Anderer Filter bzw. andere angemeldete Person („Ich bin“): neu zeichnen.
  const wechsel = (e) => {
    if (!['projektStatusFilter', 'nutzerAuswahl'].includes(e.target.id)) return;
    const db = dbHolen();
    if (db) neuZeichnen(db);
  };
  uebersicht.addEventListener('change', wechsel);
  projekte.addEventListener('change', wechsel);
}

// Wird beim Wechsel auf den Übersicht- oder Projekte-Reiter aufgerufen
// (siehe ui/tabs.js tabWechselHook), auch beim ersten Laden der App.
export function uebersichtBeiAnzeigeAktualisieren(id) {
  if (id === 'tab-uebersicht' || id === 'tab-projekte') uebersichtAktualisieren();
}
