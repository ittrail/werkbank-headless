/**
 * Texte des Dienstes und der Befehlszeile. Sprache, Zahlen und Mehrzahl kommen aus dem Kern, damit beide immer dieselbe Sprache sprechen.
 * Deutsch ist die Vorlage; `npm test` prüft Vollständigkeit und Platzhalter.
 */
import { getLang, num, tx as kernText, locale, type Lang, type Msg } from 'werkbank/src/shared/i18n';
import de from './de.json';
import en from './en.json';

type Tables = typeof de;
type Area = keyof Tables;
/** „bereich.schluessel“, vom Compiler geprüft. Die Texte unter `einbau` kommen erst mit addTexts dazu. */
export type Key = { [A in Area]: `${A}.${keyof Tables[A] & string}` }[Area] | `einbau.${string}`;
export type Params = Record<string, string | number>;
export interface Text { k: string; p?: Params }
/** Eigener Text, einer aus dem Kern oder etwas Fremdes, das niemand übersetzt */
export type Meldung = Text | Msg;

const TABLES: Record<Lang, Record<string, Record<string, unknown>>> = { de: { ...de }, en: { ...en } };
/** Für die Texte zum Einrichten des Dienstes, die in ihrem eigenen Ordner liegen */
export const addTexts = (t: Record<Lang, Record<string, Record<string, unknown>>>): void => { for (const l of Object.keys(t) as Lang[]) Object.assign(TABLES[l], t[l]); };

function find(k: string, n: unknown): string | undefined {
  const i = k.indexOf('.'), v = TABLES[getLang()][k.slice(0, i)]?.[k.slice(i + 1)] as string | Partial<Record<Intl.LDMLPluralRule, string>> & { other: string } | undefined;
  return v === undefined || typeof v === 'string' ? v : v[new Intl.PluralRules(locale()).select(Number(n ?? 0))] ?? v.other;
}
const fill = (s: string, p?: Params): string => s.replace(/\{(\w+)\}/g, (m, name) => { const v = p?.[name]; return v === undefined ? m : typeof v === 'number' ? num(v) : v; });

/** Text in der eingestellten Sprache. Nie beim Laden eines Moduls aufrufen. */
export const t = (k: Key, p?: Params): string => fill(find(k, p?.n) ?? k, p);
/** Baustein, der erst dort zu Text wird, wo ihn jemand liest */
export const sag = (k: Key, p?: Params): Text => ({ k, p });
/**
 * Macht aus jeder Meldung Text. Unter `instead` stehen Meldungen des Kerns, die für ein Fenster unter Windows geschrieben sind und hier anders lauten müssen;
 * mit `posix.` davor gelten sie nur auf Linux und macOS.
 */
export function tx(m: Meldung): string {
  if (typeof m === 'string') return m;
  const own = (process.platform !== 'win32' && find(`instead.posix.${m.k}`, m.p?.n)) || find(`instead.${m.k}`, m.p?.n) || find(m.k, m.p?.n);
  return own ? fill(own, m.p) : kernText(m as Msg);
}
export const allTexts = (): typeof TABLES => TABLES;
