/** Aliases are separated by "|" or ";". A literal separator is written "\\|" or "\\;". */
export function splitAliases(text: string): string[] {
  return text
    .split(/(?<!\\)[|;]/)
    .map((s) => s.replace(/\\([|;])/g, '$1').trim())
    .filter(Boolean);
}

export function joinAliases(aliases: string[]): string {
  return aliases.map((a) => a.replace(/[|;]/g, '\\$&')).join(' | ');
}
