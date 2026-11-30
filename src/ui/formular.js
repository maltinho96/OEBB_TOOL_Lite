// Haengt jeden Protokolltyp aus der schema-Registry als eigenen
// <section class="tab"> in den Mount-Punkt (#app) ein. Ersetzt damit die
// im Original fest in die HTML geschriebenen Protokoll-Reiter.

import { reiterAnlegen } from './tabs.js';

export function formularInit(mount, registry) {
  registry.forEach((protokoll) => reiterAnlegen(mount, protokoll.id, protokoll.html()));
}
