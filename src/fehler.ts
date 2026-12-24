import type { Meldung } from './texte';

/** Ein Fehler für Menschen: was los ist und, wo es etwas zu tun gibt, was. Alles andere ist ein Programmfehler und kommt ins Protokoll. */
export class Fehler extends Error {
  constructor(readonly what: Meldung, readonly hint?: Meldung, /** 1 ging nicht, 2 falsch aufgerufen, 3 Dienst läuft nicht, 4 neu starten hilft nicht (nur `run`; 5 heißt dort: gleich neu starten, siehe AGAIN) */ readonly exit = 1) {
    super(typeof what === 'string' ? what : what.k);
  }
}
export const isFault = (e: unknown, ...keys: string[]): boolean => e instanceof Fehler && typeof e.what !== 'string' && keys.includes(e.what.k);
