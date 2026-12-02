import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const styles = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');
const polish = readFileSync(new URL('./polish.css', import.meta.url), 'utf8');

describe('calm professional workbench', () => {
  it('uses a quiet background and restrained workspace corners', () => {
    const shell = styles.match(/\.app-shell\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(shell).not.toContain('radial-gradient');
    expect(styles).toContain('border-radius: 12px');
  });

  it('removes playful icon motion and decorative orbits', () => {
    expect(polish).not.toContain('rotate(12deg)');
    expect(polish).not.toContain('translateY(-1px)');
    expect(styles).toContain('.hero-orbit { display: none; }');
  });
});
