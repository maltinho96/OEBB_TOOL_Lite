// Desktop-Hülle für das ÖBB-Tool.
//
// Die Oberfläche ist dieselbe Web-App wie auf GitHub Pages. Statt der
// File System Access API des Browsers greift sie hier über die Befehle unten
// direkt auf Ordner zu (src/core/storage/tauri.js). Der Grundordner steht in
// oebb-konfig.txt – damit muss niemand mehr einen Ordner auswählen.
//
// oebb-konfig.txt wird gesucht:
//   1. neben dem Programm (z. B. von der IT für alle hinterlegt)
//   2. im Einstellungsordner des Benutzers (Windows: %APPDATA%\de.nettec.oebbtool\,
//      Ubuntu: ~/.config/de.nettec.oebbtool/) – legt die Einrichtung an
//   (Ubuntu zusätzlich zuerst: /etc/oebb-tool/oebb-konfig.txt)
// Inhalt:  Grundordner=\\server\Projekte\ÖBB

use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use serde::Serialize;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

// ---------- Zugriffsschutz ----------
//
// Die Oberfläche (Web-Inhalt) darf NICHT auf beliebige Pfade zugreifen.
// Erlaubt sind nur:
//   - der Grundordner aus oebb-konfig.txt
//   - Ordner, die der Mensch in einem Ordner-Dialog gewählt hat (die Dialoge
//     öffnet dieses Programm selbst, nicht die Oberfläche)
//   - einzelne Dateien aus einem Datei-/Speichern-Dialog (Logo, Protokoll)
// So bleibt der Schaden begrenzt, selbst wenn fremder Code in die Oberfläche
// gelangen sollte.
#[derive(Default)]
struct Zugriff {
    wurzeln: Mutex<Vec<PathBuf>>,
    dateien: Mutex<Vec<PathBuf>>,
}

fn wurzel_merken(z: &Zugriff, pfad: &str) {
    let mut w = z.wurzeln.lock().unwrap();
    let roh = PathBuf::from(pfad);
    if let Ok(echt) = fs::canonicalize(&roh) {
        if !w.contains(&echt) {
            w.push(echt);
        }
    }
    if !w.contains(&roh) {
        w.push(roh);
    }
}

// Gibt den Pfad als Text zurück (so geht er an die Oberfläche).
fn datei_merken(z: &Zugriff, pfad: &Path) -> String {
    let mut d = z.dateien.lock().unwrap();
    if !d.iter().any(|x| x == pfad) {
        d.push(pfad.to_path_buf());
    }
    pfad.display().to_string()
}

fn ordner_erlaubt(z: &Zugriff, ordner: &str) -> Result<(), String> {
    let roh = Path::new(ordner);
    if roh.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err("Ungültiger Pfad".into());
    }
    let w = z.wurzeln.lock().unwrap();
    // Wenn der Ordner erreichbar ist, zählt sein echter Pfad (Verknüpfungen
    // aufgelöst); sonst (z. B. Netzlaufwerk gerade weg) der angegebene.
    let ok = match fs::canonicalize(roh) {
        Ok(echt) => w.iter().any(|r| echt.starts_with(r)),
        Err(_) => w.iter().any(|r| roh.starts_with(r)),
    };
    if ok {
        Ok(())
    } else {
        Err(format!("Kein Zugriff auf {ordner} (Ordner ist nicht freigegeben)"))
    }
}

fn datei_erlaubt(z: &Zugriff, pfad: &str) -> Result<(), String> {
    if z.dateien.lock().unwrap().iter().any(|d| d == Path::new(pfad)) {
        Ok(())
    } else {
        Err(format!("Kein Zugriff auf {pfad} (Datei wurde nicht im Dialog gewählt)"))
    }
}

// Hinweis zu den Befehlen: Alles, was Dateien anfasst, ist als
// #[tauri::command(async)] markiert und läuft damit NICHT im Fenster-Thread.
// Sonst friert das ganze Fenster ein, solange ein langsames Netzlaufwerk (VPN)
// auf sich warten lässt.

const KONFIG_DATEI: &str = "oebb-konfig.txt";

fn fehler<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

// Datei in einem freigegebenen Ordner (prüft Freigabe und Dateinamen).
fn erlaubter_pfad(z: &Zugriff, ordner: &str, name: &str) -> Result<PathBuf, String> {
    ordner_erlaubt(z, ordner)?;
    pfad_in(ordner, name)
}

// Nur einfache Dateinamen – kein "..", keine Pfadtrenner.
fn pfad_in(ordner: &str, name: &str) -> Result<PathBuf, String> {
    if name.is_empty() || name.contains('/') || name.contains('\\') || name == "." || name == ".." {
        return Err(format!("Ungültiger Dateiname: {name}"));
    }
    Ok(Path::new(ordner).join(name))
}

fn konfig_kandidaten(app: &tauri::AppHandle) -> Vec<PathBuf> {
    let mut v = Vec::new();
    // Linux: zentral für alle Benutzer des Rechners (vom Admin hinterlegt)
    #[cfg(target_os = "linux")]
    v.push(PathBuf::from("/etc/oebb-tool").join(KONFIG_DATEI));
    if let Ok(exe) = std::env::current_exe() {
        if let Some(d) = exe.parent() {
            v.push(d.join(KONFIG_DATEI));
        }
    }
    if let Ok(d) = app.path().app_config_dir() {
        v.push(d.join(KONFIG_DATEI));
    }
    v
}

// Der Windows-Editor speichert je nach Einstellung als UTF-8 (auch mit
// unsichtbarer Kennung am Anfang) oder ANSI – beides soll gelten, sonst würde
// z. B. ein Pfad mit „Ö“ in einer von der IT verteilten Datei stillschweigend
// nicht erkannt.
fn konfig_text(roh: Vec<u8>) -> String {
    match String::from_utf8(roh) {
        Ok(t) => t.trim_start_matches('\u{feff}').to_string(),
        Err(e) => e.into_bytes().iter().map(|&b| b as char).collect(),
    }
}

fn pfad_aus_konfig(text: &str) -> Option<String> {
    for zeile in text.lines() {
        let z = zeile.trim();
        if z.starts_with('#') {
            continue;
        }
        if let Some((k, w)) = z.split_once('=') {
            let k = k.trim().to_lowercase();
            if k == "grundordner" || k == "pfad" {
                let w = w.trim().trim_matches('"').to_string();
                if !w.is_empty() {
                    return Some(w);
                }
            }
        }
    }
    None
}

#[derive(Serialize)]
struct Konfig {
    grundordner: Option<String>,
    datei: Option<String>,
    benutzer_datei: String,
}

// Ubuntu: wurde das Paket seit der Einrichtung deinstalliert (Marke aus
// postrm.sh neuer als die Einrichtungsdatei), gilt die alte Einrichtung
// nicht mehr – sie wird entfernt und die Einrichtung startet neu.
#[cfg(target_os = "linux")]
fn veraltet(k: &Path) -> bool {
    let marke = Path::new("/var/lib/oebb-tool/deinstalliert");
    let zeit = |p: &Path| fs::metadata(p).and_then(|m| m.modified()).ok();
    match (zeit(marke), zeit(k)) {
        (Some(m), Some(z)) => m > z,
        _ => false,
    }
}
#[cfg(not(target_os = "linux"))]
fn veraltet(_k: &Path) -> bool {
    false
}

#[tauri::command(async)]
fn konfig_lesen(app: tauri::AppHandle, z: tauri::State<Zugriff>) -> Konfig {
    let kandidaten = konfig_kandidaten(&app);
    let benutzer_datei = kandidaten.last().map(|p| p.display().to_string()).unwrap_or_default();
    if let Some(eigene) = kandidaten.last() {
        if veraltet(eigene) {
            let _ = fs::remove_file(eigene);
            if let Some(d) = eigene.parent() {
                let _ = fs::remove_file(d.join("projektordner.json") /* Altlast bis 0.6 */);
            }
        }
    }
    for k in &kandidaten {
        if let Ok(roh) = fs::read(k) {
            if let Some(p) = pfad_aus_konfig(&konfig_text(roh)) {
                wurzel_merken(&z, &p);
                return Konfig { grundordner: Some(p), datei: Some(k.display().to_string()), benutzer_datei };
            }
        }
    }
    Konfig { grundordner: None, datei: None, benutzer_datei }
}

#[tauri::command(async)]
fn konfig_speichern(app: tauri::AppHandle, z: tauri::State<Zugriff>, grundordner: String) -> Result<String, String> {
    // Nur ein Ordner, den der Mensch gerade im Dialog gewählt hat.
    ordner_erlaubt(&z, &grundordner)?;
    let d = app.path().app_config_dir().map_err(fehler)?;
    fs::create_dir_all(&d).map_err(fehler)?;
    let datei = d.join(KONFIG_DATEI);
    let text = format!(
        "# ÖBB-Tool: Pfad des gemeinsamen Grundordners (Datenbank, firmen.txt, logos …)\r\n\
         # Diese Datei kann für alle gleich verteilt werden.\r\n\
         Grundordner={grundordner}\r\n"
    );
    fs::write(&datei, text).map_err(fehler)?;
    Ok(datei.display().to_string())
}

#[tauri::command(async)]
fn ordner_existiert(z: tauri::State<Zugriff>, pfad: String) -> bool {
    ordner_erlaubt(&z, &pfad).is_ok() && Path::new(&pfad).is_dir()
}

// ---------- Dialoge (öffnet das Programm, nicht die Oberfläche) ----------

type Dialog = tauri_plugin_dialog::FileDialogBuilder<tauri::Wry>;

// Startordner nur setzen, wenn es ihn gibt (z. B. Netzlaufwerk nicht
// verbunden) – sonst öffnet der Dialog im zuletzt benutzten Ordner.
fn mit_start(d: Dialog, start: Option<String>) -> Dialog {
    match start.filter(|s| Path::new(s).is_dir()) {
        Some(s) => d.set_directory(s),
        None => d,
    }
}

fn mit_filter(d: Dialog, name: &str, endungen: &[String]) -> Dialog {
    if endungen.is_empty() {
        return d;
    }
    let e: Vec<&str> = endungen.iter().map(|s| s.as_str()).collect();
    d.add_filter(name, &e)
}

// Auswahl eines Dialogs als Pfad (None = abgebrochen).
fn gewaehlt(wahl: Option<tauri_plugin_dialog::FilePath>) -> Option<PathBuf> {
    wahl.and_then(|f| f.into_path().ok())
}

#[tauri::command]
async fn ordner_waehlen(
    app: tauri::AppHandle,
    z: tauri::State<'_, Zugriff>,
    titel: String,
    start: Option<String>,
) -> Result<Option<String>, String> {
    let d = mit_start(app.dialog().file().set_title(&titel), start);
    Ok(gewaehlt(d.blocking_pick_folder()).map(|p| {
        let s = p.display().to_string();
        wurzel_merken(&z, &s);
        s
    }))
}

#[tauri::command]
async fn datei_waehlen(
    app: tauri::AppHandle,
    z: tauri::State<'_, Zugriff>,
    titel: String,
    name: String,
    endungen: Vec<String>,
) -> Result<Option<String>, String> {
    let d = mit_filter(app.dialog().file().set_title(&titel), &name, &endungen);
    Ok(gewaehlt(d.blocking_pick_file()).map(|p| datei_merken(&z, &p)))
}

// Protokoll laden: Öffnen-Dialog (optional im Projektordner) und die gewählte
// Datei gleich lesen. Die Freigabe ergibt sich aus der Wahl im Dialog.
#[derive(Serialize)]
struct GeoeffneteDatei {
    name: String,
    text: String,
}

#[tauri::command]
async fn datei_oeffnen(
    app: tauri::AppHandle,
    titel: String,
    start: Option<String>,
    name: String,
    endungen: Vec<String>,
) -> Result<Option<GeoeffneteDatei>, String> {
    let d = mit_start(mit_filter(app.dialog().file().set_title(&titel), &name, &endungen), start);
    match gewaehlt(d.blocking_pick_file()) {
        Some(p) => {
            let b = fs::read(&p).map_err(fehler)?;
            Ok(Some(GeoeffneteDatei {
                name: p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
                text: String::from_utf8_lossy(&b).into_owned(),
            }))
        }
        None => Ok(None),
    }
}

// ---------- PDF speichern (nur Windows) ----------
// Erzeugt das PDF direkt aus der WebView2 (wie „Als PDF speichern“ im
// Druckdialog, gleiche Druck-CSS), aber an einen Pfad aus dem Speichern-
// Dialog – also z. B. direkt in den Protokollordner des Projekts.
#[cfg(windows)]
#[tauri::command]
async fn pdf_speichern(fenster: tauri::WebviewWindow, z: tauri::State<'_, Zugriff>, pfad: String) -> Result<(), String> {
    use std::sync::mpsc;
    use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2Environment6, ICoreWebView2_2, ICoreWebView2_7};
    use webview2_com::PrintToPdfCompletedHandler;
    use windows_core::{Interface, HSTRING};

    datei_erlaubt(&z, &pfad)?; // nur ein Ziel aus dem Speichern-Dialog
    let (tx, rx) = mpsc::channel::<Result<bool, String>>();
    fenster
        .with_webview(move |wv| {
            let tx_fertig = tx.clone();
            let start = (|| -> windows_core::Result<()> {
                unsafe {
                    let core = wv.controller().CoreWebView2()?;
                    let umgebung = core.cast::<ICoreWebView2_2>()?.Environment()?;
                    let e = umgebung.cast::<ICoreWebView2Environment6>()?.CreatePrintSettings()?;
                    // A4, Ränder/Fußzeile kommen aus der Druck-CSS (@page).
                    e.SetPageWidth(8.27)?;
                    e.SetPageHeight(11.69)?;
                    e.SetShouldPrintBackgrounds(true)?;
                    e.SetShouldPrintHeaderAndFooter(false)?;
                    let fertig = PrintToPdfCompletedHandler::create(Box::new(move |erg, ok| {
                        let _ = tx_fertig.send(erg.map(|_| ok).map_err(|f| f.message()));
                        Ok(())
                    }));
                    core.cast::<ICoreWebView2_7>()?.PrintToPdf(&HSTRING::from(pfad.as_str()), &e, &fertig)
                }
            })();
            if let Err(f) = start {
                let _ = tx.send(Err(f.message()));
            }
        })
        .map_err(fehler)?;
    match rx.recv_timeout(std::time::Duration::from_secs(180)) {
        Ok(Ok(true)) => Ok(()),
        Ok(Ok(false)) => Err("PDF konnte nicht geschrieben werden (Datei geöffnet oder kein Schreibrecht?)".into()),
        Ok(Err(f)) => Err(f),
        Err(_) => Err("PDF-Erstellung hat zu lange gedauert".into()),
    }
}

#[cfg(not(windows))]
#[tauri::command]
async fn pdf_speichern(pfad: String) -> Result<(), String> {
    let _ = pfad;
    Err("PDF speichern gibt es nur im Windows-Programm".into())
}

// ---------- Portable Version (nur Windows) ----------
// Für Rechner, auf denen kein Installer ohne Admin-Rechte läuft: dieselbe
// .exe einfach in einen eigenen Ordner legen und starten. Updates tauscht
// das Programm dann selbst aus (neue .exe von GitHub laden, Signatur prüfen,
// laufende .exe ersetzen) – ohne Installer, also ohne Admin-Rechte.
// Erkennung: Neben der installierten Version liegt uninstall.exe.
const PORTABEL_URL: &str = "https://github.com/maltinho96/OEBB_TOOL_Lite/releases/latest/download/latest-portable.json";

#[derive(Serialize)]
struct PortabelUpdate {
    version: String,
    notizen: Option<String>,
}

#[tauri::command]
fn ist_portabel() -> bool {
    cfg!(windows)
        && std::env::current_exe()
            .ok()
            .and_then(|p| p.parent().map(|d| !d.join("uninstall.exe").exists()))
            .unwrap_or(false)
}

async fn portabel_suchen(app: &tauri::AppHandle) -> Result<Option<tauri_plugin_updater::Update>, String> {
    use tauri_plugin_updater::UpdaterExt;
    let url = tauri::Url::parse(PORTABEL_URL).map_err(fehler)?;
    app.updater_builder()
        .endpoints(vec![url])
        .map_err(fehler)?
        .build()
        .map_err(fehler)?
        .check()
        .await
        .map_err(fehler)
}

#[tauri::command]
async fn portabel_pruefen(app: tauri::AppHandle) -> Result<Option<PortabelUpdate>, String> {
    if !ist_portabel() {
        return Ok(None);
    }
    Ok(portabel_suchen(&app).await?.map(|u| PortabelUpdate { version: u.version.clone(), notizen: u.body.clone() }))
}

#[tauri::command]
async fn portabel_installieren(app: tauri::AppHandle) -> Result<(), String> {
    if !ist_portabel() {
        return Err("Nur in der portablen Version".into());
    }
    let update = portabel_suchen(&app).await?.ok_or("Kein Update gefunden")?;
    // download() prüft die Signatur (Schlüssel aus tauri.conf.json).
    let daten = update.download(|_, _| {}, || {}).await.map_err(fehler)?;
    let tmp = std::env::temp_dir().join(format!("oebb-tool-{}.exe", update.version));
    fs::write(&tmp, &daten).map_err(fehler)?;
    let erg = exe_ersetzen(&tmp);
    let _ = fs::remove_file(&tmp);
    erg
}

#[cfg(windows)]
fn exe_ersetzen(neu: &Path) -> Result<(), String> {
    self_replace::self_replace(neu).map_err(|e| format!("Programmdatei konnte nicht ersetzt werden (Schreibrecht im Ordner?): {e}"))
}

#[cfg(not(windows))]
fn exe_ersetzen(_neu: &Path) -> Result<(), String> {
    Err("Nur unter Windows".into())
}

#[tauri::command]
async fn speicherort_waehlen(
    app: tauri::AppHandle,
    z: tauri::State<'_, Zugriff>,
    vorschlag: String,
    start: Option<String>,
    name: String,
    endungen: Vec<String>,
) -> Result<Option<String>, String> {
    let d = mit_start(mit_filter(app.dialog().file().set_file_name(&vorschlag), &name, &endungen), start);
    Ok(gewaehlt(d.blocking_save_file()).map(|p| datei_merken(&z, &p)))
}

#[tauri::command(async)]
fn datei_lesen(z: tauri::State<Zugriff>, ordner: String, name: String) -> Result<Option<String>, String> {
    let p = erlaubter_pfad(&z, &ordner, &name)?;
    match fs::read(&p) {
        Ok(b) => Ok(Some(String::from_utf8_lossy(&b).into_owned())),
        // Nur "gibt es nicht" ist ein leeres Ergebnis. Andere Fehler (Datei
        // gesperrt, Netzlaufwerk weg) werden gemeldet – sonst sähe eine
        // unlesbare Datenbank wie eine leere aus.
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("{name} konnte nicht gelesen werden: {e}")),
    }
}

#[tauri::command(async)]
fn datei_lesen_base64(z: tauri::State<Zugriff>, ordner: String, name: String) -> Result<Option<String>, String> {
    let p = erlaubter_pfad(&z, &ordner, &name)?;
    match fs::read(&p) {
        Ok(b) => Ok(Some(BASE64.encode(b))),
        Err(_) => Ok(None),
    }
}

#[tauri::command(async)]
fn datei_schreiben(z: tauri::State<Zugriff>, ordner: String, name: String, text: String) -> Result<(), String> {
    sicher_schreiben(&erlaubter_pfad(&z, &ordner, &name)?, text.as_bytes())
}

// Erst in eine Hilfsdatei, dann umbenennen: eine halb geschriebene Datei
// (Datenbank, Protokoll) bleibt so nie zurück (Netz weg, Platte voll).
// Manche Netzlaufwerke erlauben kein Überschreiben per rename – dann direkt.
fn sicher_schreiben(ziel: &Path, daten: &[u8]) -> Result<(), String> {
    let mut tmp = ziel.as_os_str().to_owned();
    tmp.push(".schreiben");
    let tmp = PathBuf::from(tmp);
    if let Err(e) = fs::write(&tmp, daten) {
        let _ = fs::remove_file(&tmp); // halbe Hilfsdatei nicht liegen lassen
        return Err(fehler(e));
    }
    if fs::rename(&tmp, ziel).is_err() {
        let ergebnis = fs::write(ziel, daten).map_err(fehler);
        let _ = fs::remove_file(&tmp);
        ergebnis?;
    }
    Ok(())
}

#[tauri::command(async)]
fn datei_loeschen(z: tauri::State<Zugriff>, ordner: String, name: String) -> Result<(), String> {
    let p = erlaubter_pfad(&z, &ordner, &name)?;
    let _ = fs::remove_file(p);
    Ok(())
}

#[tauri::command(async)]
fn unterordner(z: tauri::State<Zugriff>, ordner: String, name: String) -> Result<String, String> {
    let p = erlaubter_pfad(&z, &ordner, &name)?;
    fs::create_dir_all(&p).map_err(fehler)?;
    Ok(p.display().to_string())
}

// Speichern-Dialog-Ziel: ganzer Pfad (kommt aus dem Speichern-Dialog).
#[tauri::command(async)]
fn pfad_schreiben(z: tauri::State<Zugriff>, pfad: String, text: Option<String>, base64: Option<String>) -> Result<(), String> {
    datei_erlaubt(&z, &pfad)?; // nur ein Ziel aus dem Speichern-Dialog
    let daten = match (text, base64) {
        (Some(t), _) => t.into_bytes(),
        (None, Some(b)) => BASE64.decode(b).map_err(fehler)?,
        _ => return Err("Kein Inhalt".into()),
    };
    sicher_schreiben(Path::new(&pfad), &daten)
}

// Namen im Ordner (eine Ebene) – für die Einrichtung: leer, bestehender
// Grundordner oder fremder Ordner?
#[tauri::command(async)]
fn ordner_inhalt(z: tauri::State<Zugriff>, pfad: String) -> Result<Vec<String>, String> {
    ordner_erlaubt(&z, &pfad)?;
    let mut namen = Vec::new();
    for e in fs::read_dir(&pfad).map_err(fehler)?.flatten() {
        namen.push(e.file_name().to_string_lossy().into_owned());
    }
    Ok(namen)
}

// Logo bei der Einrichtung in den Grundordner kopieren.
#[tauri::command(async)]
fn datei_kopieren(z: tauri::State<Zugriff>, quelle: String, ordner: String, name: String) -> Result<(), String> {
    datei_erlaubt(&z, &quelle)?; // Quelle kommt aus dem Datei-Dialog
    let ziel = erlaubter_pfad(&z, &ordner, &name)?;
    fs::copy(quelle, ziel).map_err(fehler)?;
    Ok(())
}

// ---------- Mail-Entwurf (fertig formatiert) ----------
//
// Windows (Outlook): eine .eml-Datei mit „X-Unsent: 1“ – Outlook öffnet sie
// als neuen, bearbeitbaren Entwurf mit An/CC/Betreff und formatiertem Text.
// Linux: Thunderbird direkt mit „-compose“ (HTML-Text aus einer Datei);
// ohne Thunderbird ebenfalls die .eml-Datei mit dem Standardprogramm.

fn kopfzeile_kodieren(s: &str) -> String {
    if s.is_ascii() {
        s.to_string()
    } else {
        format!("=?UTF-8?B?{}?=", BASE64.encode(s.as_bytes()))
    }
}

// Nur einfache Adressen (keine Zeilenumbrüche/Steuerzeichen -> keine
// eingeschleusten Kopfzeilen).
fn adressen_pruefen(liste: &[String]) -> Result<Vec<String>, String> {
    liste
        .iter()
        .map(|a| a.trim().to_string())
        .filter(|a| !a.is_empty())
        .map(|a| {
            if a.chars().any(|c| c.is_control() || c == ',' || c == ';' || c == '\'' || c == '"') || !a.contains('@') {
                Err(format!("Ungültige Adresse: {a}"))
            } else {
                Ok(a)
            }
        })
        .collect()
}

fn mail_ordner() -> Result<PathBuf, String> {
    let d = std::env::temp_dir().join("oebb-tool-mail");
    fs::create_dir_all(&d).map_err(fehler)?;
    // Alte Entwürfe (älter als 1 Tag) aufräumen
    if let Ok(e) = fs::read_dir(&d) {
        for f in e.flatten() {
            let alt = f.metadata().and_then(|m| m.modified()).ok()
                .and_then(|t| t.elapsed().ok())
                .map(|d| d.as_secs() > 86_400)
                .unwrap_or(false);
            if alt {
                let _ = fs::remove_file(f.path());
            }
        }
    }
    Ok(d)
}

fn eml_bauen(an: &[String], cc: &[String], betreff: &str, html: &str) -> String {
    let rumpf = BASE64.encode(html.as_bytes());
    let mut zeilen = String::new();
    for (i, c) in rumpf.chars().enumerate() {
        if i > 0 && i % 76 == 0 {
            zeilen.push_str("\r\n");
        }
        zeilen.push(c);
    }
    let mut kopf = String::from("X-Unsent: 1\r\n");
    if !an.is_empty() {
        kopf.push_str(&format!("To: {}\r\n", an.join(", ")));
    }
    if !cc.is_empty() {
        kopf.push_str(&format!("Cc: {}\r\n", cc.join(", ")));
    }
    let betreff_einzeilig: String = betreff.chars().filter(|c| !c.is_control()).collect();
    kopf.push_str(&format!("Subject: {}\r\n", kopfzeile_kodieren(&betreff_einzeilig)));
    kopf.push_str("MIME-Version: 1.0\r\nContent-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n");
    kopf + &zeilen + "\r\n"
}

#[tauri::command(async)]
fn mail_oeffnen(app: tauri::AppHandle, an: Vec<String>, cc: Vec<String>, betreff: String, html: String) -> Result<String, String> {
    use tauri_plugin_opener::OpenerExt;
    let an = adressen_pruefen(&an)?;
    let cc = adressen_pruefen(&cc)?;
    let ordner = mail_ordner()?;
    let stempel = std::time::SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let ganz = format!("<html><head><meta charset=\"utf-8\"></head><body>{html}</body></html>");

    #[cfg(target_os = "linux")]
    {
        let datei = ordner.join(format!("mail-{stempel}.html"));
        fs::write(&datei, &ganz).map_err(fehler)?;
        let wert = |s: &str| s.replace('\'', "’");
        let mut spec = String::new();
        if !an.is_empty() {
            spec.push_str(&format!("to='{}',", an.join(",")));
        }
        if !cc.is_empty() {
            spec.push_str(&format!("cc='{}',", cc.join(",")));
        }
        spec.push_str(&format!("subject='{}',format=html,message='{}'", wert(&betreff), datei.display()));
        for prog in ["thunderbird", "thunderbird-esr", "betterbird"] {
            if std::process::Command::new(prog).arg("-compose").arg(&spec).spawn().is_ok() {
                return Ok("thunderbird".into());
            }
        }
    }

    let datei = ordner.join(format!("Entwurf-{stempel}.eml"));
    fs::write(&datei, eml_bauen(&an, &cc, &betreff, &ganz)).map_err(fehler)?;
    app.opener()
        .open_path(datei.display().to_string(), None::<&str>)
        .map_err(|e| format!("Mailprogramm konnte nicht geöffnet werden: {e}"))?;
    Ok("eml".into())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(Zugriff::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            konfig_lesen,
            konfig_speichern,
            ordner_existiert,
            datei_lesen,
            datei_lesen_base64,
            datei_schreiben,
            datei_loeschen,
            unterordner,
            pfad_schreiben,
            ordner_inhalt,
            datei_kopieren,
            ordner_waehlen,
            datei_waehlen,
            speicherort_waehlen,
            datei_oeffnen,
            pdf_speichern,
            mail_oeffnen,
            ist_portabel,
            portabel_pruefen,
            portabel_installieren
        ])
        .run(tauri::generate_context!())
        .expect("ÖBB-Tool konnte nicht gestartet werden");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn zugriff_nur_in_freigegebenen_ordnern() {
        let basis = std::env::temp_dir().join(format!("oebb-test-{}", std::process::id()));
        let frei = basis.join("grund");
        let fremd = basis.join("fremd");
        fs::create_dir_all(frei.join("logos")).unwrap();
        fs::create_dir_all(&fremd).unwrap();
        let z = Zugriff::default();
        wurzel_merken(&z, frei.to_str().unwrap());

        assert!(ordner_erlaubt(&z, frei.to_str().unwrap()).is_ok());
        assert!(ordner_erlaubt(&z, frei.join("logos").to_str().unwrap()).is_ok());
        // noch nicht vorhandener Unterordner im freigegebenen Ordner
        assert!(ordner_erlaubt(&z, frei.join("backups").to_str().unwrap()).is_ok());
        // fremder Ordner, ".."-Trick, Namensvetter ("grund2")
        assert!(ordner_erlaubt(&z, fremd.to_str().unwrap()).is_err());
        assert!(ordner_erlaubt(&z, frei.join("..").join("fremd").to_str().unwrap()).is_err());
        assert!(ordner_erlaubt(&z, basis.join("grund2").to_str().unwrap()).is_err());
        assert!(ordner_erlaubt(&z, "/etc").is_err());

        // Verknüpfung im freigegebenen Ordner, die nach draußen zeigt
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&fremd, frei.join("raus")).unwrap();
            assert!(ordner_erlaubt(&z, frei.join("raus").to_str().unwrap()).is_err());
        }

        // Dateien: nur aus dem Dialog
        assert!(datei_erlaubt(&z, fremd.join("x.html").to_str().unwrap()).is_err());
        datei_merken(&z, &fremd.join("x.html"));
        assert!(datei_erlaubt(&z, fremd.join("x.html").to_str().unwrap()).is_ok());
        assert!(datei_erlaubt(&z, fremd.join("y.html").to_str().unwrap()).is_err());

        // Dateinamen ohne Pfadanteile
        assert!(pfad_in("/a", "ok.txt").is_ok());
        assert!(pfad_in("/a", "../x").is_err());
        assert!(pfad_in("/a", "b/c").is_err());
        let _ = fs::remove_dir_all(basis);
    }

    #[test]
    fn schreiben_ersetzt_ohne_reste() {
        let basis = std::env::temp_dir().join(format!("oebb-schreiben-{}", std::process::id()));
        fs::create_dir_all(&basis).unwrap();
        let ziel = basis.join("db.json");
        sicher_schreiben(&ziel, b"alt").unwrap();
        sicher_schreiben(&ziel, b"neu").unwrap();
        assert_eq!(fs::read(&ziel).unwrap(), b"neu");
        assert_eq!(fs::read_dir(&basis).unwrap().count(), 1); // keine Hilfsdatei übrig
        assert!(sicher_schreiben(&basis.join("fehlt").join("x"), b"x").is_err());
        let _ = fs::remove_dir_all(basis);
    }

    #[test]
    fn mail_entwurf() {
        assert!(adressen_pruefen(&["a@b.de".into(), " c@d.de ".into()]).is_ok());
        assert!(adressen_pruefen(&["a@b.de\r\nBcc: x@y.de".into()]).is_err());
        assert!(adressen_pruefen(&["kein-at".into()]).is_err());
        let e = eml_bauen(&["a@b.de".into()], &["c@d.de".into(), "e@f.de".into()], "08. Protokoll in Märkisch-Oderland\nX: y", "<b>Ü</b>");
        assert!(e.starts_with("X-Unsent: 1\r\nTo: a@b.de\r\nCc: c@d.de, e@f.de\r\nSubject: =?UTF-8?B?"));
        assert!(!e.contains("\nX: y"));
        let b64 = e.split("\r\n\r\n").nth(1).unwrap().replace("\r\n", "");
        let roh = BASE64.decode(b64).unwrap();
        assert_eq!(String::from_utf8(roh).unwrap(), "<b>Ü</b>");
    }

    #[test]
    fn konfig_zeile_lesen() {
        assert_eq!(pfad_aus_konfig("# x\nGrundordner=\\\\srv\\a b\n"), Some("\\\\srv\\a b".to_string()));
        assert_eq!(pfad_aus_konfig("Pfad = \"/mnt/x\""), Some("/mnt/x".to_string()));
        assert_eq!(pfad_aus_konfig("# nur Kommentar"), None);
        // Windows-Editor: UTF-8 mit Kennung und ANSI
        let soll = Some("X:\\ÖBB".to_string());
        assert_eq!(pfad_aus_konfig(&konfig_text("\u{feff}Grundordner=X:\\ÖBB".as_bytes().to_vec())), soll);
        assert_eq!(pfad_aus_konfig(&konfig_text(b"Grundordner=X:\\\xd6BB".to_vec())), soll);
    }
}
