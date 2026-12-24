/// <reference types="node" />
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { afterEach, describe, expect, it } from "vitest";
import { BACKEND_MESSAGES } from "./backendMessages";
import { LANGUAGES, detectLanguage, setLanguage, tr, trMessage } from "./i18n";

const files = (dir: string, end: RegExp): string[] =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((f) => end.test(f) && !/[\\/]?(dev|target|\.venv|tests)[\\/]/.test(f))
    .map((f) => join(dir, f));

/** Every text passed to `tr` or `msg`, and the text in the UI that is not. */
function scan() {
  const keys = new Set(BACKEND_MESSAGES);
  const untranslated: string[] = [];
  // Names and units that are the same in every language.
  const names = /\b(Resona|GitHub|Python|ONNX Runtime|FFmpeg|LUFS|dBFS|sha256|kHz|Hz|dB|v|s)\b/g;
  for (const file of files("src", /(?<!\.test)\.tsx?$/)) {
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && ["tr", "msg"].includes(node.expression.text)) {
        const literals = (n: ts.Node): void => (ts.isStringLiteralLike(n) ? void keys.add(n.text) : ts.isConditionalExpression(n) ? [n.whenTrue, n.whenFalse].forEach(literals) : undefined);
        literals(node.arguments[0]);
      }
      if (ts.isJsxText(node) && /\p{L}/u.test(node.text.replace(names, ""))) untranslated.push(`${file}: ${node.text.trim()}`);
      if (ts.isJsxAttribute(node) && /^(title|label|hint|placeholder|text|aria-label)$/.test(node.name.getText()) && node.initializer) {
        const text = ts.isStringLiteral(node.initializer) ? node.initializer.text : "";
        if (/\p{L}/u.test(text.replace(names, "").replace("Music/", ""))) untranslated.push(`${file}: ${text}`);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return { keys, untranslated };
}

const { keys, untranslated } = scan();
const placeholders = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();

afterEach(() => setLanguage("en"));

describe("translations", () => {
  it("covers all text in the UI", () => expect(untranslated).toEqual([]));

  it.each(LANGUAGES.filter((l) => l.code !== "en"))("$name is complete", ({ code }) => {
    const locale = JSON.parse(readFileSync(`src/locales/${code}.json`, "utf8")) as Record<string, string>;
    expect({ missing: [...keys].filter((k) => !locale[k]?.trim()), unused: Object.keys(locale).filter((k) => !keys.has(k)) }).toEqual({ missing: [], unused: [] });
    for (const key of keys) expect(placeholders(locale[key]), key).toEqual(placeholders(key));
  });

  it("only lists backend messages that still exist", () => {
    // Join strings split over lines, and treat every inserted value alike.
    const source = [...files("src-tauri/src", /\.rs$/), ...files("worker/resona_worker", /\.py$/)]
      .map((f) => readFileSync(f, "utf8"))
      .join("\n")
      .replace(/"\s*\n\s*f?"/g, "");
    const templates = source.replace(/\{(?:[^{}"\n]|"[^"\n]*")*\}/g, "{}");
    expect(BACKEND_MESSAGES.filter((m) => !source.includes(m) && !templates.includes(m.replace(/\{\w+\}/g, "{}")))).toEqual([]);
  });
});

describe("language choice", () => {
  it("follows the system", () => {
    expect(detectLanguage(["pt-PT", "en"])).toBe("pt-BR");
    expect(detectLanguage(["zh-Hans-CN"])).toBe("zh-CN");
    expect(detectLanguage(["zh-TW", "ja-JP"])).toBe("ja");
    expect(detectLanguage(["tl-PH"])).toBe("fil");
    expect(detectLanguage(["sv-SE", "de-AT"])).toBe("de");
    expect(detectLanguage(["sv-SE"])).toBe("en");
  });

  it("translates text, values and backend messages", async () => {
    expect(tr("Enhance {name}", { name: "{n}.wav" })).toBe("Enhance {n}.wav");
    await setLanguage("de");
    expect(tr("Settings")).toBe("Einstellungen");
    expect(trMessage("File not found: C:\\a {b}.wav")).toBe("Datei nicht gefunden: C:\\a {b}.wav");
    expect(trMessage("Something new")).toBe("Something new");
    await setLanguage("en");
    expect(tr("Settings")).toBe("Settings");
  });
});
