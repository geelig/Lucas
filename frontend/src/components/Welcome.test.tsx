import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Welcome } from './Welcome';

describe('empty workspace', () => {
  it('matches the terminal-first empty session state', () => {
    const html = renderToStaticMarkup(<Welcome profiles={[]} onNew={() => undefined} onOpen={() => undefined} />);
    expect(html).toContain('LucasTerm');
    expect(html).toContain('新建会话');
    expect(html).toContain('从会话面板中选择一个');
  });
});
