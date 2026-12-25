import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// iOS Safari увеличивает страницу при фокусе в поле мельче 16 px и обратно не возвращает (T-34).
// Проверить это в jsdom и в движках Playwright нельзя: условие @supports верно только на iOS.
const css = readFileSync(resolve(__dirname, 'design-system.css'), 'utf8');
const rule = /@supports \(-webkit-touch-callout: none\) \{([^{]*)\{([^}]*)\}\s*\}/.exec(css);

describe('поля ввода на iPhone', () => {
  it('на iOS шрифт полей 16 px и перекрывает размер из style', () => {
    expect(rule?.[1]).toMatch(/input:not\([\s\S]*textarea:not\([\s\S]*select/);
    expect(rule?.[2]).toContain('font-size: 16px !important');
  });

  it('крупные поля правило не уменьшает', () => {
    expect(rule?.[1]).toContain('textarea:not(.sheet-title, .field-large)');
    const hero = readFileSync(resolve(__dirname, '../components/CharacterHeroBlock.tsx'), 'utf8');
    expect(hero).toMatch(/ref=\{nameRef\}\s+className="field-large\b/);
  });
});
