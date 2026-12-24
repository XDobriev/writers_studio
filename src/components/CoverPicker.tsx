import { useEffect, useRef } from 'react';
import { Icon } from './Icon';
import { ErrorBanner } from './ErrorBanner';

export const COVERS = [
  '#7c1d1d', '#3d4a2e', '#1c3a4a', '#4a2e3c',
  '#2a4a3a', '#4a3a2a', '#1e2a4a', '#3a2a4a',
  '#4a2a1e', '#2a3a4a', '#1c4a32', '#4a1c3a',
];

export const isImageUrl = (v: string) => v.startsWith('http') || v.startsWith('blob:');

export function CoverPicker({
  value, onChange, uploading, onFileSelect, error,
}: {
  value: string;
  onChange: (c: string) => void;
  uploading?: boolean;
  onFileSelect?: (f: File) => void;
  /** Почему не загрузилась картинка: показывается здесь, а не вверху длинного окна, где её не видно. */
  error?: string | null;
}) {
  const hasImage = isImageUrl(value);
  const errorRef = useRef<HTMLDivElement>(null);

  // На телефоне обложка — последнее поле перед кнопками окна: без прокрутки сообщение осталось бы под ними.
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [error]);

  return (
    <div className="cover-picker">
      <label className="label">Обложка</label>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6, alignItems: 'center' }}>
        {COVERS.map((c, i) => (
          <button
            key={c}
            type="button"
            aria-label={`Обложка ${i + 1}`}
            aria-pressed={!hasImage && value === c}
            onClick={() => onChange(c)}
            disabled={uploading}
            className="cover-swatch"
            style={{
              cursor: uploading ? 'default' : 'pointer', padding: 0,
              opacity: uploading ? 0.5 : 1,
              background: `linear-gradient(160deg, ${c}, oklch(0.20 0.02 50))`,
              border: !hasImage && value === c ? '2px solid var(--accent)' : '2px solid transparent',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              transition: 'border-color 0.12s',
            }}
          >
            {!hasImage && value === c && (
              <span style={{ color: 'oklch(0.97 0.01 80)', fontSize: 'var(--fs-lg)', fontWeight: 700, lineHeight: 1 }}>✓</span>
            )}
          </button>
        ))}

        {onFileSelect && (
          <label
            title="Загрузить изображение"
            className={hasImage ? 'cover-upload-tile cover-upload-tile--on' : 'cover-upload-tile'}
            style={{
              borderRadius: 'var(--r-2)', cursor: uploading ? 'default' : 'pointer',
              border: hasImage ? '2px solid var(--accent)' : '2px dashed var(--border)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              background: hasImage ? `url(${value}) center/cover` : 'var(--surface-2)',
              color: 'var(--ink-3)',
              transition: 'border-color 0.12s',
              position: 'relative', overflow: 'hidden',
            }}
          >
            {!hasImage && !uploading && <Icon name="camera" size={16} />}
            {uploading && (
              <span style={{ fontSize: 'var(--fs-label)', color: 'var(--ink-3)' }}>…</span>
            )}
            {hasImage && (
              <div style={{
                position: 'absolute', inset: 0,
                background: 'oklch(0 0 0 / 0.35)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                <span style={{ color: 'var(--on-accent)', fontSize: 'var(--fs-lg)', fontWeight: 700 }}>✓</span>
              </div>
            )}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              aria-label="Загрузить свою обложку"
              aria-busy={uploading}
              // Не disabled: иначе на время загрузки фокус выпал бы из окна.
              onClick={(e) => { if (uploading) e.preventDefault(); }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onFileSelect(f);
                e.target.value = '';
              }}
            />
          </label>
        )}
      </div>
      {error && <div ref={errorRef} style={{ paddingTop: 10 }}><ErrorBanner message={error} size="sm" /></div>}
      {hasImage && (
        <button
          type="button"
          onClick={() => onChange(COVERS[0])}
          disabled={uploading}
          style={{ marginTop: 6, fontSize: 'var(--fs-meta)', color: 'var(--ink-3)', background: 'none', border: 'none', cursor: uploading ? 'default' : 'pointer', padding: 0, opacity: uploading ? 0.5 : 1 }}
        >
          Удалить изображение
        </button>
      )}
    </div>
  );
}
