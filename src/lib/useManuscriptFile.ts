import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { savePendingManuscript } from './pendingManuscript';

// Рукопись, выбранная на публичной странице до регистрации: калькулятор, /import-docx и конвертер.

/** Какие файлы принимает страница и чем их читает. */
export interface ManuscriptSource<T> {
  accept: string;
  read: (file: File) => Promise<T>;
}

/** Модуль чтения грузится при выборе файла: без сети об этом надо сказать словами. */
export function loadReader<M>(loading: Promise<M>): Promise<M> {
  return loading.catch(() => {
    throw new Error('Не удалось загрузить чтение файлов. Проверьте связь и выберите файл ещё раз.');
  });
}

/** Любая рукопись, которую умеет импорт: показываем объём. */
export const ANY_MANUSCRIPT = {
  accept: '.docx,.doc,.txt,.md,.markdown,.fb2,.epub',
  read: async (file: File) => (await loadReader(import('./manuscriptVolume'))).measureManuscript(file),
};
const SIGNUP = '/login?tab=signup';
const NOTICES = {
  pro: 'Перенос FB2 и EPUB в книгу входит в Pro. Бесплатно переносится та же рукопись в DOCX, TXT или Markdown.',
  storage: 'Браузер не дал сохранить файл. Зарегистрироваться можно, но после входа придётся выбрать файл ещё раз. Возможно, открыто приватное окно или на устройстве нет места.',
};

/** `onOpen` — файл прочитан; `onSaveClick` — рукопись забирают в студию. Для целей Метрики и сброса вида. */
export function useManuscriptFile<T extends { needsPro?: boolean; release?: () => void }>(
  source: ManuscriptSource<T>, onOpen: (book: T) => void, onSaveClick: () => void,
) {
  const navigate = useNavigate();
  const [opened, setOpened] = useState<{ file: File; book: T } | null>(null);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<keyof typeof NOTICES | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const run = useRef(0);
  // Ушли со страницы, пока файл читался: результат уже никому не нужен.
  useEffect(() => () => { run.current += 1; }, []);

  const openFile = async (file: File) => {
    const id = ++run.current;
    setReading(true);
    setError(null);
    setNotice(null);
    try {
      const book = await source.read(file);
      if (id !== run.current) {
        book.release?.();
        return;
      }
      setOpened({ file, book });
      onOpen(book);
    } catch (e) {
      if (id === run.current) setError(e instanceof Error ? e.message : 'Не удалось прочитать файл.');
    } finally {
      if (id === run.current) setReading(false);
    }
  };

  const save = async (proAccepted = false) => {
    if (!opened || saving) return;
    if (!proAccepted) onSaveClick();
    if (opened.book.needsPro && !proAccepted) {
      setNotice('pro');
      return;
    }
    setSaving(true);
    const saved = await savePendingManuscript(opened.file);
    setSaving(false);
    if (saved) navigate(SIGNUP);
    else setNotice('storage');
  };

  return {
    opened,
    reading,
    saving,
    error,
    notice: notice && NOTICES[notice],
    /** «Продолжить» под предупреждением. */
    proceed: () => { if (notice === 'pro') void save(true); else navigate(SIGNUP); },
    save: () => void save(),
    pick: () => input.current?.click(),
    inputProps: {
      ref: input,
      type: 'file',
      accept: source.accept,
      hidden: true,
      'aria-label': 'Файл рукописи',
      onChange: (e: ChangeEvent<HTMLInputElement>) => {
        const picked = e.target.files?.[0];
        e.target.value = '';
        if (picked) void openFile(picked);
      },
    },
    dragOver,
    dropProps: {
      onDragOver: (e: DragEvent) => { e.preventDefault(); setDragOver(true); },
      onDragLeave: (e: DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false); },
      onDrop: (e: DragEvent) => {
        e.preventDefault();
        setDragOver(false);
        const dropped = e.dataTransfer.files[0];
        if (dropped) void openFile(dropped);
      },
    },
  };
}
