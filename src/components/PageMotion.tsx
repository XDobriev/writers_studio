import { createContext, useLayoutEffect, useState, type ReactNode } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { pageVariants } from '../lib/motion';
import { isPrerenderKept, releasePrerender } from '../lib/prerendered';

// true: страница смонтирована поверх пререндера, её первый экран уже нарисован. Вложенные анимации входа
// (герой лендинга) в этом случае стартуют из конечного состояния, а не с нуля.
export const PageEntranceContext = createContext(false);

export function PageMotion({ children }: { children: ReactNode }) {
  const prefersReducedMotion = useReducedMotion();
  const [overPrerender] = useState(isPrerenderKept);
  // Layout-эффект: слой с пререндером уходит в том же кадре, в котором появляется страница.
  useLayoutEffect(() => { releasePrerender(); }, []);
  return (
    <PageEntranceContext.Provider value={overPrerender}>
      <motion.div
        variants={pageVariants}
        initial={prefersReducedMotion || overPrerender ? 'animate' : 'initial'}
        animate="animate"
        exit={prefersReducedMotion ? 'animate' : 'exit'}
        style={{ width: '100%', height: '100%' }}
      >
        {children}
      </motion.div>
    </PageEntranceContext.Provider>
  );
}
