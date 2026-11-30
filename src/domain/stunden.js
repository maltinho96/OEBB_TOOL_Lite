// Reine Rechenlogik rund um Stunden – KEINE DOM-Zugriffe.
// Dadurch in tests/ ohne Browser prüfbar.

import { MONATE, TYP_NAMEN } from '../config/konstanten.js';

// Statussymbol eines Eintrags: hat Stunden / nur Protokoll.
export function statusIcon(e) {
  return stundenSumme(e) > 0 ? '🕒' : '📄';
}

// Lesbarer Titel eines Eintrags (Klartext, vor dem Einsetzen in HTML escapen):
//   „Begehung Nr. 04 · 24.11.2026“ bzw. „Weiterer Termin · 26.11.2026 – Abstimmung UNB“
export function eintragTitel(e) {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(e.datum || '');
  const datum = d ? d[3] + '.' + d[2] + '.' + d[1] : '';
  return (TYP_NAMEN[e.typ] || e.typ || 'Eintrag') +
    (e.nummer ? ' Nr. ' + e.nummer : '') +
    (datum ? ' · ' + datum : '') +
    (e.typ === 'termin' && e.bezeichnung ? ' – ' + e.bezeichnung : '');
}

// Summe aller Stunden eines Eintrags.
export function stundenSumme(e) {
  return (e.stunden || []).reduce((a, z) => a + (parseFloat(z.std) || 0), 0);
}

// Abrechnung eines Projekts: 'stunde' (Standard) oder 'tag'.
export function abrechnungVon(p) {
  return p && p.abrechnung === 'tag' ? 'tag' : 'stunde';
}
// Einheit für Überschriften/Summen.
export function einheit(p, kurz) {
  return abrechnungVon(p) === 'tag' ? 'Tage' : kurz ? 'Std.' : 'Stunden';
}

// Vorschlagszeilen für einen Eintrag.
//   Stundensatz: je Begehungstag eine AD-Zeile (Außendienst) + eine ID-Zeile
//                (Innendienst)
//   Tagessatz:   je Begehungstag EINE Zeile mit Außen- und Innendienst
export function stVorschlag(eintrag, abrechnung) {
  const nr = eintrag.nummer
    ? (String(eintrag.nummer).length < 2 ? '0' + eintrag.nummer : String(eintrag.nummer))
    : '';
  const praefix = nr ? nr + '.ÖBB' : 'ÖBB';
  const vb = eintrag.typ === 'vorbegehung' ? ' + Vorbegehung' : '';
  const tage = [eintrag.datum, eintrag.datum2].filter(Boolean);
  if (!tage.length) tage.push('');
  // Nachgetragener Termin (kein Protokoll): ohne „Protokollerstellung“.
  if (eintrag.typ === 'termin') {
    const t = eintrag.bezeichnung || 'Termin';
    if (abrechnung === 'tag') return tage.map((d) => ({ std: '', datum: d, beschreibung: t + ' – AD + ID inkl. An- und Abfahrt, Emails, Telefonate' }));
    return [
      ...tage.map((d) => ({ std: '', datum: d, beschreibung: t + ' – AD inkl. An- und Abfahrt' })),
      { std: '', datum: tage[tage.length - 1], beschreibung: t + ' – ID Nachbereitung inkl. Emails, Telefonate' },
    ];
  }
  if (abrechnung === 'tag') {
    return tage.map((d) => ({
      std: '',
      datum: d,
      beschreibung: praefix + ' AD + ID inkl. An- und Abfahrt' + vb + ', Protokollerstellung, Emails, Telefonate mit AG, Amt, etc.',
    }));
  }
  return [
    ...tage.map((d) => ({ std: '', datum: d, beschreibung: praefix + ' AD inkl. An- und Abfahrt' + vb })),
    { std: '', datum: tage[tage.length - 1], beschreibung: praefix + ' ID Protokollerstellung inkl. Emails, Telefonate mit AG, Amt, etc.' },
  ];
}

// Alle Stundenzeilen eines Projekts (nur mit Std > 0), nach Datum sortiert.
export function projektStundenzeilen(p) {
  const zeilen = [];
  Object.keys(p.eintraege).forEach((datei) => {
    (p.eintraege[datei].stunden || []).forEach((z, idx) => {
      if (parseFloat(z.std)) {
        zeilen.push({
          std: parseFloat(z.std),
          datum: z.datum || '',
          beschreibung: z.beschreibung || '',
          datei,
          idx,
        });
      }
    });
  });
  zeilen.sort((a, b) => a.datum.localeCompare(b.datum));
  return zeilen;
}

// Zeilen nach Monat (Schlüssel "JJJJ-MM" bzw. "ohne-Datum") gruppieren.
export function nachMonat(zeilen) {
  const monate = {};
  zeilen.forEach((z) => {
    const key = z.datum ? z.datum.slice(0, 7) : 'ohne-Datum';
    (monate[key] = monate[key] || []).push(z);
  });
  return monate;
}

// Lesbarer Monatsname aus dem Schlüssel.
export function monatsName(key) {
  if (key === 'ohne-Datum') return 'ohne Datum';
  return MONATE[parseInt(key.slice(5, 7), 10) - 1] + ' ' + key.slice(0, 4);
}

// SM-Nr. für den Stundennachweis: exakt das, was beim Projekt-Anlegen
// als Projektnummer eingetragen wurde – keine Umformung.
export function smNummer(p) {
  return p.projektnummer || '';
}
