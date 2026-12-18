import { expect } from 'chai';
import { colorModeForBodyClasses, muiSurfaceColors } from '../../../../shared/planEditor/colorMode';

suite('colorModeForBodyClasses', () => {
  test('light theme is light', () => {
    expect(colorModeForBodyClasses('vscode-light')).to.equal('light');
  });
  test('dark theme is dark', () => {
    expect(colorModeForBodyClasses('vscode-dark')).to.equal('dark');
  });
  test('high contrast (dark) is dark', () => {
    expect(colorModeForBodyClasses('vscode-high-contrast')).to.equal('dark');
  });
  test('high contrast light is light, even alongside vscode-high-contrast', () => {
    expect(colorModeForBodyClasses('vscode-high-contrast vscode-high-contrast-light')).to.equal('light');
    expect(colorModeForBodyClasses('vscode-high-contrast-light')).to.equal('light');
  });
  test('ignores unrelated classes', () => {
    expect(colorModeForBodyClasses('foo vscode-dark vscode-reduce-motion')).to.equal('dark');
  });
  test('unknown, empty, null and undefined fall back to light', () => {
    expect(colorModeForBodyClasses('something-else')).to.equal('light');
    expect(colorModeForBodyClasses('')).to.equal('light');
    expect(colorModeForBodyClasses(null)).to.equal('light');
    expect(colorModeForBodyClasses(undefined)).to.equal('light');
  });
});

// MUI is not resolvable from the root node_modules (it lives under webview-ui), so this mirrors
// the formats @mui/system colorManipulator.decomposeColor accepts: #hex, rgb(a), hsl(a), color().
const muiAccepts = (c: string) => /^(#[0-9a-f]{3,8}|(rgb|hsl)a?\(.+\)|color\(.+\))$/i.test(c);

suite('muiSurfaceColors', () => {
  const none = () => '';
  const vars = (m: Record<string, string>) => (n: string) => m[n] ?? '';

  test('empty values fall back per mode', () => {
    expect(muiSurfaceColors(none, 'dark')).to.deep.equal({
      textPrimary: '#ffffff',
      textSecondary: 'rgba(255,255,255,0.7)',
      textDisabled: 'rgba(255,255,255,0.5)',
      background: '#121212',
      divider: 'rgba(255,255,255,0.12)',
    });
    expect(muiSurfaceColors(none, 'light')).to.deep.equal({
      textPrimary: 'rgba(0,0,0,0.87)',
      textSecondary: 'rgba(0,0,0,0.6)',
      textDisabled: 'rgba(0,0,0,0.38)',
      background: '#ffffff',
      divider: 'rgba(0,0,0,0.12)',
    });
  });
  test('hex and rgba values pass through, trimmed', () => {
    const c = muiSurfaceColors(
      vars({
        '--vscode-editor-foreground': ' #cccccc ',
        '--vscode-editor-background': '#1e1e1e',
        '--vscode-descriptionForeground': 'rgba(204, 204, 204, 0.7)',
        '--vscode-disabledForeground': 'hsl(0, 0%, 50%)',
        '--vscode-widget-border': 'rgb(1, 2, 3)',
      }),
      'dark'
    );
    expect(c.textPrimary).to.equal('#cccccc');
    expect(c.background).to.equal('#1e1e1e');
    expect(c.textSecondary).to.equal('rgba(204, 204, 204, 0.7)');
    expect(c.textDisabled).to.equal('hsl(0, 0%, 50%)');
    expect(c.divider).to.equal('rgb(1, 2, 3)');
  });
  test('divider falls back to panel-border when widget-border is empty', () => {
    expect(muiSurfaceColors(vars({ '--vscode-panel-border': '#808080' }), 'light').divider).to.equal('#808080');
  });
  test('var(), named colors and garbage fall back', () => {
    const c = muiSurfaceColors(
      vars({
        '--vscode-editor-foreground': 'var(--x)',
        '--vscode-editor-background': 'red',
        '--vscode-descriptionForeground': 'garbage',
        '--vscode-disabledForeground': '#12',
        '--vscode-widget-border': 'transparent',
      }),
      'light'
    );
    expect(c).to.deep.equal(muiSurfaceColors(none, 'light'));
  });
  test('every returned value is MUI-parsable in both modes', () => {
    for (const mode of ['light', 'dark'] as const) {
      for (const read of [none, vars({ '--vscode-editor-foreground': 'var(--x)', '--vscode-editor-background': '#1e1e1e' })]) {
        for (const v of Object.values(muiSurfaceColors(read, mode))) {
          expect(muiAccepts(v), v).to.equal(true);
        }
      }
    }
  });
});
