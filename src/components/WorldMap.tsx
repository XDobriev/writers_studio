import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useResponsive } from '../lib/useResponsive';
import { plural } from '../lib/i18n';
import { TYPE_GLYPHS, TYPE_LABELS, type Location, type LocationPatch, type LocationType } from '../lib/locations';
import { CONNECTION_STYLES, type LocationConnection, type ConnectionPatch } from '../lib/connections';
import { useDebouncedSave } from '../lib/useDebouncedSave';
import { useFocusAfterDelete, useFocusIfLost } from '../lib/useModalFocus';
import type { SeenText } from '../lib/longText';
import { getMapTemplate, type MapTemplateId } from '../lib/mapTemplates';
import { CANVAS_H as CH, CANVAS_W as CW, connectionGeometry, fitPlaces, labelsCollide, pinLabel, PIN_LABEL_MAX } from '../lib/mapGeometry';
import type { MapMode } from '../pages/Map';
import { MapStampsLayer } from './MapStampsLayer';
import { MapLocationList } from './MapLocationList';
import type { ChapterRef } from '../lib/locationMentions';
import { StampPopup } from './StampPopup';
import { Icon } from './Icon';
import { type MapStamp, type StampPatch } from '../lib/mapStamps';

/** Ширина карточки связи: название, стиль и корзина в одну строку. */
const CONN_CARD_W = 304;
const SCALE_MIN = 0.15;
const SCALE_MAX = 5;
const DRAG_THRESHOLD = 5;
const HINT_BOTTOM = 16;
// Подсказка на телефоне шириной от 320 px — не больше двух строк.
const HINT_PHONE_HEIGHT = 42;

interface WorldMapProps {
  locations: Location[];
  connections: LocationConnection[];
  bgUrl: string | null;
  template?: string | null;
  mode: MapMode;
  /** «Разместить» сама включает режим «Место»: в других режимах касание карты место не ставит. */
  onModeChange?: (mode: MapMode) => void;
  onUpdate: (id: string, patch: LocationPatch, seen?: SeenText) => Promise<boolean> | void;
  /** Немедленный локальный патч кэша при вводе названия, чтобы список мест и редактор не показывали старое имя (B-53). */
  onPatchLocal?: (id: string, patch: LocationPatch) => void;
  /** Созданное место: его карточка сразу открывается. Пусто — не создано. */
  onCreate: (x: number, y: number) => Promise<Location | undefined> | void;
  onDelete: (id: string) => void;
  onCreateConnection: (fromId: string, toId: string) => Promise<LocationConnection | undefined>;
  onDeleteConnection: (id: string) => void;
  onUpdateConnection: (id: string, patch: ConnectionPatch) => Promise<boolean> | void;
  stamps: MapStamp[];
  onCreateStamp: (x: number, y: number) => void;
  /** false — не записано: размер отправится ещё раз. */
  onUpdateStamp: (id: string, patch: StampPatch) => Promise<boolean> | void;
  onDeleteStamp: (id: string) => void;
  /** Места, упомянутые в главах, и переход в главу (список локаций). */
  chaptersByLocation?: Map<string, ChapterRef[]>;
  onOpenChapter?: (chapterId: string) => void;
  /** Локация, выбранная при открытии (из ссылки редактора). */
  initialSelectedId?: string | null;
  /** Какое место открыто: демо держит его в адресе. */
  onSelectionChange?: (locId: string | null) => void;
  /** Что ещё показать в карточке места: события хронологии. */
  renderLinks?: (locId: string) => ReactNode;
  /** Режим чтения (демо): панорамирование, масштаб и просмотр описаний без редактирования. */
  readOnly?: boolean;
  /** Слой поверх холста (без списка локаций). Свой интерактив обязан гасить pointerdown. */
  children?: ReactNode;
}

function TemplateBg({ id }: { id: MapTemplateId }) {
  if (id === 'sea') {
    return (
      <>
        <defs>
          <linearGradient id="wm-g" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#060e1c"/>
            <stop offset="100%" stopColor="#091526"/>
          </linearGradient>
          <pattern id="wm-w" width={80} height={40} patternUnits="userSpaceOnUse">
            <path d="M0 20 Q20 10 40 20 Q60 30 80 20" fill="none" stroke="#1a3a5c" strokeWidth={0.7} opacity={0.4}/>
          </pattern>
          <pattern id="wm-l" width={160} height={80} patternUnits="userSpaceOnUse">
            <line x1={80} y1={0} x2={80} y2={80} stroke="#1e4570" strokeWidth={0.3} opacity={0.3}/>
            <line x1={0} y1={40} x2={160} y2={40} stroke="#1e4570" strokeWidth={0.3} opacity={0.3}/>
          </pattern>
        </defs>
        <rect width={CW} height={CH} fill="url(#wm-g)"/>
        <rect width={CW} height={CH} fill="url(#wm-w)"/>
        <rect width={CW} height={CH} fill="url(#wm-l)"/>
        <rect width={CW} height={CH} fill="none" stroke="#1e4570" strokeWidth={1.5} opacity={0.5}/>
        <rect x={12} y={12} width={CW - 24} height={CH - 24} fill="none" stroke="#1e4570" strokeWidth={0.6} strokeDasharray="8 4" opacity={0.35}/>
      </>
    );
  }
  if (id === 'paper') {
    return (
      <>
        <defs>
          <pattern id="wm-g" width={40} height={40} patternUnits="userSpaceOnUse">
            <line x1={40} y1={0} x2={40} y2={40} stroke="#c8b89a" strokeWidth={0.4} opacity={0.5}/>
            <line x1={0} y1={40} x2={40} y2={40} stroke="#c8b89a" strokeWidth={0.4} opacity={0.5}/>
          </pattern>
          <pattern id="wm-c" width={200} height={200} patternUnits="userSpaceOnUse">
            <line x1={100} y1={0} x2={100} y2={200} stroke="#b8a080" strokeWidth={0.8} opacity={0.3}/>
            <line x1={0} y1={100} x2={200} y2={100} stroke="#b8a080" strokeWidth={0.8} opacity={0.3}/>
          </pattern>
        </defs>
        <rect width={CW} height={CH} fill="#f7f2e8" rx={6}/>
        <rect width={CW} height={CH} fill="url(#wm-g)" rx={6}/>
        <rect width={CW} height={CH} fill="url(#wm-c)" rx={6}/>
        <rect width={CW} height={CH} fill="none" rx={6} stroke="#c8b89a" strokeWidth={1.5}/>
        <rect x={16} y={16} width={CW - 32} height={CH - 32} fill="none" rx={3} stroke="#c8b89a" strokeWidth={0.6} strokeDasharray="6 4" opacity={0.6}/>
      </>
    );
  }
  if (id === 'dark') {
    return (
      <>
        <defs>
          <radialGradient id="wm-g" cx="50%" cy="50%" r="70%">
            <stop offset="0%" stopColor="#1a1a22"/>
            <stop offset="100%" stopColor="#0e0e14"/>
          </radialGradient>
          <pattern id="wm-d" width={32} height={32} patternUnits="userSpaceOnUse">
            <circle cx={16} cy={16} r={0.7} fill="#5050a0" opacity={0.12}/>
          </pattern>
          <pattern id="wm-x" width={160} height={160} patternUnits="userSpaceOnUse">
            <line x1={79} y1={76} x2={81} y2={84} stroke="#6060b0" strokeWidth={0.4} opacity={0.2}/>
            <line x1={76} y1={80} x2={84} y2={80} stroke="#6060b0" strokeWidth={0.4} opacity={0.2}/>
          </pattern>
        </defs>
        <rect width={CW} height={CH} fill="url(#wm-g)"/>
        <rect width={CW} height={CH} fill="url(#wm-d)"/>
        <rect width={CW} height={CH} fill="url(#wm-x)"/>
        <rect width={CW} height={CH} fill="none" stroke="#303060" strokeWidth={1} opacity={0.4}/>
        <rect x={14} y={14} width={CW - 28} height={CH - 28} fill="none" stroke="#404080" strokeWidth={0.5} strokeDasharray="5 5" opacity={0.25}/>
      </>
    );
  }
  // parchment (default)
  return (
    <>
      <defs>
        <radialGradient id="wm-g" cx="50%" cy="50%" r="65%">
          <stop offset="0%"   stopColor="#3d2e1e"/>
          <stop offset="100%" stopColor="#1e150d"/>
        </radialGradient>
        <pattern id="wm-d" width={48} height={48} patternUnits="userSpaceOnUse">
          <circle cx={24} cy={24} r={0.9} fill="#9a7a52" opacity={0.18}/>
        </pattern>
      </defs>
      <rect x={0} y={0} width={CW} height={CH} fill="url(#wm-g)" rx={8}/>
      <rect x={0} y={0} width={CW} height={CH} fill="url(#wm-d)" rx={8}/>
      <rect x={0} y={0} width={CW} height={CH} fill="none" rx={8} stroke="#5a3f28" strokeWidth={2}/>
      <rect x={18} y={18} width={CW - 36} height={CH - 36} fill="none" rx={4} stroke="#4a3420" strokeWidth={0.8} strokeDasharray="10 5" opacity={0.5}/>
    </>
  );
}

// Подписи масштабируются вместе с картой, но на экране не бывают мельче MIN_LABEL_PX:
// на планшете карта вписана в полосу около 300 px, и названия были высотой 2–3 px (B-27).
const MIN_LABEL_PX = 10;
const LABEL_PX = 12;
const labelSize = (scale: number) => Math.max(LABEL_PX, MIN_LABEL_PX / Math.max(scale, SCALE_MIN));
// Названия дорог длиннее названий мест и на совсем мелкой карте ложатся поверх них.
const ROAD_LABEL_MIN_SCALE = 0.35;

export function WorldMap({
  locations, connections, bgUrl, template, mode, onModeChange,
  onUpdate, onPatchLocal, onCreate, onDelete,
  onCreateConnection, onDeleteConnection, onUpdateConnection,
  stamps,
  onCreateStamp, onUpdateStamp, onDeleteStamp,
  chaptersByLocation, onOpenChapter, initialSelectedId, renderLinks, onSelectionChange,
  readOnly = false,
  children,
}: WorldMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const locationsRef = useRef(locations);
  locationsRef.current = locations;
  const { isMobile, isTablet, isTouch } = useResponsive();

  // ── Pan / zoom state ─────────────────────────────────────────────────────
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [scale, setScale] = useState(1);
  const scaleRef = useRef(scale);
  const panValRef = useRef(pan);
  useEffect(() => { scaleRef.current = scale; }, [scale]);
  useEffect(() => { panValRef.current = pan; }, [pan]);

  // ── Selection state ──────────────────────────────────────────────────────
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId ?? null);
  const onSelectionRef = useRef(onSelectionChange);
  onSelectionRef.current = onSelectionChange;
  useEffect(() => { onSelectionRef.current?.(selectedId); }, [selectedId]);
  // В демо место живёт в адресе: «Назад» и повторный вход в раздел меняют его при открытой карте.
  useEffect(() => { if (readOnly) setSelectedId(initialSelectedId ?? null); }, [readOnly, initialSelectedId]);
  const [selectedConnId, setSelectedConnId] = useState<string | null>(null);
  const [connectFrom, setConnectFrom] = useState<string | null>(null);
  const [dragPinPos, setDragPinPos] = useState<{ id: string; x: number; y: number } | null>(null);
  const [pendingPinPos, setPendingPinPos] = useState<{ id: string; x: number; y: number } | null>(null);
  const [selectedStampId, setSelectedStampId] = useState<string | null>(null);
  const [dragStampPos, setDragStampPos] = useState<{ id: string; x: number; y: number } | null>(null);
  const [pendingStampPos, setPendingStampPos] = useState<{ id: string; x: number; y: number } | null>(null);
  const stampDragRef = useRef<{ id: string; startPX: number; startPY: number } | null>(null);
  const [pendingPlaceId, setPendingPlaceId] = useState<string | null>(null);
  const [unmappedSheetOpen, setUnmappedSheetOpen] = useState(false);

  // ── Interaction refs ─────────────────────────────────────────────────────
  // connId — связь под указателем на нажатии: после захвата указателя pointerup приходит холсту.
  // closing — нажатие закрыло открытое окошко (место, связь, рельеф): этот же щелчок ничего не ставит на карту.
  const panRef = useRef<{ px: number; py: number; ox: number; oy: number; connId: string | null; closing: boolean } | null>(null);
  const pinDragRef = useRef<{ id: string; startPX: number; startPY: number } | null>(null);
  const touchRef = useRef<{ dist: number; scale: number; cx: number; cy: number } | null>(null);

  // Popup edit state (debounced to onUpdate)
  const [editName, setEditName] = useState('');
  const [editType, setEditType] = useState<LocationType>('city');
  const [editRole, setEditRole] = useState('');
  const [editDesc, setEditDesc] = useState('');

  // Connection popup edit state
  const [editConnLabel, setEditConnLabel] = useState('');
  const [editConnStyle, setEditConnStyle] = useState<LocationConnection['style']>('road');
  const [editPinSize, setEditPinSize] = useState(1);
  const [previewStampSize, setPreviewStampSize] = useState<{ id: string; size: number } | null>(null);


  // ── Initial fit ──────────────────────────────────────────────────────────
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    // Читателю на телефоне и планшете (демо) нужны места, а не поля карты: вписываем их над подсказкой.
    // isTablet — всё уже 1024 px, телефон тоже.
    const fitView = (width: number, height: number) => {
      if (readOnly && isTablet) {
        const places = locationsRef.current.flatMap(l => (l.x == null || l.y == null ? [] : [{ x: l.x, y: l.y, name: l.name }]));
        return fitPlaces(places, width, height - HINT_BOTTOM - HINT_PHONE_HEIGHT);
      }
      // На телефоне (< 768 px) в портретной ориентации вписывание по ширине оставляет карту полоской в треть экрана —
      // там масштаб по высоте и видна середина (docs/features/maps.md). На планшете и десктопе вписываем карту целиком.
      // Полоса подсказки в высоту не входит: иначе место у нижнего края карты лежит под ней.
      const portrait = isMobile && height > width;
      const s = portrait ? (height - HINT_BOTTOM - HINT_PHONE_HEIGHT) / CH : Math.min(width / CW, height / CH) * 0.85;
      return { scale: s, x: (width - CW * s) / 2, y: portrait ? 0 : (height - CH * s) / 2 };
    };
    let fitted: ReturnType<typeof fitView> = null;
    const fit = () => {
      const { width, height } = el.getBoundingClientRect();
      if (!width || !height) return; // холст ещё без размера: вписывать не во что
      const pan = panValRef.current;
      if (fitted && (scaleRef.current !== fitted.scale || pan.x !== fitted.x || pan.y !== fitted.y)) return;
      const v = fitView(width, height);
      if (!v) return;
      const p = { x: v.x, y: v.y };
      setScale(v.scale); scaleRef.current = v.scale;
      setPan(p);         panValRef.current = p;
      fitted = v;
    };
    fit();
    // Холст меняет размер и после открытия: закрыли баннер о куки, повернули телефон, загрузился шрифт и кнопки
    // над картой перенеслись. Вписываем заново, пока вид не сдвинули и не приблизили сами.
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isMobile, isTablet, readOnly]);

  // ── Wheel zoom ───────────────────────────────────────────────────────────
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if ((e.target as Element).closest('.map-card')) return; // карточка места прокручивается сама
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
      setScale(prev => {
        const ns = Math.max(SCALE_MIN, Math.min(SCALE_MAX, prev * factor));
        setPan(p => ({ x: mx - (mx - p.x) * (ns / prev), y: my - (my - p.y) * (ns / prev) }));
        scaleRef.current = ns;
        return ns;
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // ── Pinch-to-zoom (mobile) ───────────────────────────────────────────────
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length >= 2) e.preventDefault();
    };
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    return () => el.removeEventListener('touchmove', onTouchMove);
  }, []);

  const onTouchStart = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      touchRef.current = {
        dist: Math.hypot(dx, dy),
        scale: scaleRef.current,
        cx: (e.touches[0].clientX + e.touches[1].clientX) / 2,
        cy: (e.touches[0].clientY + e.touches[1].clientY) / 2,
      };
      // Второе касание — отменяем pan-drag и перетаскивание пина/штампа от первого пальца,
      // иначе pinch и drag дерутся: пин уезжает вслед за зумом.
      panRef.current = null;
      pinDragRef.current = null;
      stampDragRef.current = null;
      setDragPinPos(null);
      setDragStampPos(null);
    }
  }, []);

  const onTouchMove = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 2 || !touchRef.current) return;
    const dx = e.touches[0].clientX - e.touches[1].clientX;
    const dy = e.touches[0].clientY - e.touches[1].clientY;
    const newDist = Math.hypot(dx, dy);
    const factor = newDist / touchRef.current.dist;
    const newScale = Math.max(SCALE_MIN, Math.min(SCALE_MAX, touchRef.current.scale * factor));
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const mx = touchRef.current.cx - rect.left;
    const my = touchRef.current.cy - rect.top;
    setScale(prev => {
      setPan(p => ({
        x: mx - (mx - p.x) * (newScale / prev),
        y: my - (my - p.y) * (newScale / prev),
      }));
      scaleRef.current = newScale;
      return newScale;
    });
  }, []);

  const canvasRef = useRef<SVGSVGElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const openedNewRef = useRef({ id: '', at: 0 });
  const justOpenedNew = () => Date.now() - openedNewRef.current.at < 500;
  // Карточка нового места встаёт под палец: второе касание двойного открывало в ней список типов или нажимало «Удалить».
  const ignoreDoubleTap = {
    onPointerDownCapture: (e: React.PointerEvent) => { if (justOpenedNew()) e.stopPropagation(); },
    onTouchEndCapture: (e: React.TouchEvent) => { if (e.cancelable && justOpenedNew()) e.preventDefault(); },
  };
  const onTouchEnd = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
    touchRef.current = null;
    // Карточка уже открылась по pointerup, а щелчок того же касания браузер шлёт следом — и он нажал бы
    // то, что оказалось под пальцем: «Снять с карты», «Удалить», крестик. Холсту щелчок не нужен.
    const target = e.target as Element;
    if (!e.cancelable || (target !== e.currentTarget && !canvasRef.current?.contains(target))) return;
    e.preventDefault();
    // Вместе со щелчком отменяется и уход фокуса из поля: иначе клавиатура осталась бы на экране.
    // Кроме названия места, которое только что открылось: второе касание двойного забирало из него курсор.
    const active = document.activeElement;
    if (active === nameInputRef.current && justOpenedNew()) return;
    if (active instanceof HTMLElement) active.blur();
  }, []);

  // ── Esc ──────────────────────────────────────────────────────────────────
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return; // Escape занял вопрос об удалении поверх карты
      setPendingPlaceId(null);
      setConnectFrom(null);
      setSelectedId(null);
      setSelectedConnId(null);
      setSelectedStampId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Reset connectFrom when mode changes away from connect
  useEffect(() => {
    if (mode !== 'connect') setConnectFrom(null);
    // Иначе, вернувшись к «Месту», касание переставило бы забытую локацию вместо создания новой.
    if (mode !== 'place') setPendingPlaceId(null);
  }, [mode]);

  useEffect(() => {
    if (mode !== 'stamp') setSelectedStampId(null);
  }, [mode]);

  // Clear pending positions once React Query cache confirms the new coordinates
  useEffect(() => {
    if (!pendingStampPos) return;
    const s = stamps.find(st => st.id === pendingStampPos.id);
    const round = (v: number) => Math.round(v * 1000) / 1000;
    if (!s || (round(s.x) === round(pendingStampPos.x) && round(s.y) === round(pendingStampPos.y))) setPendingStampPos(null);
  }, [stamps, pendingStampPos]);

  useEffect(() => {
    if (!pendingPinPos) return;
    const l = locations.find(loc => loc.id === pendingPinPos.id);
    const round = (v: number) => Math.round(v * 1000) / 1000;
    if (!l || l.x == null || l.y == null || (round(l.x) === round(pendingPinPos.x) && round(l.y) === round(pendingPinPos.y))) setPendingPinPos(null);
  }, [locations, pendingPinPos]);

  // ── Popup field sync when selection changes ──────────────────────────────
  // Поля попапа заполняются из кэша только при выборе другой локации/связи.
  // Синхронизация на каждое изменение массива (ответ сервера, перетаскивание пина)
  // откатывала текст, напечатанный за время запроса.
  const syncedLocRef = useRef<string | null>(null);
  useEffect(() => {
    if (!selectedId) { syncedLocRef.current = null; return; }
    if (syncedLocRef.current === selectedId) return;
    const loc = locations.find(l => l.id === selectedId);
    if (!loc) return;
    syncedLocRef.current = selectedId;
    setEditName(loc.name);
    setEditType(loc.type);
    setEditRole(loc.role);
    setEditDesc(loc.description);
    setEditPinSize(loc.size ?? 1);
  }, [selectedId, locations]);

  const syncedConnRef = useRef<string | null>(null);
  useEffect(() => {
    if (!selectedConnId) { syncedConnRef.current = null; return; }
    if (syncedConnRef.current === selectedConnId) return;
    const conn = connections.find(c => c.id === selectedConnId);
    if (!conn) return;
    syncedConnRef.current = selectedConnId;
    setEditConnLabel(conn.label);
    setEditConnStyle(conn.style);
  }, [selectedConnId, connections]);

  // ── Debounced patch helpers ──────────────────────────────────────────────
  // Очереди по id: патчи копятся (название и стиль связи не затирают друг друга),
  // смена выбранной локации и уход со страницы дописывают незаписанное.
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;
  const onUpdateConnRef = useRef(onUpdateConnection);
  onUpdateConnRef.current = onUpdateConnection;
  const { scheduleSave: scheduleUpdate } = useDebouncedSave<LocationPatch>(async (id, p, seen) => {
    const saved = await (seen ? onUpdateRef.current(id, p, seen) : onUpdateRef.current(id, p));
    if (saved === false) throw new Error('location save failed');
  }, 500, (id) => {
    const bookId = locations.find((l) => l.id === id)?.book_id;
    return bookId ? { kind: 'location_update', bookId } : null;
  });
  const { scheduleSave: scheduleConnUpdate } = useDebouncedSave<ConnectionPatch>(async (id, p) => {
    if ((await onUpdateConnRef.current(id, p)) === false) throw new Error('connection save failed');
  }, 500, (id) => {
    const bookId = connections.find((c) => c.id === id)?.book_id;
    return bookId ? { kind: 'connection_update', bookId } : null;
  });


  // Не по отпусканию мыши: стрелки клавиатуры его не присылают, и размер терялся.
  const changePinSize = (id: string, size: number) => {
    setEditPinSize(size);
    onPatchLocal?.(id, { size });
    scheduleUpdate(id, { size });
  };
  const { scheduleSave: scheduleStampUpdate, flush: flushStampUpdate, cancel: cancelStampUpdate } =
    useDebouncedSave<StampPatch>(async (id, p) => {
      if ((await onUpdateStamp(id, p)) === false) throw new Error('stamp save failed');
    }, 500);
  const changeStampSize = (id: string, size: number) => {
    setPreviewStampSize({ id, size });
    scheduleStampUpdate(id, { size });
  };
  // Окно закрыли раньше паузы: пишем сразу, иначе рельеф на миг вернётся к старому размеру.
  useEffect(() => {
    if (selectedStampId) return;
    void flushStampUpdate();
    setPreviewStampSize(null);
  }, [selectedStampId, flushStampUpdate]);

  const startPlacing = (id: string) => {
    setPendingPlaceId(id);
    if (mode !== 'place') onModeChange?.('place');
  };

  const pickForConnection = (id: string) => {
    if (!connectFrom) {
      setConnectFrom(id);
    } else if (connectFrom !== id) {
      setConnectFrom(null);
      // Новая связь — дорога без названия. Такая между этими местами уже есть — открываем её: вторая легла бы
      // точно поверх. Подписанная дорога не мешает: рядом с ней автор может проводить реку, она рисуется дугой.
      const same = connections.find(c => c.style === 'road' && !c.label.trim()
        && ((c.from_id === connectFrom && c.to_id === id) || (c.from_id === id && c.to_id === connectFrom)));
      if (same) { setSelectedConnId(same.id); return; }
      void onCreateConnection(connectFrom, id).then(created => {
        if (created) setSelectedConnId(created.id);
      });
    }
  };

  // ── Клавиатурный путь: список локаций ────────────────────────────────────
  const addRef = useRef<HTMLButtonElement>(null);
  const focusAfterDelete = useFocusAfterDelete(locations, addRef);
  const listEl = (selector: string) => containerRef.current?.parentElement?.querySelector<HTMLElement>(selector);
  const focusListItem = (id: string) => listEl(`[data-loc-list-id="${id}"]`)?.focus();
  const handleListActivate = (id: string) => {
    if (mode === 'connect') { pickForConnection(id); return; }
    const isOpening = selectedId !== id;
    setSelectedId(isOpening ? id : null);
    setSelectedConnId(null);
    if (isOpening) requestAnimationFrame(() => nameInputRef.current?.focus());
  };
  const viewCenter = () => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0.5, y: 0.5 };
    const { x, y } = getLogical(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return { x: Math.min(Math.max(x, 0), 1), y: Math.min(Math.max(y, 0), 1) };
  };
  // Новое место: карточка открыта, название выделено — печатать можно сразу.
  const [newPlaceId, setNewPlaceId] = useState<string | null>(null);
  const createSeqRef = useRef(0);
  const selectedConn = connections.find(c => c.id === selectedConnId);
  const openCard = selectedId ?? selectedConn?.id;
  const viewRef = useRef({ mode, openCard });
  viewRef.current = { mode, openCard };
  const createPlace = (x: number, y: number) => {
    const seq = ++createSeqRef.current;
    const openBefore = openCard; // из списка место добавляют и при открытой карточке: новая её сменит
    void Promise.resolve(onCreate(x, y)).then(created => {
      if (!created) {
        // Повтор двойного щелчка отброшен или запись не удалась: ждём предыдущее место.
        if (seq === createSeqRef.current) createSeqRef.current--;
        return;
      }
      // Пока место сохранялось, автор мог добавить следующее, открыть другое или сменить режим.
      if (seq !== createSeqRef.current || viewRef.current.mode !== 'place' || viewRef.current.openCard !== openBefore) return;
      openedNewRef.current = { id: created.id, at: Date.now() };
      setSelectedId(created.id);
      setSelectedConnId(null);
      setNewPlaceId(created.id);
    });
  };
  const newPlaceShown = !!newPlaceId && selectedId === newPlaceId
    && editName !== '' && locations.some(l => l.id === newPlaceId && l.name === editName);
  useEffect(() => {
    if (!newPlaceShown) return;
    nameInputRef.current?.focus();
    nameInputRef.current?.select();
    setNewPlaceId(null);
  }, [newPlaceShown]);
  // «Снять с карты»: место уходит в «Не размещены» не сразу, а его прежняя строка исчезает вместе с фокусом.
  const [takenOffId, setTakenOffId] = useState<string | null>(null);
  const takenOff = locations.find(l => l.id === takenOffId && l.x === null)?.id;
  useFocusIfLost(takenOff, () => (takenOff ? listEl(`[data-focus-id="${takenOff}"]`) ?? containerRef.current : null));
  const takeOffMap = (id: string) => {
    listEl(`[data-loc-list-id="${id}"]`)?.focus();
    setTakenOffId(id);
    onUpdate(id, { x: null, y: null });
    setSelectedId(null);
  };
  // Закрылась карточка, список или вопрос, где был фокус: он остаётся на карте, а не в начале страницы.
  useFocusIfLost(`${openCard} ${selectedStampId} ${unmappedSheetOpen} ${pendingPlaceId}`, () => containerRef.current);
  const handleListAdd = () => { const { x, y } = viewCenter(); createPlace(x, y); };
  const handleListPlaceCenter = (id: string) => { const { x, y } = viewCenter(); onUpdate(id, { x, y }); };
  const handleListMove = (id: string, dx: number, dy: number) => {
    const loc = locations.find(l => l.id === id);
    if (!loc || loc.x == null || loc.y == null) return;
    const base = pendingPinPos?.id === id ? pendingPinPos : { x: loc.x, y: loc.y };
    const next = {
      x: Math.min(Math.max(base.x + dx, 0), 1),
      y: Math.min(Math.max(base.y + dy, 0), 1),
    };
    setPendingPinPos({ id, ...next });
    scheduleUpdate(id, next);
  };

  // ── Auto-resize textarea helper ──────────────────────────────────────────
  const autoResize = (el: HTMLTextAreaElement) => {
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 160) + 'px';
    el.style.overflowY = el.scrollHeight > 160 ? 'auto' : 'hidden';
  };

  // ── Coordinate helper ────────────────────────────────────────────────────
  const getLogical = (clientX: number, clientY: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: (clientX - rect.left - panValRef.current.x) / (scaleRef.current * CW),
      y: (clientY - rect.top  - panValRef.current.y) / (scaleRef.current * CH),
    };
  };

  // ── Pointer events ───────────────────────────────────────────────────────
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const target = e.target as Element;
    const stampEl = target.closest('[data-stamp-id]');
    const locEl   = target.closest('[data-loc-id]');

    if (!readOnly && mode === 'stamp' && stampEl) {
      const id = stampEl.getAttribute('data-stamp-id')!;
      e.currentTarget.setPointerCapture(e.pointerId);
      const stamp = stamps.find(s => s.id === id);
      if (!stamp) return;
      stampDragRef.current = { id, startPX: e.clientX, startPY: e.clientY };
      setDragStampPos({ id, x: stamp.x, y: stamp.y });
      return;
    }

    if (locEl && (readOnly || mode !== 'stamp')) {
      const id = locEl.getAttribute('data-loc-id')!;
      if (readOnly) {
        setSelectedId(prev => prev === id ? null : id);
        setSelectedConnId(null);
        return;
      }
      if (mode === 'connect') return;
      e.currentTarget.setPointerCapture(e.pointerId);
      const loc = locations.find(l => l.id === id);
      if (!loc || loc.x == null || loc.y == null) return;
      pinDragRef.current = { id, startPX: e.clientX, startPY: e.clientY };
      setDragPinPos({ id, x: loc.x, y: loc.y });
    } else {
      e.currentTarget.setPointerCapture(e.pointerId);
      // Только то, что видно: у неразмещённого места на компьютере карточки нет, а удалённая связь могла остаться выбранной.
      const closing = (mode === 'place' && !!selected && (isMobile || selected.x != null)) || !!selectedConn || !!selectedStamp;
      setSelectedId(null);
      setSelectedConnId(null);
      setSelectedStampId(null);
      const connId = target.closest('[data-conn-id]')?.getAttribute('data-conn-id') ?? null;
      panRef.current = { px: e.clientX, py: e.clientY, ox: panValRef.current.x, oy: panValRef.current.y, connId, closing };
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (stampDragRef.current) {
      const { x, y } = getLogical(e.clientX, e.clientY);
      setDragStampPos({ id: stampDragRef.current.id, x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)) });
    } else if (pinDragRef.current) {
      const { x, y } = getLogical(e.clientX, e.clientY);
      setDragPinPos({ id: pinDragRef.current.id, x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)) });
    } else if (panRef.current) {
      setPan({ x: panRef.current.ox + (e.clientX - panRef.current.px), y: panRef.current.oy + (e.clientY - panRef.current.py) });
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as Element;
    const locEl  = target.closest('[data-loc-id]');

    if (stampDragRef.current) {
      const { id, startPX, startPY } = stampDragRef.current;
      const dragged = Math.abs(e.clientX - startPX) > DRAG_THRESHOLD || Math.abs(e.clientY - startPY) > DRAG_THRESHOLD;
      if (dragged && dragStampPos) {
        onUpdateStamp(id, { x: dragStampPos.x, y: dragStampPos.y });
        // Keep showing at final position until React Query propagates the optimistic update
        setPendingStampPos({ id, x: dragStampPos.x, y: dragStampPos.y });
      } else {
        setSelectedStampId(prev => prev === id ? null : id);
      }
      stampDragRef.current = null;
      setDragStampPos(null);
      return;
    }

    if (pinDragRef.current) {
      const { id, startPX, startPY } = pinDragRef.current;
      const dragged = Math.abs(e.clientX - startPX) > DRAG_THRESHOLD || Math.abs(e.clientY - startPY) > DRAG_THRESHOLD;
      if (dragged && dragPinPos) {
        onUpdate(id, { x: dragPinPos.x, y: dragPinPos.y });
        // Keep showing at final position until React Query propagates the optimistic update
        setPendingPinPos({ id, x: dragPinPos.x, y: dragPinPos.y });
      } else if (mode === 'place') {
        // Второй щелчок двойного попадает уже в новый пин: карточку, которая только что открылась, он не закрывает.
        const justOpened = openedNewRef.current.id === id && justOpenedNew();
        setSelectedId(prev => prev === id && !justOpened ? null : id);
        if (justOpened) setNewPlaceId(id); // щелчок забрал курсор из названия
        setSelectedConnId(null);
      }
      pinDragRef.current = null;
      setDragPinPos(null);
      return;
    }

    if (mode === 'connect' && locEl) {
      pickForConnection(locEl.getAttribute('data-loc-id')!);
      return;
    }

    if (panRef.current) {
      const dx = Math.abs(e.clientX - panRef.current.px);
      const dy = Math.abs(e.clientY - panRef.current.py);
      if (!readOnly && dx <= DRAG_THRESHOLD && dy <= DRAG_THRESHOLD) {
        const id = panRef.current.connId;
        if (id && mode !== 'stamp') {
          setSelectedConnId(prev => prev === id ? null : id);
          setSelectedId(null);
        } else if (mode === 'stamp') {
          const { x, y } = getLogical(e.clientX, e.clientY);
          if (!panRef.current.closing && x >= 0 && x <= 1 && y >= 0 && y <= 1) {
            onCreateStamp(x, y);
          }
        } else if (mode === 'connect') {
          setConnectFrom(null);
        } else if (mode === 'place') {
          const { x, y } = getLogical(e.clientX, e.clientY);
          if (x >= 0 && x <= 1 && y >= 0 && y <= 1) {
            if (pendingPlaceId) {
              onUpdate(pendingPlaceId, { x, y });
              setPendingPlaceId(null);
            } else if (!panRef.current.closing) {
              createPlace(x, y);
            }
          }
        }
      }
      panRef.current = null;
    }
  };

  const onPointerCancel = () => {
    stampDragRef.current = null;
    setDragStampPos(null);
    pinDragRef.current = null;
    setDragPinPos(null);
    panRef.current = null;
  };

  // ── Derived ──────────────────────────────────────────────────────────────
  const activeTemplate = getMapTemplate(template);
  const isLightMap = activeTemplate === 'paper' && !bgUrl;
  const mapped   = locations.filter(l => l.x != null && l.y != null);
  const unmapped = locations.filter(l => l.x == null || l.y == null);
  const selected = selectedId ? locations.find(l => l.id === selectedId) ?? null : null;

  // Подпись дороги легла бы на название места. У автора не прячем: он решил бы, что название потерялось.
  // Читателю прячем, только пока подписи на экране постоянного размера:
  // тогда приближение разводит их, а на крупной карте расстояние между ними уже не меняется.
  const roadLabelHidden = (label: string, x: number, y: number) => {
    const size = labelSize(scale);
    return readOnly && size > LABEL_PX && mapped.some(l => {
      const pinSize = l.size ?? 1;
      const nameSize = labelSize(scale * pinSize);
      return labelsCollide(
        { text: label, x, y, size },
        { text: pinLabel(l.name), x: l.x! * CW, y: l.y! * CH + (17 + nameSize) * pinSize, size: nameSize * pinSize },
      );
    });
  };

  // Popup position (desktop). Снизу карточку ограничивает .map-card-slot: её высота зависит от описания.
  const containerW = containerRef.current?.clientWidth ?? 800;
  const containerH = containerRef.current?.clientHeight ?? 600;
  const popupLeft = selected?.x != null
    ? Math.min(Math.max(selected.x * CW * scale + pan.x + 20, 8), containerW - 258)
    : 0;
  const popupTop = selected?.y != null
    ? Math.max(selected.y * CH * scale + pan.y - 60, 8)
    : 0;

  // Stamp popup position
  const selectedStamp = selectedStampId ? stamps.find(s => s.id === selectedStampId) ?? null : null;
  const stampPopupLeft = selectedStamp?.x != null
    ? Math.min(Math.max(selectedStamp.x * CW * scale + pan.x + 20, 8), containerW - 260)
    : 0;
  const stampPopupTop = selectedStamp?.y != null
    ? Math.max(Math.min(selectedStamp.y * CH * scale + pan.y - 80, containerH - 280), 8)
    : 0;

  // Hint text
  const touch = isMobile || isTouch;
  const zoomHint = touch ? 'щипком — масштаб' : 'колесо мыши — масштаб';
  const hintText = readOnly
    ? `Перетащите карту · ${zoomHint} · нажмите на место для описания`
    : mode === 'stamp'
    ? 'Нажмите на карту, чтобы поставить штамп · тяните штамп для перемещения'
    : mode === 'connect'
    ? connectFrom
      ? `«${locations.find(l => l.id === connectFrom)?.name ?? '…'}» → нажмите на вторую локацию · ${touch ? 'отмена — нажмите на пустое место' : 'Esc — отмена'}`
      : 'Режим «Связь» — нажмите на первую локацию'
    : mode === 'pan'
    ? `Перетащите карту · ${zoomHint}`
    : pendingPlaceId
    ? `Нажмите на карту, чтобы разместить «${locations.find(l => l.id === pendingPlaceId)?.name ?? '…'}»${touch ? '' : ' · Esc — отмена'}`
    : 'Нажмите на карту, чтобы добавить локацию';

  // ── Render ───────────────────────────────────────────────────────────────
  return (
    <div style={{ display: 'flex', flex: 1, minHeight: 0, overflow: 'hidden', position: 'relative' }}>
      {/* ── Canvas ── */}
      <div
        ref={containerRef}
        className="map-canvas"
        // touchAction: иначе через несколько пикселей браузер забирает жест себе (pointercancel),
        // и на телефоне карта и метки не двигаются за пальцем.
        style={{ flex: 1, overflow: 'hidden', position: 'relative', touchAction: 'none', cursor: mode === 'connect' ? 'crosshair' : mode === 'stamp' ? 'cell' : pendingPlaceId ? 'cell' : 'default' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        tabIndex={-1}
      >
        <svg
          ref={canvasRef}
          style={{ position: 'absolute', left: pan.x, top: pan.y, width: CW * scale, height: CH * scale, userSelect: 'none' }}
          viewBox={`0 0 ${CW} ${CH}`}
        >
          {/* Background */}
          {bgUrl
            ? <image href={bgUrl} x={0} y={0} width={CW} height={CH} preserveAspectRatio="xMidYMid slice" opacity={0.85} />
            : <TemplateBg id={activeTemplate} />
          }

          {/* Stamps — below connections and pins */}
          <MapStampsLayer
            stamps={stamps}
            selectedId={selectedStampId}
            dragPos={dragStampPos}
            pendingPos={pendingStampPos}
            sizeOverride={previewStampSize}
          />

          {/* Connection lines — render before pins */}
          {connections.map(conn => {
            const from = locations.find(l => l.id === conn.from_id);
            const to   = locations.find(l => l.id === conn.to_id);
            if (!from || !to || from.x == null || from.y == null || to.x == null || to.y == null) return null;
            const x1 = from.x * CW, y1 = from.y * CH;
            const x2 = to.x   * CW, y2 = to.y   * CH;
            const cs = CONNECTION_STYLES[conn.style];
            const isSel = selectedConnId === conn.id;
            const geo = connectionGeometry(conn, x1, y1, x2, y2);
            const pathD = geo.d;
            const labelY = geo.midY - labelSize(scale) * 0.66;
            return (
              <g key={conn.id} data-conn-id={conn.id} style={{ cursor: readOnly ? 'default' : 'pointer' }}>
                <path d={pathD} fill="none"
                  stroke={isSel ? 'var(--accent)' : cs.stroke}
                  strokeWidth={cs.width + (isSel ? 1 : 0)}
                  strokeDasharray={cs.dash || undefined}
                  opacity={isSel ? 1 : 0.65}
                />
                {/* Wide transparent hitbox */}
                <path d={pathD} fill="none"
                  stroke="transparent" strokeWidth={16} pointerEvents="stroke"
                />
                {/* Подпись дороги: раньше была только в PNG-экспорте (B-27). */}
                {conn.label && scale >= ROAD_LABEL_MIN_SCALE && !roadLabelHidden(conn.label, geo.midX, labelY) && (
                  <text
                    x={geo.midX} y={labelY}
                    textAnchor="middle" fontSize={labelSize(scale)} fontStyle="italic"
                    fill={isLightMap ? '#3a2810' : '#e4dac8'}
                    stroke={isLightMap ? 'rgba(232, 220, 198, 0.9)' : 'rgba(34, 27, 21, 0.85)'}
                    strokeWidth={labelSize(scale) * 0.3} strokeLinejoin="round" paintOrder="stroke"
                    fontFamily="var(--font-ui)" pointerEvents="none" style={{ userSelect: 'none' }}
                  >
                    {conn.label}
                  </text>
                )}
              </g>
            );
          })}

          {/* Pins: сначала все названия, поверх них все точки — иначе название соседа перехватывает нажатие по точке. */}
          {(['name', 'pin'] as const).map(layer => mapped.map(loc => {
            const isSelected  = selectedId === loc.id;
            const isConnFrom  = connectFrom === loc.id;
            const isDragging  = dragPinPos?.id === loc.id;
            const isPending   = !isDragging && pendingPinPos?.id === loc.id;
            const lx = (isDragging ? dragPinPos!.x : isPending ? pendingPinPos!.x : loc.x!) * CW;
            const ly = (isDragging ? dragPinPos!.y : isPending ? pendingPinPos!.y : loc.y!) * CH;

            const effectivePinSize = isSelected ? editPinSize : (loc.size ?? 1);
            const active = isSelected || isConnFrom;
            const pinFill = active
              ? 'var(--accent)'
              : isLightMap ? 'rgba(232, 220, 198, 0.94)' : 'rgba(34, 27, 21, 0.9)';
            const pinStroke = active
              ? 'var(--accent)'
              : isLightMap ? '#8a7060' : 'rgba(224, 213, 192, 0.42)';
            const glyphFill = active
              ? '#ffffff'
              : isLightMap ? '#4a3420' : '#efe5d4';
            const labelFill = active
              ? (isLightMap ? '#2c1e0c' : '#fff8ee')
              : (isLightMap ? '#3a2810' : '#e4dac8');
            const labelHalo = isLightMap
              ? 'rgba(247, 242, 232, 0.88)'
              : 'rgba(20, 15, 11, 0.85)';
            return (
              <g key={`${layer}-${loc.id}`} data-loc-id={loc.id} transform={`translate(${lx},${ly}) scale(${effectivePinSize})`} style={{ cursor: 'pointer' }}>
                {loc.name.length > PIN_LABEL_MAX && <title>{loc.name}</title>}
                {layer === 'pin' ? <>
                  {active && <circle r={24} fill="var(--accent)" opacity={0.14} />}
                  <circle
                    r={16}
                    fill={pinFill}
                    stroke={pinStroke}
                    strokeWidth={2}
                  />
                  <text textAnchor="middle" dominantBaseline="central" fontSize={13} fill={glyphFill} style={{ userSelect: 'none' }}>
                    {TYPE_GLYPHS[loc.type]}
                  </text>
                </> : <>
                  {/* Область касания 44 px вокруг точки и названия: сама точка на телефоне бывает меньше 10 px. */}
                  {readOnly && isMobile && (
                    <circle r={22 / (scale * effectivePinSize)} cy={8 / (scale * effectivePinSize)} fill="transparent" />
                  )}
                  <text
                    y={17 + labelSize(scale * effectivePinSize)}
                    textAnchor="middle"
                    fontSize={labelSize(scale * effectivePinSize)}
                    fontWeight={500}
                    fill={labelFill}
                    stroke={labelHalo}
                    strokeWidth={labelSize(scale * effectivePinSize) * 0.3}
                    strokeLinejoin="round"
                    paintOrder="stroke"
                    fontFamily="var(--font-ui)"
                    style={{ userSelect: 'none' }}
                  >
                    {pinLabel(loc.name)}
                  </text>
                </>}
              </g>
            );
          }))}
        </svg>

        {children}

        {/* ── Desktop popup (read-only) ── */}
        {readOnly && !isMobile && selected && selected.x != null && (
          <div className="map-card-slot" style={{ left: popupLeft }}>
            <div style={{ flex: `0 1 ${popupTop - 8}px` }} />
            <div
              role="dialog"
              aria-label={`Локация: ${selected.name}`}
              className="map-card"
              style={{
                width: 248, background: 'var(--surface)', border: '1px solid var(--border)',
                borderRadius: 10, padding: '12px 14px',
                boxShadow: '0 6px 28px oklch(0 0 0 / 0.45)',
              }}
              onPointerDown={e => e.stopPropagation()}
              onKeyDown={e => { if (e.key === 'Escape') { focusListItem(selected.id); setSelectedId(null); } }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 8 }}>
                <span style={{ font: '400 10px var(--font-mono)', color: 'var(--ink-3)', background: 'var(--surface-2)', border: '1px solid var(--border-soft)', borderRadius: 4, padding: '2px 7px' }}>
                  {TYPE_GLYPHS[selected.type]} {TYPE_LABELS[selected.type]}
                </span>
                <button type="button" onClick={() => { focusListItem(selected.id); setSelectedId(null); }} aria-label="Закрыть" title="Закрыть" className="icon-close-btn map-card__close">×</button>
              </div>
              <div style={{ font: '500 15px var(--font-serif)', color: 'var(--ink)', marginBottom: selected.description ? 6 : 0 }}>
                {selected.name}
              </div>
              {selected.description && (
                <p style={{ margin: 0, font: '400 12.5px/1.55 var(--font-serif)', color: 'var(--ink-2)' }}>
                  {selected.description}
                </p>
              )}
            </div>
          </div>
        )}

        {/* ── Desktop popup ── */}
        {!readOnly && !isMobile && selected && selected.x != null && mode === 'place' && (
          <div className="map-card-slot" style={{ left: popupLeft }} {...ignoreDoubleTap}>
            <div style={{ flex: `0 1 ${popupTop - 8}px` }} />
            <div
              className="map-card"
              style={{
                width: 240, background: 'var(--surface)', border: '1px solid var(--border)',
                borderRadius: 10, padding: '12px 14px',
                boxShadow: '0 6px 28px oklch(0 0 0 / 0.45)',
              }}
              onPointerDown={e => e.stopPropagation()}
              onKeyDown={e => { if (e.key === 'Escape') focusListItem(selected.id); }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 10 }}>
                <span style={{ font: '400 10px var(--font-mono)', color: 'var(--ink-3)', background: 'var(--surface-2)', border: '1px solid var(--border-soft)', borderRadius: 4, padding: '2px 7px' }}>
                  {TYPE_GLYPHS[editType]} {TYPE_LABELS[editType]}
                </span>
                <button onClick={() => { focusListItem(selected.id); setSelectedId(null); }} aria-label="Закрыть" title="Закрыть" className="icon-close-btn map-card__close">×</button>
              </div>
              <input
                ref={nameInputRef}
                value={editName}
                onChange={e => {
                  const nextName = e.target.value.trim() || 'Без названия';
                  setEditName(e.target.value);
                  onPatchLocal?.(selected.id, { name: nextName });
                  scheduleUpdate(selected.id, { name: nextName });
                }}
                aria-label="Название локации"
                className="inline-field"
                style={{ width: '100%', height: 34, padding: '0 9px', borderRadius: 6, background: 'var(--surface-2)', color: 'var(--ink)', font: '500 14px var(--font-serif)', marginBottom: 7 }}
              />
              <select
                value={editType}
                onChange={e => { const t = e.target.value as LocationType; setEditType(t); onUpdate(selected.id, { type: t }); }}
                aria-label="Тип локации"
                className="map-popup-select"
                style={{ marginBottom: 7 }}
              >
                {(['city','village','forest','sea','castle','other'] as const).map(t => (
                  <option key={t} value={t}>{TYPE_GLYPHS[t]} {TYPE_LABELS[t]}</option>
                ))}
              </select>
              <div style={{ marginBottom: 7 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', font: '400 10px var(--font-mono)', color: 'var(--ink-4)', marginBottom: 3, textTransform: 'uppercase', letterSpacing: '0.12em' }}>
                  <span>Размер</span><span>{editPinSize.toFixed(1)}×</span>
                </div>
                <input
                  type="range"
                  min={0.5} max={2.5} step={0.1}
                  value={editPinSize}
                  onChange={e => changePinSize(selected.id, e.target.valueAsNumber)}
                  aria-label={`Размер пина: ${editPinSize.toFixed(1)}×`}
                  style={{ width: '100%' }}
                />
              </div>
              <input
                value={editRole}
                onChange={e => { setEditRole(e.target.value); scheduleUpdate(selected.id, { role: e.target.value }); }}
                placeholder="Роль в сюжете…"
                aria-label="Роль локации в сюжете"
                className="inline-field inline-field--line"
                style={{ width: '100%', background: 'transparent', color: 'var(--ink-3)', font: '400 11px var(--font-mono)', marginBottom: 9, letterSpacing: '0.02em' }}
              />
              <textarea
                value={editDesc}
                onChange={e => {
                  setEditDesc(e.target.value);
                  scheduleUpdate(selected.id, { description: e.target.value }, { description: editDesc });
                  autoResize(e.target);
                }}
                ref={el => { if (el) autoResize(el); }}
                placeholder="Описание локации…"
                aria-label="Описание локации"
                className="inline-field"
                style={{ width: '100%', background: 'var(--surface-2)', borderRadius: 6, color: 'var(--ink-3)', padding: '6px 8px', font: '400 11px/1.55 var(--font-serif)', resize: 'none', minHeight: 32, overflowY: 'hidden', marginBottom: 10, scrollbarWidth: 'thin', scrollbarColor: 'var(--border) transparent' }}
              />
              {renderLinks?.(selected.id)}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid var(--border-soft)', paddingTop: 8 }}>
                <button type="button" className="map-popup-btn" onClick={() => takeOffMap(selected.id)}>
                  Снять с карты
                </button>
                <button
                  type="button"
                  className="map-popup-btn map-popup-btn--danger"
                  // Карточку не закрываем: Map ещё спросит, и после «Отмены» автор вернётся к ней. Удалённое место уберёт её само.
                  onClick={() => {
                    // Порядок списка справа: сначала места на карте, потом неразмещённые.
                    const placed = (l: Location) => l.x != null && l.y != null;
                    focusAfterDelete(selected.id, [...locations.filter(placed), ...locations.filter(l => !placed(l))]);
                    onDelete(selected.id);
                  }}
                >
                  Удалить
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ── Stamp popup (desktop floating / mobile bottom sheet) ── */}
        {selectedStamp && (
          <StampPopup
            stamp={selectedStamp}
            position={{ left: stampPopupLeft, top: stampPopupTop }}
            isMobile={isMobile}
            onUpdate={patch => onUpdateStamp(selectedStamp.id, patch)}
            onSizeChange={size => changeStampSize(selectedStamp.id, size)}
            onDelete={() => {
              cancelStampUpdate(selectedStamp.id);
              onDeleteStamp(selectedStamp.id);
              setSelectedStampId(null);
            }}
            onClose={() => setSelectedStampId(null)}
          />
        )}

        {/* ── Connection mini-popup ── */}
        {selectedConn && (() => {
          const conn = selectedConn;
          const from = locations.find(l => l.id === conn.from_id);
          const to   = locations.find(l => l.id === conn.to_id);
          if (!from || !to || from.x == null || from.y == null || to.x == null || to.y == null) return null;
          const midX = ((from.x + to.x) / 2) * CW * scale + pan.x;
          const midY = ((from.y + to.y) / 2) * CH * scale + pan.y;
          const clampedLeft = Math.min(Math.max(midX - CONN_CARD_W / 2, 8), containerW - CONN_CARD_W - 8);
          const clampedTop  = Math.max(midY - 20, 8);
          return (
            <div
              className="map-conn"
              style={{ position: 'absolute', left: clampedLeft, top: clampedTop, width: CONN_CARD_W, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, padding: '8px 10px', boxShadow: '0 4px 16px oklch(0 0 0 / 0.4)', zIndex: 15, display: 'flex', gap: 8, alignItems: 'center' }}
              onPointerDown={e => e.stopPropagation()}
            >
              <input
                value={editConnLabel}
                onChange={e => {
                  setEditConnLabel(e.target.value);
                  scheduleConnUpdate(conn.id, { label: e.target.value });
                }}
                placeholder="Название связи…"
                aria-label="Название связи"
                className="inline-field"
                style={{ background: 'var(--surface-2)', borderRadius: 'var(--r-6)', color: 'var(--ink-2)', padding: '0 9px', font: '400 var(--fs-sm) var(--font-ui)' }}
              />
              <select
                value={editConnStyle}
                onChange={e => {
                  const s = e.target.value as LocationConnection['style'];
                  setEditConnStyle(s);
                  scheduleConnUpdate(conn.id, { style: s });
                }}
                aria-label="Стиль связи"
                className="map-popup-select"
              >
                {(Object.entries(CONNECTION_STYLES) as [LocationConnection['style'], typeof CONNECTION_STYLES[keyof typeof CONNECTION_STYLES]][]).map(([k, v]) => (
                  <option key={k} value={k}>{v.label}</option>
                ))}
              </select>
              <button
                className="map-popup-del map-popup-del--icon"
                aria-label="Удалить связь"
                title="Удалить связь"
                onClick={() => onDeleteConnection(conn.id)}
              ><Icon name="trash" size={14} /></button>
            </div>
          );
        })()}

        {/* ── Hint bar ── */}
        {/* max-content: иначе ширина считается от left: 50% и текст жмётся в половину холста. */}
        <div style={{ position: 'absolute', bottom: HINT_BOTTOM, left: '50%', transform: 'translateX(-50%)', width: 'max-content', maxWidth: 'calc(100% - 24px)', background: 'var(--surface)', border: '1px solid var(--border-soft)', borderRadius: 8, padding: '6px 14px', font: '400 11px var(--font-ui)', color: 'var(--ink-3)', boxShadow: '0 2px 10px oklch(0 0 0 / 0.1)', pointerEvents: 'none', zIndex: 10, whiteSpace: 'normal', textAlign: 'center' }}>
          {hintText}
          {/* На телефоне нет ни Esc, ни списка мест, где размещение отменяют повторным нажатием «+». */}
          {touch && mode === 'place' && pendingPlaceId && (
            <button
              type="button"
              className="btn"
              onPointerDown={e => e.stopPropagation()}
              onClick={() => setPendingPlaceId(null)}
              style={{ display: 'flex', margin: '6px auto 2px', minHeight: 44, pointerEvents: 'auto' }}
            >
              Отмена
            </button>
          )}
        </div>

        {/* ── Mobile: unmapped badge ── */}
        {isMobile && unmapped.length > 0 && (
          <button
            type="button"
            className="tap-area"
            onPointerDown={e => e.stopPropagation()} // иначе холст под плашкой создаст новую локацию
            onClick={() => setUnmappedSheetOpen(true)}
            style={{ position: 'absolute', top: 10, right: 10, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 20, padding: '5px 10px 5px 8px', display: 'flex', alignItems: 'center', gap: 5, font: '400 11px var(--font-ui)', color: 'var(--ink-3)', boxShadow: '0 2px 12px oklch(0 0 0 / 0.3)', cursor: 'pointer', zIndex: 10 }}
          >
            <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--accent-2)', flexShrink: 0, display: 'inline-block' }} />
            {unmapped.length} {plural(unmapped.length, 'не размещена', 'не размещены', 'не размещено')}
          </button>
        )}
      </div>

      {/* ── Desktop: список локаций (клавиатурный доступ) ── */}
      {!isMobile && (
        <MapLocationList
          locations={locations}
          mode={mode}
          selectedId={selectedId}
          connectFrom={connectFrom}
          pendingPlaceId={pendingPlaceId}
          onActivate={handleListActivate}
          onTogglePlace={(id) => { if (pendingPlaceId === id) setPendingPlaceId(null); else startPlacing(id); }}
          onPlaceCenter={handleListPlaceCenter}
          onAdd={handleListAdd}
          addRef={addRef}
          onMove={handleListMove}
          chaptersByLocation={chaptersByLocation}
          onOpenChapter={onOpenChapter}
          readOnly={readOnly}
        />
      )}

      {/* ── Mobile: bottom sheet (read-only) ── */}
      {readOnly && isMobile && selected && (
        <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, background: 'var(--surface)', borderTop: '1px solid var(--border)', borderRadius: '16px 16px 0 0', padding: '0 16px 24px', boxShadow: '0 -4px 32px oklch(0 0 0 / 0.5)', zIndex: 30 }}>
          <div style={{ width: 36, height: 4, borderRadius: 2, background: 'var(--surface-3)', margin: '10px auto 12px' }} onPointerDown={() => setSelectedId(null)} />
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <span style={{ font: '400 10px var(--font-mono)', color: 'var(--ink-3)', background: 'var(--surface-2)', border: '1px solid var(--border-soft)', borderRadius: 4, padding: '2px 7px' }}>
              {TYPE_GLYPHS[selected.type]} {TYPE_LABELS[selected.type]}
            </span>
            <button type="button" onClick={() => setSelectedId(null)} aria-label="Закрыть" title="Закрыть" className="icon-close-btn" style={{ marginLeft: 'auto', fontSize: 20 }}>×</button>
          </div>
          <div style={{ font: '500 16px var(--font-serif)', color: 'var(--ink)', marginBottom: selected.description ? 6 : 0 }}>
            {selected.name}
          </div>
          {selected.description && (
            <p style={{ margin: 0, font: '400 13px/1.55 var(--font-serif)', color: 'var(--ink-2)' }}>
              {selected.description}
            </p>
          )}
        </div>
      )}

      {/* ── Mobile: bottom sheet (edit location) ── */}
      {!readOnly && isMobile && selected && mode === 'place' && (
        <div className="map-sheet" {...ignoreDoubleTap} style={{ position: 'absolute', bottom: 0, left: 0, right: 0, background: 'var(--surface)', borderTop: '1px solid var(--border)', borderRadius: '16px 16px 0 0', padding: '0 16px 24px', boxShadow: '0 -4px 32px oklch(0 0 0 / 0.5)', zIndex: 30 }}>
          <div style={{ width: 36, height: 4, borderRadius: 2, background: 'var(--surface-3)', margin: '8px auto 2px' }} onPointerDown={() => setSelectedId(null)} />
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
            <span style={{ font: '400 10px var(--font-mono)', color: 'var(--ink-3)', background: 'var(--surface-2)', border: '1px solid var(--border-soft)', borderRadius: 4, padding: '2px 7px' }}>
              {TYPE_GLYPHS[editType]} {TYPE_LABELS[editType]}
            </span>
            <button onClick={() => setSelectedId(null)} aria-label="Закрыть" title="Закрыть" className="icon-close-btn" style={{ marginLeft: 'auto', fontSize: 20 }}>×</button>
          </div>
          <input
            ref={nameInputRef}
            value={editName}
            onChange={e => {
              const nextName = e.target.value.trim() || 'Без названия';
              setEditName(e.target.value);
              onPatchLocal?.(selected.id, { name: nextName });
              scheduleUpdate(selected.id, { name: nextName });
            }}
            aria-label="Название локации"
            className="inline-field"
            style={{ width: '100%', padding: '0 10px', borderRadius: 6, background: 'var(--surface-2)', color: 'var(--ink)', font: '500 14px var(--font-serif)', marginBottom: 8 }}
          />
          <select
            value={editType}
            onChange={e => { const t = e.target.value as LocationType; setEditType(t); onUpdate(selected.id, { type: t }); }}
            aria-label="Тип локации"
            className="map-popup-select"
            style={{ marginBottom: 8 }}
          >
            {(['city','village','forest','sea','castle','other'] as const).map(t => (
              <option key={t} value={t}>{TYPE_GLYPHS[t]} {TYPE_LABELS[t]}</option>
            ))}
          </select>
          <div style={{ marginBottom: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', font: '400 10px var(--font-mono)', color: 'var(--ink-4)', marginBottom: 3, textTransform: 'uppercase', letterSpacing: '0.12em' }}>
              <span>Размер</span><span>{editPinSize.toFixed(1)}×</span>
            </div>
            <input
              type="range"
              min={0.5} max={2.5} step={0.1}
              value={editPinSize}
              onChange={e => changePinSize(selected.id, e.target.valueAsNumber)}
              aria-label={`Размер пина: ${editPinSize.toFixed(1)}×`}
              style={{ width: '100%' }}
            />
          </div>
          <input
            value={editRole}
            onChange={e => { setEditRole(e.target.value); scheduleUpdate(selected.id, { role: e.target.value }); }}
            placeholder="Роль в сюжете…"
            aria-label="Роль локации в сюжете"
            className="inline-field inline-field--line"
            style={{ width: '100%', background: 'transparent', color: 'var(--ink-3)', font: '400 11px var(--font-mono)', marginBottom: 9 }}
          />
          <textarea
            value={editDesc}
            onChange={e => {
              setEditDesc(e.target.value);
              scheduleUpdate(selected.id, { description: e.target.value }, { description: editDesc });
              autoResize(e.target);
            }}
            ref={el => { if (el) autoResize(el); }}
            placeholder="Описание локации…"
            aria-label="Описание локации"
            className="inline-field"
            style={{ width: '100%', background: 'var(--surface-2)', borderRadius: 6, color: 'var(--ink-3)', padding: '7px 9px', font: '400 12px/1.55 var(--font-serif)', resize: 'none', minHeight: 36, overflowY: 'hidden', marginBottom: 12 }}
          />
          {renderLinks?.(selected.id)}
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="map-loc-btn" onClick={() => takeOffMap(selected.id)}>
              Снять с карты
            </button>
            <button type="button" className="map-loc-btn map-loc-btn--danger" onClick={() => onDelete(selected.id)}>
              Удалить
            </button>
          </div>
        </div>
      )}

      {/* ── Mobile: unmapped bottom sheet ── */}
      {isMobile && unmappedSheetOpen && (
        <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, background: 'var(--surface)', borderTop: '1px solid var(--border)', borderRadius: '16px 16px 0 0', boxShadow: '0 -4px 32px oklch(0 0 0 / 0.5)', zIndex: 30 }}>
          <div style={{ padding: '14px 16px 8px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ font: '500 12px var(--font-ui)', color: 'var(--ink-2)' }}>Не размещены на карте</span>
            <button onClick={() => setUnmappedSheetOpen(false)} aria-label="Закрыть" title="Закрыть" className="icon-close-btn" style={{ fontSize: 20 }}>×</button>
          </div>
          {unmapped.map(loc => (
            <div key={loc.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 16px', borderTop: '1px solid var(--border-soft)', font: '400 13px var(--font-ui)', color: 'var(--ink-2)' }}>
              <span style={{ font: '13px var(--font-serif)', color: 'var(--ink-4)', width: 16, textAlign: 'center' }}>{TYPE_GLYPHS[loc.type]}</span>
              <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{loc.name}</span>
              <button
                onClick={() => { startPlacing(loc.id); setUnmappedSheetOpen(false); }}
                aria-label={`Разместить на карте: ${loc.name}`}
                style={{ background: 'var(--accent-soft)', border: '1px solid oklch(0.63 0.16 30 / 0.3)', borderRadius: 5, color: 'var(--accent)', font: '400 11px var(--font-ui)', padding: '3px 10px', cursor: 'pointer' }}
              >
                Разместить
              </button>
            </div>
          ))}
          <div style={{ height: 16 }} />
        </div>
      )}
    </div>
  );
}
