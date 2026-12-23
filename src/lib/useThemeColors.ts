import { useEffect, useState } from "react";

/** Resolve CSS custom properties to concrete colors (canvas cannot use var()). */
export function useThemeColors<T extends Record<string, string>>(vars: T): Record<keyof T, string> {
  const read = () => {
    const cs = getComputedStyle(document.documentElement);
    return Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, cs.getPropertyValue(v).trim() || "#888"])) as Record<
      keyof T,
      string
    >;
  };
  const [colors, setColors] = useState(read);
  useEffect(() => {
    const obs = new MutationObserver(() => setColors(read()));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => obs.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return colors;
}

/** Blend two hex colors into an opaque one: `amount` of `hex` over `base`. */
export function mix(hex: string, base: string, amount: number): string {
  const parse = (c: string) => /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(c.trim())?.slice(1).map((v) => parseInt(v, 16));
  const a = parse(hex);
  const b = parse(base);
  if (!a || !b) return hex;
  return `rgb(${a.map((v, i) => Math.round(v * amount + b[i] * (1 - amount))).join(", ")})`;
}
