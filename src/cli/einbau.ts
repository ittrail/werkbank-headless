import type { Einbau } from './service';

/** Dienst einrichten und starten, je System in `einbau/`. Erst bei Bedarf geladen, weil es seine Texte dabei anmeldet. undefined = für dieses System gibt es keinen */
export const loadEinbau = async (): Promise<Einbau | undefined> => (await import('../../einbau')).einbau();
