import { expect } from 'chai';
import { shikiThemeForBodyClasses } from '../../../../shared/planEditor/shikiTheme';

suite('shikiThemeForBodyClasses', () => {
  test('light', () => {
    expect(shikiThemeForBodyClasses('vscode-light')).to.equal('github-light');
  });
  test('dark', () => {
    expect(shikiThemeForBodyClasses('vscode-dark')).to.equal('github-dark');
  });
  test('high contrast (dark)', () => {
    expect(shikiThemeForBodyClasses('vscode-high-contrast')).to.equal('github-dark-high-contrast');
  });
  test('high contrast light wins over high contrast', () => {
    expect(shikiThemeForBodyClasses('vscode-high-contrast vscode-high-contrast-light')).to.equal('github-light');
    expect(shikiThemeForBodyClasses('vscode-high-contrast-light')).to.equal('github-light');
  });
  test('ignores unrelated classes', () => {
    expect(shikiThemeForBodyClasses('foo vscode-dark vscode-reduce-motion')).to.equal('github-dark');
  });
  test('unknown, empty, null -> light', () => {
    expect(shikiThemeForBodyClasses('something-else')).to.equal('github-light');
    expect(shikiThemeForBodyClasses('')).to.equal('github-light');
    expect(shikiThemeForBodyClasses(null)).to.equal('github-light');
    expect(shikiThemeForBodyClasses(undefined)).to.equal('github-light');
  });
});
