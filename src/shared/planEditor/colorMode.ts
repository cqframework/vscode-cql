export type ColorMode = 'light' | 'dark';

/**
 * Maps the space-separated body class list VS Code sets on webviews
 * (vscode-light, vscode-dark, vscode-high-contrast, vscode-high-contrast-light)
 * to a light/dark color mode, e.g. for a Material UI palette.mode.
 * Unknown / empty input falls back to light.
 */
export function colorModeForBodyClasses(classList: string | null | undefined): ColorMode {
  const classes = new Set((classList ?? '').split(/\s+/).filter(Boolean));
  if (classes.has('vscode-high-contrast-light')) {
    return 'light';
  }
  if (classes.has('vscode-dark') || classes.has('vscode-high-contrast')) {
    return 'dark';
  }
  return 'light';
}

export interface MuiSurfaceColors {
  textPrimary: string;
  textSecondary: string;
  textDisabled: string;
  background: string;
  divider: string;
}

const FALLBACKS: Record<ColorMode, MuiSurfaceColors> = {
  dark: {
    textPrimary: '#ffffff',
    textSecondary: 'rgba(255,255,255,0.7)',
    textDisabled: 'rgba(255,255,255,0.5)',
    background: '#121212',
    divider: 'rgba(255,255,255,0.12)',
  },
  light: {
    textPrimary: 'rgba(0,0,0,0.87)',
    textSecondary: 'rgba(0,0,0,0.6)',
    textDisabled: 'rgba(0,0,0,0.38)',
    background: '#ffffff',
    divider: 'rgba(0,0,0,0.12)',
  },
};

// Formats MUI's decomposeColor can parse (it rejects var(...), named colors, color-mix, ...).
const MUI_PARSABLE = /^(#[0-9a-f]{3,8}|(rgb|hsl)a?\([^()]*\))$/i;

function pick(value: string | null | undefined, fallback: string): string {
  const trimmed = (value ?? '').trim();
  return MUI_PARSABLE.test(trimmed) ? trimmed : fallback;
}

/**
 * Resolves the surface/text colors for a Material UI palette from VS Code theme variables.
 * MUI does color math (alpha/lighten/darken) on these at render time and throws on anything
 * it cannot parse, so each value must be #hex, rgb(a) or hsl(a); otherwise the per-mode
 * fallback is used. `read` returns the computed value of a CSS variable (e.g. '--vscode-editor-foreground').
 */
export function muiSurfaceColors(read: (name: string) => string, mode: ColorMode): MuiSurfaceColors {
  const fb = FALLBACKS[mode];
  return {
    textPrimary: pick(read('--vscode-editor-foreground'), fb.textPrimary),
    textSecondary: pick(read('--vscode-descriptionForeground'), fb.textSecondary),
    textDisabled: pick(read('--vscode-disabledForeground'), fb.textDisabled),
    background: pick(read('--vscode-editor-background'), fb.background),
    divider: pick(read('--vscode-widget-border') || read('--vscode-panel-border'), fb.divider),
  };
}
