import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BODHI_COLORS, type BodhiColorPalette } from "@bodhi/core/theme";

const TOKEN_TO_CSS_VAR: Record<keyof BodhiColorPalette, string> = {
  background: "--background",
  surface: "--surface",
  surfaceMuted: "--surface-muted",
  foreground: "--foreground",
  foregroundMuted: "--foreground-muted",
  accent: "--accent",
  accentForeground: "--accent-foreground",
  accentStrong: "--accent-strong",
  accentSoft: "--accent-soft",
  warmAmber: "--warm-amber",
  border: "--border",
  danger: "--danger",
  oledBlack: "--oled-black",
};

function parseCssBlockVars(css: string, selector: ":root" | ".dark"): Record<string, string> {
  const escaped = selector === ":root" ? ":root" : "\\.dark";
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  if (!match?.[1]) {
    throw new Error(`Could not find ${selector} block in globals.css`);
  }

  const vars: Record<string, string> = {};
  for (const line of match[1].split("\n")) {
    const varMatch = line.match(/(--[a-z0-9-]+)\s*:\s*([^;]+);/i);
    if (varMatch?.[1] && varMatch[2]) {
      vars[varMatch[1].trim()] = varMatch[2].trim().toLowerCase();
    }
  }
  return vars;
}

describe("Design tokens parity (packages/core/src/theme/tokens.ts <-> src/app/globals.css)", () => {
  const globalsCss = fs.readFileSync(
    path.resolve(process.cwd(), "src/app/globals.css"),
    "utf8"
  );

  it("matches every light palette token 1:1 with :root in globals.css", () => {
    const rootVars = parseCssBlockVars(globalsCss, ":root");
    for (const [tokenKey, cssVar] of Object.entries(TOKEN_TO_CSS_VAR) as Array<
      [keyof BodhiColorPalette, string]
    >) {
      expect(rootVars[cssVar], `Missing or mismatched light token ${cssVar}`).toBe(
        BODHI_COLORS.light[tokenKey].toLowerCase()
      );
    }
  });

  it("matches every dark palette token 1:1 with .dark in globals.css", () => {
    const darkVars = parseCssBlockVars(globalsCss, ".dark");
    for (const [tokenKey, cssVar] of Object.entries(TOKEN_TO_CSS_VAR) as Array<
      [keyof BodhiColorPalette, string]
    >) {
      expect(darkVars[cssVar], `Missing or mismatched dark token ${cssVar}`).toBe(
        BODHI_COLORS.dark[tokenKey].toLowerCase()
      );
    }
  });
});
