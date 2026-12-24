// Translations. The English text is the key; src/locales/<code>.json holds the other languages.
import { useSyncExternalStore } from "react";
import { BACKEND_MESSAGES } from "./backendMessages";

/** Names are shown in their own language, so everyone can find theirs. */
export const LANGUAGES = [
  { code: "en", name: "English" },
  { code: "zh-CN", name: "简体中文" },
  { code: "es", name: "Español" },
  { code: "pt-BR", name: "Português (Brasil)" },
  { code: "ja", name: "日本語" },
  { code: "ko", name: "한국어" },
  { code: "de", name: "Deutsch" },
  { code: "fr", name: "Français" },
  { code: "ru", name: "Русский" },
  { code: "id", name: "Bahasa Indonesia" },
  { code: "vi", name: "Tiếng Việt" },
  { code: "fil", name: "Filipino" },
];

type Dictionary = Record<string, string>;
type Values = Record<string, string | number>;

const locales = import.meta.glob<Dictionary>("../locales/*.json", { import: "default" });
const listeners = new Set<() => void>();
let current = "en";
let dictionary: Dictionary = {};
let request = 0;

/** The supported language that fits the system's preferred languages best. */
export function detectLanguage(preferred: readonly string[]): string {
  for (const tag of preferred) {
    const [base, ...rest] = tag.toLowerCase().split("-");
    // Traditional Chinese readers get their next language rather than Simplified Chinese.
    if (base === "zh" && rest.some((r) => ["hant", "tw", "hk", "mo"].includes(r))) continue;
    const wanted = base === "tl" ? "fil" : base;
    const found = LANGUAGES.find((l) => l.code.toLowerCase().split("-")[0] === wanted);
    if (found) return found.code;
  }
  return "en";
}

export const languageName = (code: string) => LANGUAGES.find((l) => l.code === code)?.name ?? code;

export const systemLanguage = () => detectLanguage(navigator.languages ?? [navigator.language]);

/** Load and show a language: one of the codes above, or "system". */
export async function setLanguage(setting: string): Promise<void> {
  const code = LANGUAGES.some((l) => l.code === setting) ? setting : systemLanguage();
  const id = ++request;
  const loaded = code === "en" ? {} : await locales[`../locales/${code}.json`]();
  if (id !== request) return; // another language was chosen meanwhile
  current = code;
  dictionary = loaded;
  if (typeof document !== "undefined") document.documentElement.lang = code;
  listeners.forEach((l) => l());
}

/** Re-render when the language changes. Needed at the root and in memoised components. */
export const useLanguage = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );

const fill = (text: string, values: Values) => text.replace(/\{(\w+)\}/g, (whole, key: string) => (key in values ? String(values[key]) : whole));

/** Translate English text. `{name}` in it is replaced by `values.name`. */
export const tr = (text: string, values: Values = {}): string => fill(dictionary[text] ?? text, values);

/** Marks text in a constant that is translated later with `tr`. */
export const msg = (text: string) => text;

const patterns = BACKEND_MESSAGES.filter((m) => m.includes("{")).map((template) => {
  const names: string[] = [];
  const source = template
    .split(/(\{\w+\})/)
    .map((part) => {
      if (/^\{\w+\}$/.test(part)) return names.push(part.slice(1, -1)) && "([^]*?)";
      return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    })
    .join("");
  return { template, names, regex: new RegExp(`^${source}$`) };
});

/** Translate a message of the Rust backend or the Python worker. Unknown messages stay as they are. */
export function trMessage(message: string): string {
  if (current === "en" || dictionary[message]) return dictionary[message] ?? message;
  for (const { template, names, regex } of patterns) {
    const found = regex.exec(message);
    if (found) return tr(template, Object.fromEntries(names.map((n, i) => [n, found[i + 1]])));
  }
  return message;
}
