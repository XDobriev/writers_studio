/** Сцена вставлена в конец главы: сколько абзацев с конца занимает её текст. */
export interface InsertedScene {
  chapterId: string;
  blocks: number;
}

export function countBlocks(html: string): number {
  return new DOMParser().parseFromString(html, 'text/html').body.children.length;
}

/** Прокручивает открытую главу к началу вставленной сцены: иначе она открывалась сверху, и вставку не видно. */
export function revealInsertedScene({ blocks }: InsertedScene): void {
  const sheet = document.querySelector('.ProseMirror');
  if (!sheet || blocks < 1) return;
  const first = sheet.children[Math.max(0, sheet.children.length - blocks)];
  first?.scrollIntoView({ block: 'center' });
}
