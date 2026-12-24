/** Einrichten als Dienst: je System ein eigenes Modul, dieselbe Schnittstelle. */
import type { Einbau } from '../src/cli/service';
import { addTexts } from '../src/texte';
import type { Bestand } from './gemeinsam';
import { linux } from './linux';
import { macos } from './macos';
import { windows } from './windows';
import de from './texte/de.json';
import en from './texte/en.json';

export function einbau(): (Einbau & Bestand) | undefined {
  addTexts({ de: { einbau: de }, en: { einbau: en } });
  return { win32: windows, linux, darwin: macos }[process.platform as string];
}
