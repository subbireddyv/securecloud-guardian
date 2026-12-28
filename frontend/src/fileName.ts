/**
 * Characters that are invisible or change the direction of text. "report[U+202E]fdp.exe"
 * looks like "reportexe.pdf". The two joiners are left out: emoji and some languages need
 * them, and they cannot move other characters.
 */
const HIDDEN = /(?![\u200c\u200d])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

export interface NamePart {
  text: string;
  hidden: boolean;
}

function codePoint(character: string): string {
  const number = character.codePointAt(0) ?? 0;
  return `U+${number.toString(16).toUpperCase().padStart(4, "0")}`;
}

/** Splits a name so that hidden characters can be shown as their code. */
export function nameParts(name: string): NamePart[] {
  const parts: NamePart[] = [];
  let start = 0;
  for (const match of name.matchAll(HIDDEN)) {
    if (match.index > start) parts.push({ text: name.slice(start, match.index), hidden: false });
    parts.push({ text: codePoint(match[0]), hidden: true });
    start = match.index + match[0].length;
  }
  if (start < name.length) parts.push({ text: name.slice(start), hidden: false });
  return parts;
}

/** The name as plain text, for labels and messages. */
export function plainName(name: string): string {
  return nameParts(name)
    .map(({ text, hidden }) => (hidden ? `[${text}]` : text))
    .join("");
}

/** The name for a saved file. The computer would hide these characters again. */
export function savedName(name: string): string {
  return name.replace(HIDDEN, "_").replace(/[/\\]/g, "_") || "file";
}

/** The real ending of the name, which decides how a computer opens the file. */
export function realType(name: string): string | undefined {
  return /\.([^.\s]{1,10})$/u.exec(savedName(name))?.[1]?.toUpperCase();
}

/** Compares with the name as it is shown, so a hidden character can be found by its code. */
export function nameMatches(name: string, search: string): boolean {
  const simple = (text: string) => text.normalize("NFC").toLocaleLowerCase();
  return simple(plainName(name)).includes(simple(search.trim()));
}
