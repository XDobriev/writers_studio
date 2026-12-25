// Текст, которому некуда вернуться: книга стала недоступна, а на устройстве остался
// неотправленный текст (L-17). Живёт вне страниц: редактор такой книги уже закрылся.
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../lib/auth';
import { LOST_TEXT_EVENT, forgetLostText, listLostTexts, type LostText } from '../lib/chapterDrafts';
import { htmlToText } from '../lib/htmlUtils';
import { ConfirmDialog } from './ConfirmDialog';
import { Dialog } from './Dialog';

function useLostTexts(): LostText[] {
  const [texts, setTexts] = useState(listLostTexts);
  useEffect(() => {
    const read = () => setTexts(listLostTexts());
    read();
    window.addEventListener(LOST_TEXT_EVENT, read);
    window.addEventListener('storage', read); // записала другая вкладка
    return () => {
      window.removeEventListener(LOST_TEXT_EVENT, read);
      window.removeEventListener('storage', read);
    };
  }, []);
  return texts;
}

// С разметкой, чтобы курсив пережил вставку обратно в редактор; не вышло — только текст.
async function copyToClipboard(html: string, plain: string): Promise<void> {
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard.write) {
    try {
      await navigator.clipboard.write([new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([plain], { type: 'text/plain' }),
      })]);
      return;
    } catch { /* пробуем простой текст */ }
  }
  await navigator.clipboard.writeText(plain);
}

const KIND_WORD: Record<LostText['kind'], string> = {
  chapter: 'главы',
  scene: 'сцены',
  note: 'заметки',
  character: 'персонажа',
  event: 'события',
  location: 'места',
  article: 'статьи',
};

function what({ kind, title }: LostText): string {
  // Имя персонажа, события или места бывает неизвестно (правили только описание), но оно у них есть.
  if (!title && (kind === 'character' || kind === 'event' || kind === 'location' || kind === 'article')) return KIND_WORD[kind];
  return `${KIND_WORD[kind]} «${title || 'Без названия'}»`;
}

function LostTextDialog({ text, open, onClose }: { text: LostText; open: boolean; onClose: () => void }) {
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const [status, setStatus] = useState('');
  const [confirming, setConfirming] = useState(false);
  const plain = htmlToText(text.content);

  useEffect(() => { setStatus(''); }, [open, text.id, text.content]);

  const copy = async () => {
    try {
      await copyToClipboard(text.content, plain);
      setStatus('Скопировано. Вставьте в свой файл или в другую книгу.');
    } catch {
      areaRef.current?.select();
      setStatus('Не удалось скопировать. Выделите текст и скопируйте вручную.');
    }
  };

  return (
    <div className="ym-hide-content ym-disable-keys">
      <Dialog open={open} onClose={onClose} label="Несохранённый текст" width={560}>
        <h2 className="dialog__title">Текст {what(text)}</h2>
        <textarea ref={areaRef} className="lost-text__area" readOnly value={plain} aria-label="Несохранённый текст" />
        <p className="dialog__desc lost-text__status" role="status">{status}</p>
        <div className="dialog__actions lost-text__actions">
          <button type="button" className="btn btn--danger-ghost" onClick={() => setConfirming(true)}>Удалить с устройства</button>
          <button type="button" className="btn btn--ghost" onClick={onClose}>Закрыть</button>
          <button type="button" className="btn btn--primary" onClick={() => { void copy(); }}>Скопировать</button>
        </div>
      </Dialog>
      <ConfirmDialog
        open={confirming}
        message={`Удалить текст ${what(text)}? Он есть только на этом устройстве, вернуть его будет нельзя.`}
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false);
          onClose();
          forgetLostText(text.key);
        }}
      />
    </div>
  );
}

export function LostTextNotice() {
  const { session } = useAuth();
  const texts = useLostTexts();
  const [open, setOpen] = useState(false);
  const text = texts[0];

  if (!session || !text) return null;

  return (
    <>
      {/* Название из рукописи не пишется Вебвизором. */}
      <div className="lost-text-notice ym-hide-content" role="alert">
        <span>
          Книга вам больше недоступна: вас убрали из соавторов или книгу удалили. Несохранённый
          текст {what(text)} остался только на этом устройстве{texts.length > 1 ? `, и ещё ${texts.length - 1}` : ''}.
        </span>
        <button type="button" className="btn btn--primary" onClick={() => setOpen(true)}>Забрать текст</button>
      </div>
      <LostTextDialog text={text} open={open} onClose={() => setOpen(false)} />
    </>
  );
}
