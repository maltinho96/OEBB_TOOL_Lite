// Beschriftung dicht stehender Objekte (z. B. Baumnummern) ohne Überdecken.
// Reine Rechnung in Bildschirm-Pixeln – KEINE DOM-/Leaflet-Zugriffe.
//
// Dichte Reihen (Bäume näher als 16 px, ungefähr auf einer Linie) bekommen
// geordnete Schilder links und rechts der Reihe, gleichmäßig verteilt, in
// Nummern-Reihenfolge; reicht der Platz nicht, fortlaufende Gruppen („54–58“).
// Alle übrigen Nummern (gierig, der Reihe nach):
//   1. direkt neben dem Punkt (rechts, links, oben, unten, schräg)
//   2. etwas abgerückt quer zur Baumreihe (beide Seiten), mit Führungslinie
//   3. passt nirgends: wird an die nächste platzierte Nummer angehängt
//      („54–58“ bei fortlaufenden Nummern, sonst „54, 57 …“)
// Hindernisse sind die schon gesetzten Schilder und alle Punkte.

const ZELLE = 48; // Rastergröße für die schnelle Überlappungs-Suche (px)
const PUNKT_RAND = 7;  // px – Schutzzone um jeden Punkt (Kreis r=4 + ~3 px Luft)
const SCHILD_LUFT = 2; // px – mindestens so viel Platz zwischen zwei Schildern

function ueberlappt(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

// Einfaches Raster: Rechteck -> Zellen, damit nicht jedes Schild gegen alle
// anderen geprüft werden muss.
function raster() {
  const zellen = new Map();
  const schluessel = (cx, cy) => cx + ',' + cy;
  const zellenVon = (r, fn) => {
    for (let cx = Math.floor(r.x / ZELLE); cx <= Math.floor((r.x + r.w) / ZELLE); cx++) {
      for (let cy = Math.floor(r.y / ZELLE); cy <= Math.floor((r.y + r.h) / ZELLE); cy++) fn(schluessel(cx, cy));
    }
  };
  return {
    rein(r) { zellenVon(r, (k) => { if (!zellen.has(k)) zellen.set(k, []); zellen.get(k).push(r); }); },
    frei(r, ausser) {
      const g = { x: r.x - SCHILD_LUFT, y: r.y - SCHILD_LUFT, w: r.w + 2 * SCHILD_LUFT, h: r.h + 2 * SCHILD_LUFT };
      let ok = true;
      zellenVon(g, (k) => {
        if (!ok) return;
        for (const o of zellen.get(k) || []) if (o !== ausser && ueberlappt(g, o)) { ok = false; return; }
      });
      return ok;
    },
  };
}

// Richtung der Baumreihe am Punkt i (aus den nächsten Nachbarn) als
// Einheitsvektor; quer dazu wird beim Abrücken zuerst gesucht.
function reihenRichtung(punkte, i) {
  const p = punkte[i];
  const nachbarn = punkte
    .map((q, j) => ({ q, d: j === i ? Infinity : (q.x - p.x) ** 2 + (q.y - p.y) ** 2 }))
    .sort((a, b) => a.d - b.d)
    .slice(0, 4)
    .filter((n) => n.d < 80 * 80);
  if (!nachbarn.length) return null;
  // Hauptrichtung (2D-Hauptkomponente) der Nachbarn
  let sxx = 0; let syy = 0; let sxy = 0;
  nachbarn.forEach(({ q }) => { const dx = q.x - p.x; const dy = q.y - p.y; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; });
  const winkel = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return { x: Math.cos(winkel), y: Math.sin(winkel) };
}

// ---------- Dichte Baumreihen: Schilder geordnet an beiden Seiten ----------
const DICHT = 16;     // px – Nachbarn näher als das bilden eine Reihe
const ABSTAND = 10;   // px – Schilder neben der Reihe
const LUECKE = 3;     // px – zwischen zwei Schildern
const UEBERSTAND = 40; // px – so weit dürfen Schilder über die Reihenenden hinaus

// Gruppen dicht stehender Punkte (Union-Find über ein Raster).
function dichteGruppen(punkte) {
  const eltern = punkte.map((_, i) => i);
  const wurzel = (i) => { while (eltern[i] !== i) { eltern[i] = eltern[eltern[i]]; i = eltern[i]; } return i; };
  const zellen = new Map();
  punkte.forEach((p, i) => {
    const k = Math.floor(p.x / DICHT) + ',' + Math.floor(p.y / DICHT);
    if (!zellen.has(k)) zellen.set(k, []);
    zellen.get(k).push(i);
  });
  punkte.forEach((p, i) => {
    const cx = Math.floor(p.x / DICHT); const cy = Math.floor(p.y / DICHT);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      (zellen.get((cx + dx) + ',' + (cy + dy)) || []).forEach((j) => {
        if (j > i && (punkte[j].x - p.x) ** 2 + (punkte[j].y - p.y) ** 2 < DICHT * DICHT) eltern[wurzel(j)] = wurzel(i);
      });
    }
  });
  const gruppen = new Map();
  punkte.forEach((_, i) => { const r = wurzel(i); if (!gruppen.has(r)) gruppen.set(r, []); gruppen.get(r).push(i); });
  return [...gruppen.values()];
}

// Hauptachse einer Punktgruppe; null, wenn sie keine (ungefähre) Linie ist.
function achse(pkt) {
  const mx = pkt.reduce((a, p) => a + p.x, 0) / pkt.length;
  const my = pkt.reduce((a, p) => a + p.y, 0) / pkt.length;
  let sxx = 0; let syy = 0; let sxy = 0;
  pkt.forEach((p) => { sxx += (p.x - mx) ** 2; syy += (p.y - my) ** 2; sxy += (p.x - mx) * (p.y - my); });
  const w = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const d = { x: Math.cos(w), y: Math.sin(w) };
  const n = { x: -d.y, y: d.x };
  let quer = 0;
  pkt.forEach((p) => { quer = Math.max(quer, Math.abs((p.x - mx) * n.x + (p.y - my) * n.y)); });
  return quer > 12 ? null : { mx, my, d, n };
}

// 1D-Verteilung: Schilder möglichst an ihrer Wunschposition, ohne Überlappung,
// innerhalb [von, bis].
function verteilen(liste, von, bis) {
  for (let k = 0; k < liste.length; k++) {
    const v = liste[k - 1];
    liste[k].pos = k ? Math.max(liste[k].wunsch, v.pos + (v.e + liste[k].e) / 2 + LUECKE) : Math.max(liste[k].wunsch, von + liste[k].e / 2);
  }
  for (let k = liste.length - 1; k >= 0; k--) {
    const n = liste[k + 1];
    const grenze = n ? n.pos - (n.e + liste[k].e) / 2 - LUECKE : bis - liste[k].e / 2;
    liste[k].pos = Math.min(liste[k].pos, grenze);
  }
}

// Beschriftet eine dichte Reihe; gibt die Schilder zurück (oder null, wenn
// es keine Reihe ist).
function reiheBeschriften(punkte, idx, breiteVon, hoehe, r) {
  const a = achse(idx.map((i) => punkte[i]));
  if (!a) return null;
  const t = (p) => (p.x - a.mx) * a.d.x + (p.y - a.my) * a.d.y;
  const sortiert = [...idx].sort((i, j) => t(punkte[i]) - t(punkte[j]) || (Number(punkte[i].text) - Number(punkte[j].text)));
  const von = t(punkte[sortiert[0]]) - UEBERSTAND;
  const bis = t(punkte[sortiert[sortiert.length - 1]]) + UEBERSTAND;
  const laenge = (w) => Math.abs(a.d.x) * w + Math.abs(a.d.y) * hoehe;  // Ausdehnung entlang der Reihe
  const tiefe = (w) => Math.abs(a.n.x) * w + Math.abs(a.n.y) * hoehe;   // quer dazu

  // Kleinste Gruppengröße, bei der beide Seiten in die verfügbare Länge passen.
  for (let g = 1; g <= sortiert.length; g++) {
    const gruppen = [];
    for (let k = 0; k < sortiert.length; k += g) gruppen.push(sortiert.slice(k, k + g));
    const schilder = gruppen.map((gr, k) => {
      const text = gr.length > 1 ? nummernText(gr.map((i) => punkte[i].text)) : punkte[gr[0]].text;
      const w = breiteVon(text);
      const mitte = gr[Math.floor((gr.length - 1) / 2)];
      return { gr, text, w, e: laenge(w), seite: k % 2 ? -1 : 1, wunsch: t(punkte[mitte]), punkt: mitte };
    });
    const passt = [1, -1].every((seite) => {
      const s = schilder.filter((x) => x.seite === seite);
      return s.reduce((sum, x) => sum + x.e + LUECKE, 0) <= bis - von;
    });
    if (!passt && g < sortiert.length) continue;
    [1, -1].forEach((seite) => verteilen(schilder.filter((x) => x.seite === seite), von, bis));
    // Quer zur Reihe so weit nach außen rücken, bis das Schild keinen Punkt
    // (und kein anderes Schild) verdeckt – erst die eigene Seite, dann die
    // andere. Entlang der Reihe überlappen sich die Schilder einer Seite nie
    // (verteilen), egal wie weit außen sie stehen.
    const rechteck = (x, seite, q) => {
      const cx = a.mx + a.d.x * x.pos + a.n.x * seite * q;
      const cy = a.my + a.d.y * x.pos + a.n.y * seite * q;
      return { x: cx - x.w / 2, y: cy - hoehe / 2, w: x.w, h: hoehe, cx, cy };
    };
    return schilder.map((x) => {
      const p = punkte[x.punkt];
      const basis = ABSTAND + tiefe(x.w) / 2;
      let b = null;
      for (const seite of [x.seite, -x.seite]) {
        for (let q = basis; q <= basis + 60 && !b; q += 5) {
          const kand = rechteck(x, seite, q);
          if (r.frei(kand)) b = kand;
        }
        if (b) break;
      }
      if (!b) b = rechteck(x, x.seite, basis);
      const schild = { x: b.x, y: b.y, w: x.w, h: hoehe, text: x.text, punkt: x.punkt, linie: [p.x, p.y, b.cx, b.cy] };
      r.rein(schild);
      return schild;
    });
  }
  return null;
}

// Fortlaufende Zahlen zusammenfassen: [54,55,56,58] -> "54–56, 58"
export function nummernText(liste) {
  const zahlen = liste.map((t) => (/^\d+$/.test(t) ? Number(t) : null));
  if (zahlen.some((z) => z === null)) {
    return liste.length > 3 ? liste.slice(0, 3).join(', ') + ' …' : liste.join(', ');
  }
  const sortiert = [...new Set(zahlen)].sort((a, b) => a - b);
  const teile = [];
  for (let i = 0; i < sortiert.length; i++) {
    let j = i;
    while (j + 1 < sortiert.length && sortiert[j + 1] === sortiert[j] + 1) j++;
    teile.push(j > i ? sortiert[i] + '–' + sortiert[j] : String(sortiert[i]));
    i = j;
  }
  return teile.length > 3 ? teile.slice(0, 3).join(', ') + ' …' : teile.join(', ');
}

// punkte: [{ x, y, text }] in Pixeln; groesse: { w, h } der Karte;
// breiteVon(text) -> Schildbreite in px; hoehe: Schildhöhe in px.
// Ergebnis: [{ x, y, w, h, text, punkt, linie }] – x/y = linke obere Ecke
// des Schilds, linie = [x1, y1, x2, y2] oder null.
export function beschriftungPlatzieren(punkte, groesse, breiteVon, hoehe = 14) {
  const r = raster();
  // Alle Punkte sind Hindernisse – mit Schutzrand, damit Schilder Luft lassen.
  const punktBox = punkte.map((p) => ({ x: p.x - PUNKT_RAND, y: p.y - PUNKT_RAND, w: 2 * PUNKT_RAND, h: 2 * PUNKT_RAND }));
  punktBox.forEach((b) => r.rein(b));
  const imBild = (b) => b.x >= 0 && b.y >= 0 && b.x + b.w <= groesse.w && b.y + b.h <= groesse.h;

  const gesetzt = [];
  const uebrig = [];
  const fertig = []; // Schilder der dichten Reihen (schon endgültig)
  const inReihe = new Set();
  dichteGruppen(punkte).filter((g) => g.length >= 3).forEach((g) => {
    const schilder = reiheBeschriften(punkte, g, breiteVon, hoehe, r);
    if (!schilder) return;
    g.forEach((i) => inReihe.add(i));
    schilder.forEach((sch) => fertig.push(sch));
  });
  // Übrige Punkte von oben links nach unten rechts.
  const reihenfolge = punkte.map((p, i) => i).filter((i) => !inReihe.has(i))
    .sort((a, b) => (punkte[a].y - punkte[b].y) || (punkte[a].x - punkte[b].x));

  reihenfolge.forEach((i) => {
    const p = punkte[i];
    const w = breiteVon(p.text);
    const h = hoehe;
    const eigen = punktBox[i];
    // Stufe 1: direkt daneben
    const d = PUNKT_RAND + SCHILD_LUFT;
    const nah = [
      [d, -h / 2], [-d - w, -h / 2], [-w / 2, -h - d], [-w / 2, d],
      [d - 2, -h - d + 2], [d - 2, d - 2], [-d + 2 - w, -h - d + 2], [-d + 2 - w, d - 2],
    ].map(([dx, dy]) => ({ x: p.x + dx, y: p.y + dy, w, h, linie: null }));
    // Stufe 2: abgerückt mit Führungslinie – nur QUER zur Baumreihe (beide
    // Seiten), damit ordentliche Schilderreihen statt kreuzender Linien
    // entstehen. Ohne erkennbare Reihe: rundherum.
    const reihe = reihenRichtung(punkte, i);
    let winkel;
    if (reihe) {
      const quer = Math.atan2(reihe.x, -reihe.y); // Normale zur Reihe
      const grad = (g) => (g * Math.PI) / 180;
      winkel = [0, 15, -15, 30, -30].flatMap((g) => [quer + grad(g), quer + Math.PI + grad(g)]);
    } else {
      winkel = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => (k / 8) * 2 * Math.PI);
    }
    const weit = [];
    [22, 36].forEach((abstand) => winkel.forEach((a) => {
      const cx = p.x + Math.cos(a) * (abstand + w / 2 * Math.abs(Math.cos(a)));
      const cy = p.y + Math.sin(a) * (abstand + h / 2 * Math.abs(Math.sin(a)));
      weit.push({ x: cx - w / 2, y: cy - h / 2, w, h, linie: [p.x, p.y, cx, cy] });
    }));
    const kandidaten = [...nah, ...weit];
    // Am Kartenrand lieber etwas über den Rand ragen als zusammenfassen.
    const treffer = kandidaten.find((b) => imBild(b) && r.frei(b, eigen)) || kandidaten.find((b) => r.frei(b, eigen));
    if (treffer) {
      const schild = { ...treffer, texte: [p.text], punkt: i };
      r.rein(schild);
      gesetzt.push(schild);
    } else {
      uebrig.push(i);
    }
  });

  // Stufe 3: Rest an die nächste gesetzte Nummer hängen.
  uebrig.forEach((i) => {
    const p = punkte[i];
    let best = null; let bestD = Infinity;
    gesetzt.forEach((s) => {
      const q = punkte[s.punkt];
      const d = (q.x - p.x) ** 2 + (q.y - p.y) ** 2;
      if (d < bestD) { bestD = d; best = s; }
    });
    if (best && bestD < 90 * 90) best.texte.push(p.text);
  });

  return fertig.concat(gesetzt.map((s) => {
    const text = s.texte.length > 1 ? nummernText(s.texte) : s.texte[0];
    const w = s.texte.length > 1 ? breiteVon(text) : s.w;
    return { x: s.x, y: s.y, w, h: s.h, text, punkt: s.punkt, linie: s.linie };
  }));
}
