// Reine Rechenlogik rund um Stunden – KEINE DOM-Zugriffe.
// Dadurch ohne Browser prüfbar.

import { MONATE, TYP_NAMEN } from '../config/konstanten.js';
import { datumDeutsch, zweistellig } from '../core/util.js';

// Statussymbol eines Eintrags: hat Stunden / nur Protokoll.
export function statusIcon(e) {
  return stundenSumme(e) > 0 ? '🕒' : '📄';
}

// Lesbarer Titel eines Eintrags (Klartext, vor dem Einsetzen in HTML escapen):
//   „Begehung Nr. 04 · 24.11.2026“ bzw. „Weiterer Termin · 26.11.2026 – Abstimmung UNB“
export function eintragTitel(e) {
  const datum = datumDeutsch(e.datum);
  return (TYP_NAMEN[e.typ] || e.typ || 'Eintrag') +
    (e.nummer ? ' Nr. ' + e.nummer : '') +
    (datum ? ' · ' + datum : '') +
    (e.typ === 'termin' && e.bezeichnung ? ' – ' + e.bezeichnung : '');
}

// Zahlen addieren, ohne dass Rundungsreste stehen bleiben (1,1 + 2,2 ergibt
// im Rechner sonst 3,3000000000000003).
export function summe(zahlen) {
  return Math.round(zahlen.reduce((a, z) => a + (parseFloat(z) || 0), 0) * 100) / 100;
}

// Summe aller Stunden eines Eintrags.
export function stundenSumme(e) {
  return summe((e.stunden || []).map((z) => z.std));
}

// Summe aller Stunden (bzw. Tage) eines Projekts.
export function projektSumme(p) {
  return summe(Object.values((p && p.eintraege) || {}).map(stundenSumme));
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
  const nr = zweistellig(eintrag.nummer);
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

// Stundenzeilen eines Projekts für die Monatsauswahl im Export: mkey =
// Schlüssel aus nachMonat() oder 'alle'. Ergebnis wie nachMonat().
export function zeilenFuerMonat(p, mkey) {
  const alle = nachMonat(projektStundenzeilen(p));
  if (!mkey || mkey === 'alle') return alle;
  return alle[mkey] ? { [mkey]: alle[mkey] } : {};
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
