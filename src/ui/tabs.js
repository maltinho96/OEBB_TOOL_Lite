// Reiter-Umschaltung. Originalgetreu aus tabZeigen()/protokolleZeigen()
// portiert – hier die einzige Stelle, die direkt auf .tab/.tab-knopf/
// .sub-knopf/#unterleiste zugreift.

import { PROTOKOLL_TABS } from '../config/konstanten.js';

// Neuen Reiter (<section class="tab">) in den Mount-Punkt hängen.
export function reiterAnlegen(mount, id, html, aktiv) {
  const section = document.createElement('section');
  section.className = aktiv ? 'tab aktiv' : 'tab';
  section.id = id;
  section.innerHTML = html;
  mount.appendChild(section);
  return section;
}

// Merkt sich den zuletzt gezeigten Protokoll-Reiter, damit der
// "📄 Protokolle"-Knopf dorthin zurueckspringt.
let letzterProtokollTab = 'tab-protokoll';

// Hooks, die bei jedem Reiterwechsel aufgerufen werden (id als Argument).
// Ersetzt das _tabZeigenAlt-Wrapper-Pattern des Originals: statt tabZeigen
// global zu ueberschreiben, registrieren sich ui/karte.js, ui/stundentabelle.js
// und ui/dashboard.js hier, um bei Bedarf nachzuladen (z. B. Karte beim
// Oeffnen des Karten-Reiters aktualisieren).
const wechselHooks = [];
export function tabWechselHook(fn) {
  wechselHooks.push(fn);
}

export function tabZeigen(id) {
  document.querySelectorAll('.tab').forEach((t) => {
    t.classList.toggle('aktiv', t.id === id);
  });
  document.querySelectorAll('.tab-knopf').forEach((b) => {
    b.classList.toggle('aktiv', b.dataset.tab === id);
  });

  const istProt = PROTOKOLL_TABS.includes(id);
  const ul = document.getElementById('unterleiste');
  if (ul) ul.style.display = istProt ? 'flex' : 'none';

  const kp = document.getElementById('knopfProtokolle');
  if (kp) kp.classList.toggle('aktiv', istProt);

  // "Speichern unter…", "Laden" und "PDF" wirken auf den aktiven Protokoll-
  // Reiter und sind außerhalb (Übersicht/Karte/Stunden) sinnlos.
  const pw = document.getElementById('protokollWerkzeuge');
  if (pw) pw.style.display = istProt ? 'flex' : 'none';

  if (istProt) letzterProtokollTab = id;

  document.querySelectorAll('.sub-knopf').forEach((b) => {
    b.classList.toggle('aktiv', b.dataset.tab === id);
  });

  window.scrollTo(0, 0);

  wechselHooks.forEach((fn) => fn(id));
}

// Den gerade offenen Reiter mit frischen Daten neu zeichnen (für den
// zentralen Aktualisieren-Knopf, ui/aktualisieren.js) – ohne zu scrollen.
export function aktivenReiterNeuZeigen() {
  const aktiv = document.querySelector('.tab.aktiv');
  if (aktiv) wechselHooks.forEach((fn) => fn(aktiv.id));
}

// Springt zum zuletzt aktiven Protokoll-Reiter (Knopf "📄 Protokolle").
function protokolleZeigen() {
  tabZeigen(letzterProtokollTab);
}

// Verdrahtet alle [data-tab]-Knoepfe (Haupt- und Unterleiste) sowie den
// "📄 Protokolle"-Knopf per Klassenselektor auf tabZeigen/protokolleZeigen.
export function tabsInit() {
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => tabZeigen(btn.dataset.tab));
  });
  const kp = document.getElementById('knopfProtokolle');
  if (kp) kp.addEventListener('click', protokolleZeigen);
}
