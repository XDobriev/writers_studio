import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type FocusEvent } from 'react';
import { getRelationshipGraph, getRelationshipEdge, getRelationshipLayout, getRelationshipBox, getEdgeLabelWidth, fitEdgeLabel, MAX_LABEL_BOOST } from '../lib/relationshipGraph';
import { initialsFromName, ROLE_LABELS, type Character } from '../lib/characters';
import { characterLabel, namesakeMark } from '../lib/characterNames';
import { getCharacterColor } from '../lib/pov';
import type { CharacterRelationship } from '../lib/relationships';
import { plural } from '../lib/i18n';
import { Icon } from './Icon';

type Focus = { kind: 'character' | 'relationship'; id: string } | null;

export function CharacterRelationshipGraph({ activeId, characters, relationships, disabled = false, onSelectCharacter, onSelectRelationship }: {
  activeId: string; characters: Character[]; relationships: CharacterRelationship[];
  disabled?: boolean;
  onSelectCharacter: (id: string) => void; onSelectRelationship: (id: string) => void;
}) {
  const graph = getRelationshipGraph(activeId, characters, relationships);
  const [portrait, setPortrait] = useState(false);
  const { center, points, radiusX, radiusY } = getRelationshipLayout(graph.characters, portrait);
  const edges = graph.relationships.map((r) => {
    const central = r.char_a_id === activeId || r.char_b_id === activeId;
    const rawLabel = (central ? r.char_a_id === activeId ? r.label_a : r.label_b : r.label_a) || 'Без подписи';
    const label = fitEdgeLabel(rawLabel, r.is_secret);
    const { path, label: labelPoint } = getRelationshipEdge(points.get(r.char_a_id)!, points.get(r.char_b_id)!, central, center);
    return { r, central, label, width: getEdgeLabelWidth(label, r.is_secret), path, labelPoint };
  });
  // В большом окружении подписи скрыты до наведения, место под них не резервируется.
  const dense = graph.characters.length > 10;
  const { x: boxX, y: boxY, width: boxW, height: boxH } = getRelationshipBox([...points.values()], center,
    dense ? [] : edges.map((e) => ({ ...e.labelPoint, width: e.width })));
  const uid = useId().replace(/:/g, '');
  const viewport = useRef<HTMLDivElement>(null);
  const [focus, setFocus] = useState<Focus>(null);
  const [failedAvatars, setFailedAvatars] = useState<Set<string>>(() => new Set());
  const [fitScale, setFitScale] = useState(1);
  const [zoom, setZoom] = useState<number | null>(null);
  const scale = zoom ?? fitScale;
  // Граф сжимается под экран вместе с текстом: на планшете подписи были мельче 10 px (B-27).
  // Компенсируем сжатие, но не больше чем в MAX_LABEL_BOOST раз.
  const boost = Math.min(MAX_LABEL_BOOST, Math.max(1, 0.85 / scale));
  const names = new Map(characters.map((c) => [c.id, characterLabel(c, characters)]));
  const characterMap = new Map(characters.map((c) => [c.id, c]));
  const secretCount = graph.relationships.filter((r) => r.is_secret).length;
  const focusedRelationship = focus?.kind === 'relationship' ? graph.relationships.find((r) => r.id === focus.id) : undefined;
  const focusedCharacter = focus?.kind === 'character' ? characterMap.get(focus.id) : undefined;
  const tone = (id: string) => `color-mix(in oklch, ${getCharacterColor(characterMap.get(id)?.position ?? 0)} 58%, var(--atlas-ink))`;

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const frame = () => {
      if (!element.clientWidth || !element.clientHeight) return;
      // Вертикальная раскладка — только там, где CSS оставил под неё поля (телефон): на планшете она залезала под заголовок и кнопки.
      const phone = getComputedStyle(element).getPropertyValue('--atlas-portrait').trim() === '1';
      setPortrait(phone && element.clientWidth < 480);
      const topInset = parseFloat(getComputedStyle(element).getPropertyValue('--atlas-top-inset')) || 0;
      // На узком экране под графом оставлено место для кнопок масштаба.
      const bottomInset = parseFloat(getComputedStyle(element).getPropertyValue('--atlas-bottom-inset')) || 0;
      const availH = Math.max(240, element.clientHeight - topInset - bottomInset - 36);
      const nextFit = Math.min(1, element.clientWidth / boxW, availH / boxH);
      const nextScale = zoom ?? nextFit;
      setFitScale(nextFit);
      element.scrollLeft = Math.max(0, (center.x - boxX) * nextScale - element.clientWidth / 2);
      element.scrollTop = Math.max(0, topInset + (center.y - boxY) * nextScale - element.clientHeight / 2);
    };
    frame();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(frame);
    observer.observe(element);
    return () => observer.disconnect();
  }, [boxX, boxY, boxW, boxH, center.x, center.y, zoom]);

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const topInset = parseFloat(getComputedStyle(element).getPropertyValue('--atlas-top-inset')) || 0;
    element.scrollLeft = Math.max(0, (center.x - boxX) * scale - element.clientWidth / 2);
    element.scrollTop = Math.max(0, topInset + (center.y - boxY) * scale - element.clientHeight / 2);
  }, [activeId, boxX, boxY, center.x, center.y, scale]);

  // После касания фокус остаётся на связи: подсказка закрывала бы героя, а остальной граф оставался бы серым.
  const focusByKeyboard = (e: FocusEvent<SVGGElement>, target: Focus) => { if (e.currentTarget.matches(':focus-visible')) setFocus(target); };
  const activate = (action: () => void) => { if (!disabled) action(); };

  return <section className={`rel-atlas${focus ? ' rel-atlas--focused' : ''}${dense ? ' rel-atlas--dense' : ''}`} aria-label="Карта отношений">
    <div className="rel-atlas__heading">
      <div><span className="rel-atlas__eyebrow">Карта отношений</span><h4>{names.get(activeId) ?? 'Без имени'}</h4></div>
      <div className="rel-atlas__numbers"><span><strong>{String(graph.relationships.length).padStart(2, '0')}</strong> {plural(graph.relationships.length, 'связь', 'связи', 'связей')}</span>
        {secretCount > 0 && <span className="rel-atlas__secret-count" aria-label={`Секретных связей: ${secretCount}`}><Icon name="lock" size={13} /> {secretCount}</span>}
      </div>
    </div>
    <div className="rel-atlas__tools" role="group" aria-label="Масштаб графа">
      <button type="button" aria-label="Увеличить граф" title="Увеличить" onClick={() => setZoom(Math.min(2, scale * 1.25))}>+</button>
      <button type="button" aria-label="Уменьшить граф" title="Уменьшить" onClick={() => setZoom(scale * .8)}>−</button>
      <button type="button" aria-label="Уместить граф" title="Уместить граф" onClick={() => setZoom(fitScale)}><Icon name="focus" size={15} /></button>
      <span>{Math.round(scale * 100)}%</span>
    </div>
    <div ref={viewport} className="rel-graph-scroll" tabIndex={0} role="region" aria-label="Граф связей. Прокрутите для просмотра большого окружения.">
      <svg className="rel-graph" viewBox={`${boxX} ${boxY} ${boxW} ${boxH}`} style={{ width: boxW * scale, minWidth: boxW * scale, height: boxH * scale, '--rel-boost': boost } as CSSProperties} aria-label="Связи персонажа">
        <defs>
          <radialGradient id={`${uid}-halo`}><stop stopColor="var(--atlas-accent)" stopOpacity=".08" /><stop offset="1" stopColor="var(--atlas-accent)" stopOpacity="0" /></radialGradient>
          <radialGradient id={`${uid}-medallion`} cx=".3" cy=".2" r="1"><stop stopColor="var(--surface-2)" /><stop offset="1" stopColor="var(--surface)" /></radialGradient>
          <linearGradient id={`${uid}-shade`} x1="0" y1="0" x2="0" y2="1"><stop offset=".45" stopColor="var(--bg-void)" stopOpacity="0" /><stop offset="1" stopColor="var(--bg-void)" stopOpacity=".9" /></linearGradient>
          <filter id={`${uid}-glow`} x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="7" /></filter>
          {graph.characters.map((c) => {
            const p = points.get(c.id)!; const r = c.id === activeId ? 63 : 43;
            return <clipPath key={c.id} id={`${uid}-portrait-${c.id}`}><circle cx={p.x} cy={p.y} r={r} /></clipPath>;
          })}
          {graph.relationships.map((r) => {
            const a = points.get(r.char_a_id)!; const b = points.get(r.char_b_id)!;
            const partner = r.char_a_id === activeId ? r.char_b_id : r.char_a_id;
            return <linearGradient key={r.id} id={`${uid}-edge-${r.id}`} gradientUnits="userSpaceOnUse" x1={a.x} y1={a.y} x2={b.x} y2={b.y}>
              <stop stopColor={r.is_secret ? 'var(--accent-2)' : tone(partner)} stopOpacity=".85" /><stop offset=".5" stopColor={r.is_secret ? 'var(--accent-2)' : tone(partner)} /><stop offset="1" stopColor="var(--atlas-accent)" stopOpacity=".75" />
            </linearGradient>;
          })}
        </defs>
        <g aria-hidden="true" className="rel-atlas__construction">
          <circle cx={center.x} cy={center.y} r={225} fill={`url(#${uid}-halo)`} stroke="none" />
          <ellipse cx={center.x} cy={center.y} rx={radiusX} ry={radiusY} />
          <ellipse cx={center.x} cy={center.y} rx={radiusX - 80} ry={radiusY - 60} strokeDasharray="2 12" />
          <path d={`M ${center.x - 120} ${center.y} h 240 M ${center.x} ${center.y - 120} v 240`} strokeDasharray="2 8" />
        </g>
        {edges.map(({ r, central, label, width, path, labelPoint: { x, y } }, index) => {
          const partner = r.char_a_id === activeId ? r.char_b_id : r.char_a_id;
          const labelWidth = width * boost;
          const highlighted = focus?.kind === 'relationship' ? focus.id === r.id : focus?.kind === 'character' && (r.char_a_id === focus.id || r.char_b_id === focus.id);
          const accessible = `${names.get(r.char_a_id)} → ${names.get(r.char_b_id)}: ${r.label_a || 'Без подписи'}; ${names.get(r.char_b_id)} → ${names.get(r.char_a_id)}: ${r.label_b || 'Без подписи'}${r.is_secret ? '; Секретная связь' : ''}`;
          return <g key={r.id} role="button" tabIndex={disabled ? -1 : 0} aria-disabled={disabled} data-relationship-id={r.id}
            aria-label={`История: ${accessible}`} className={`rel-atlas__edge${central ? '' : ' rel-atlas__edge--neighbor'}${highlighted ? ' rel-atlas__edge--lit' : ''}${r.is_secret ? ' rel-atlas__edge--secret' : ''}`}
            style={{ '--rel-tone': r.is_secret ? 'var(--accent-2)' : tone(partner), '--reveal-delay': `${Math.min(index * 35, 280)}ms` } as CSSProperties}
            onPointerEnter={() => setFocus({ kind: 'relationship', id: r.id })} onPointerLeave={() => setFocus(null)} onFocus={(e) => focusByKeyboard(e, { kind: 'relationship', id: r.id })} onBlur={() => setFocus(null)}
            onClick={() => activate(() => onSelectRelationship(r.id))}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(() => onSelectRelationship(r.id)); } }}>
            <title>{accessible}</title>
            <path className="rel-atlas__edge-hit" d={path} />
            <path className="rel-atlas__edge-glow" d={path} stroke={`url(#${uid}-edge-${r.id})`} filter={`url(#${uid}-glow)`} />
            <path className="rel-atlas__edge-line" d={path} stroke={`url(#${uid}-edge-${r.id})`} strokeDasharray={r.is_secret ? '5 8' : undefined} />
            <rect className="rel-atlas__edge-caption" x={x - labelWidth / 2} y={y - 15 * boost} width={labelWidth} height={30 * boost} rx={15 * boost} />
            {r.is_secret && <g transform={`translate(${x - labelWidth / 2 + 12},${y - 6})`} className="rel-atlas__lock"><Icon name="lock" size={12} /></g>}
            <text className="rel-atlas__edge-label" x={x + (r.is_secret ? 7 : 0)} y={y + 4 * boost} textAnchor="middle">{label}</text>
          </g>;
        })}
        {graph.characters.map((c, index) => {
          const p = points.get(c.id)!; const isActive = c.id === activeId; const radius = isActive ? 63 : 43;
          const avatar = c.avatar_url && !failedAvatars.has(c.avatar_url) ? c.avatar_url : null;
          const [firstName, ...rest] = (c.name || 'Без имени').split(/\s+/);
          const lastName = namesakeMark(c, characters) || rest.join(' '); // у тёзок фамилия общая: место занимает отличие
          const highlighted = focus?.kind === 'character' ? focus.id === c.id || c.id === activeId : !!focusedRelationship && (focusedRelationship.char_a_id === c.id || focusedRelationship.char_b_id === c.id);
          return <g key={c.id} role="button" tabIndex={disabled ? -1 : 0} aria-disabled={disabled} data-character-id={c.id}
            className={`rel-atlas__node${isActive ? ' rel-atlas__node--hero' : ''}${highlighted ? ' rel-atlas__node--lit' : ''}`}
            aria-label={`Показать связи: ${names.get(c.id)}`} style={{ '--rel-tone': isActive ? 'var(--atlas-accent)' : tone(c.id), '--reveal-delay': `${Math.min(index * 65, 350)}ms` } as CSSProperties}
            onPointerEnter={() => setFocus({ kind: 'character', id: c.id })} onPointerLeave={() => setFocus(null)} onFocus={(e) => focusByKeyboard(e, { kind: 'character', id: c.id })} onBlur={() => setFocus(null)}
            onClick={() => activate(() => onSelectCharacter(c.id))}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(() => onSelectCharacter(c.id)); } }}>
            <title>{c.name || 'Без имени'} · {ROLE_LABELS[c.role] || 'Персонаж'}</title>
            <circle className="rel-atlas__node-aura" cx={p.x} cy={p.y} r={radius + 17} />
            <circle className="rel-atlas__node-orbit" cx={p.x} cy={p.y} r={radius + 11} strokeDasharray={isActive ? '1 10' : '1 7'} />
            <circle className="rel-atlas__node-rim" cx={p.x} cy={p.y} r={radius + 5} />
            <circle className="rel-atlas__portrait" cx={p.x} cy={p.y} r={radius} fill={`url(#${uid}-medallion)`} />
            {avatar ? <g clipPath={`url(#${uid}-portrait-${c.id})`}>
              <image href={avatar} x={p.x - radius} y={p.y - radius} width={radius * 2} height={radius * 2} preserveAspectRatio="xMidYMid slice"
                onError={() => setFailedAvatars((prev) => new Set(prev).add(avatar))} />
              {isActive && <circle cx={p.x} cy={p.y} r={radius} fill={`url(#${uid}-shade)`} />}
            </g> : <g aria-hidden="true">
              <path className="rel-atlas__monogram-lines" d={`M ${p.x - radius + 9} ${p.y + 18} l ${radius * 1.1} ${-radius * 1.1} M ${p.x - radius + 13} ${p.y + 30} l ${radius * 1.35} ${-radius * 1.35}`} clipPath={`url(#${uid}-portrait-${c.id})`} />
              <text className="rel-atlas__monogram" x={p.x} y={p.y + (isActive ? 12 : 10)} textAnchor="middle">{initialsFromName(c.name || '')}</text>
            </g>}
            {isActive ? <text className="rel-atlas__hero-name" x={p.x} y={p.y + 43} textAnchor="middle" style={avatar ? { fill: 'var(--on-accent)' } : undefined}>{firstName.slice(0, 16)}</text> : <>
              <text className="rel-atlas__name" x={p.x} y={p.y + 74} textAnchor="middle">{firstName.length > 18 ? `${firstName.slice(0, 17)}…` : firstName}</text>
              <text className="rel-atlas__surname" x={p.x} y={p.y + 94} textAnchor="middle">{lastName.length > 23 ? `${lastName.slice(0, 22)}…` : lastName}</text>
            </>}
            <circle className="rel-atlas__node-pin" cx={p.x + radius * .76} cy={p.y + radius * .65} r={isActive ? 5 : 3.5} />
          </g>;
        })}
      </svg>
    </div>
    <div className="rel-atlas__footer">
      <div className="rel-atlas__legend"><span><i /> Связь</span><span><i className="rel-atlas__legend-secret" /><Icon name="lock" size={11} /> Секретная</span></div>
      <span className="rel-atlas__instruction">{graph.characters.length > 10 ? 'Наведите на связь, чтобы увидеть отношение' : 'Персонаж → окружение · связь → история'}</span>
    </div>
    {(focusedRelationship || focusedCharacter) && <div className="rel-atlas__inspector" aria-hidden="true">
      {focusedRelationship ? <><span className="rel-atlas__eyebrow">{focusedRelationship.is_secret ? 'Секретная связь' : 'Отношения'}</span>
        <strong>{names.get(focusedRelationship.char_a_id)} <span>↔</span> {names.get(focusedRelationship.char_b_id)}</strong>
        <p>{focusedRelationship.label_a || 'Без подписи'} <span>/</span> {focusedRelationship.label_b || 'Без подписи'}</p></>
        : <><span className="rel-atlas__eyebrow">{ROLE_LABELS[focusedCharacter!.role] || 'Персонаж'}</span><strong>{names.get(focusedCharacter!.id)}</strong><p>Нажмите, чтобы исследовать окружение</p></>}
    </div>}
  </section>;
}
