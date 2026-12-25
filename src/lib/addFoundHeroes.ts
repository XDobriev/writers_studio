// Карточки для героев, которых автор отметил на экране после импорта.
import { createCharacter, type Character } from './characters';

export interface HeroToAdd {
  /** Id выдаёт страница: повтор после обрыва связи не создаст двойника. */
  id: string;
  name: string;
  aliases: string[];
}

/** По одному и по порядку: на первой ошибке останавливается, уже созданные остаются. */
export async function addFoundHeroes({ bookId, userId, position, heroes, onAdded }: {
  bookId: string;
  userId: string;
  position: number;
  heroes: readonly HeroToAdd[];
  onAdded: (character: Character) => void;
}): Promise<void> {
  for (const [i, { id, name, aliases }] of heroes.entries()) {
    // Кто главный, знает только автор: в карточке роль меняется одним нажатием.
    onAdded(await createCharacter(bookId, userId, { id, name, aliases, role: 'secondary', position: position + i }));
  }
}
