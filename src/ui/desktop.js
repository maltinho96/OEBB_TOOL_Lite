// Nur im Desktop-Programm (Tauri):
//  - externe Links und mailto: im Standardprogramm öffnen (Browser, Outlook)
//  - beim Start auf GitHub nach einer neuen Version suchen und anbieten
//  - Versionsnummer in der Statuszeile

import { istDesktop } from '../core/storage/index.js';
import { einrichtungPruefen } from './einrichtung.js';
import { istAndroidApp, androidDruckEinrichten } from '../core/android.js';

export function externOeffnen(url) {
  if (istDesktop() && window.__TAURI__.opener) {
    return window.__TAURI__.opener.openUrl(url);
  }
  window.location.href = url;
  return Promise.resolve();
}

const updateFrage = (version, notizen) => window.confirm('Neue Version des ÖBB-Tools verfügbar: ' + version +
  (notizen ? '\n\n' + notizen : '') + '\n\nJetzt installieren? (Das Programm startet danach neu.)');

async function updateAusfuehren(installieren) {
  try {
    await installieren();
    await window.__TAURI__.process.relaunch();
  } catch (e) {
    alert('Update fehlgeschlagen:\n' + (e && e.message ? e.message : e));
  }
}

// Portable Windows-Version (ohne Installer, keine Admin-Rechte): das
// Programm tauscht seine .exe selbst aus (siehe lib.rs).
async function portabelUpdate() {
  const aufruf = window.__TAURI__.core.invoke;
  let u;
  try {
    u = await aufruf('portabel_pruefen');
  } catch {
    return; // offline o. ä.
  }
  if (u && updateFrage(u.version, u.notizen)) await updateAusfuehren(() => aufruf('portabel_installieren'));
}

async function nachUpdateSuchen() {
  const u = window.__TAURI__.updater;
  // Ubuntu: Updates kommen über apt (sudo apt upgrade), nicht über das Programm.
  if (!u || /linux/i.test(navigator.userAgent)) return;
  if (await window.__TAURI__.core.invoke('ist_portabel').catch(() => false)) return portabelUpdate();
  let update;
  try {
    update = await u.check();
  } catch {
    return; // offline o. ä. – beim nächsten Start wieder
  }
  if (update && updateFrage(update.version, update.body)) await updateAusfuehren(() => update.downloadAndInstall());
}

// Browser (GitHub Pages): als App installierbar + offline nutzbar machen.
function appModusStarten() {
  // Android-App: alles liegt schon in der APK – kein Service Worker nötig.
  if (istAndroidApp()) {
    document.documentElement.classList.add('android-app');
    androidDruckEinrichten();
    return;
  }
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return;
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

export function desktopInit() {
  if (!istDesktop()) { appModusStarten(); return; }
  document.documentElement.classList.add('desktop');
  // Links mit target="_blank" (z. B. DIN-Normen in den Grundlagen) und
  // http(s)-Links nach außen im Standardbrowser öffnen.
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a) return;
    const href = a.getAttribute('href');
    if (/^(https?:|mailto:)/i.test(href) && (a.target === '_blank' || !href.startsWith(location.origin))) {
      e.preventDefault();
      externOeffnen(href);
    }
  });
  einrichtungPruefen().then((laeuft) => { if (!laeuft) setTimeout(nachUpdateSuchen, 3000); });
}
