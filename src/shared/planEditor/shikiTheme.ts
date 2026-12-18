export type ShikiThemeName = 'github-light' | 'github-dark' | 'github-dark-high-contrast';

/**
 * Maps the space-separated body class list VS Code sets on webviews
 * (vscode-light, vscode-dark, vscode-high-contrast, vscode-high-contrast-light)
 * to a bundled Shiki theme. Unknown / empty input falls back to light.
 */
export function shikiThemeForBodyClasses(classList: string | null | undefined): ShikiThemeName {
  const classes = new Set((classList ?? '').split(/\s+/).filter(Boolean));
  if (classes.has('vscode-high-contrast-light')) {
    return 'github-light';
  }
  if (classes.has('vscode-high-contrast')) {
    return 'github-dark-high-contrast';
  }
  if (classes.has('vscode-dark')) {
    return 'github-dark';
  }
  return 'github-light';
}
