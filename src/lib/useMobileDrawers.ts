import { useState, useEffect } from 'react';

interface DrawerControls {
  isOpen: boolean;
  open: () => void;
  close: () => void;
}

export interface MobileDrawers {
  sidebar: DrawerControls;
  right: DrawerControls;
}

/** Правая панель выезжает и на телефоне, и там, где ей нет места в ряду (`rightAsDrawer`, B-17). */
export function useMobileDrawers(isMobile: boolean, rightAsDrawer = false): MobileDrawers {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [rightOpen, setRightOpen] = useState(false);

  useEffect(() => {
    if (!isMobile) setSidebarOpen(false);
  }, [isMobile]);
  useEffect(() => {
    if (!isMobile && !rightAsDrawer) setRightOpen(false);
  }, [isMobile, rightAsDrawer]);

  return {
    sidebar: {
      isOpen: sidebarOpen,
      open: () => setSidebarOpen(true),
      close: () => setSidebarOpen(false),
    },
    right: {
      isOpen: rightOpen,
      open: () => setRightOpen(true),
      close: () => setRightOpen(false),
    },
  };
}
