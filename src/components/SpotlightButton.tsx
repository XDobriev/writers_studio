import { useRef } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';

const MotionLink = motion.create(Link);

// Ссылка, а не кнопка с переходом из скрипта: в пререндере лендинга она работает ещё до React.
interface SpotlightButtonProps {
  to: string;
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
  onClick?: () => void;
}

export function SpotlightButton({ to, children, className = '', style, onClick }: SpotlightButtonProps) {
  const btnRef = useRef<HTMLAnchorElement>(null);

  const handleMouseMove = (e: React.MouseEvent<HTMLAnchorElement>) => {
    const btn = btnRef.current;
    if (!btn) return;
    const r = btn.getBoundingClientRect();
    btn.style.setProperty('--spot-x', `${e.clientX - r.left}px`);
    btn.style.setProperty('--spot-y', `${e.clientY - r.top}px`);
  };

  return (
    <MotionLink
      to={to}
      ref={btnRef}
      className={`spotlight-btn ${className}`}
      style={style}
      onMouseMove={handleMouseMove}
      whileHover={{ scale: 1.02 }}
      whileTap={{ scale: 0.98 }}
      transition={{ type: 'spring', stiffness: 400, damping: 25 }}
      onClick={onClick}
    >
      {children}
    </MotionLink>
  );
}
