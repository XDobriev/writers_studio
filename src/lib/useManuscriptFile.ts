import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import type { MeasuredManuscript } from './manuscriptVolume';
import { savePendingManuscript } from './pendingManuscript';

// Рукопись, выбранная на публичной странице до регистрации: калькулятор и /import-docx.

const ACCEPT = '.docx,.doc,.txt,.md,.markdown,.fb2,.epub';
const SIGNUP = '/login?tab=signup';
const NOTICES = {
  pro: 'Перенос FB2 и EPUB в книгу входит в Pro. Бесплатно переносится та же рукопись в DOCX, TXT или Markdown.',
  storage: 'Браузер не дал сохранить файл. Зарегистрироваться можно, но после входа придётся выбрать файл ещё раз. Возможно, открыто приватное окно или на устройстве нет места.',
};

/** `onOpen` — файл прочитан; `onSaveClick` — нажали «Сохранить как книгу». Для целей Метрики и сброса вида. */
export function useManuscriptFile(onOpen: () => void, onSaveClick: () => void) {
  const navigate = useNavigate();
  const [opened, setOpened] = useState<{ file: File; book: MeasuredManuscript } | null>(null);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<keyof typeof NOTICES | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const run = useRef(0);

  const openFile = async (file: File) => {
    const id = ++run.current;
    setReading(true);
    setError(null);
    setNotice(null);
    try {
      const { measureManuscript } = await import('./manuscriptVolume').catch(() => {
        throw new Error('Не удалось загрузить чтение файлов. Проверьте связь и выберите файл ещё раз.');
      });
      const book = await measureManuscript(file);
      if (id !== run.current) return;
      setOpened({ file, book });
      onOpen();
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
      accept: ACCEPT,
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
