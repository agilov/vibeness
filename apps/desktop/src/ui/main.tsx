import * as React from 'react';
import { StrictMode } from 'react';
import * as ReactJsxRuntime from 'react/jsx-runtime';
import * as LucideIcons from 'lucide-react';
import { createRoot } from 'react-dom/client';
import { VibenessApp } from './App';
import { initVibenessApi } from './api';
import { startToolsLiveUpdates } from './components/ToolsPanel';
import { startAppearance } from '@vibeness/ui/theme';
import * as DesignSystem from '@vibeness/ui/primitives';
import * as VibenessSdk from './vibeness-sdk';
import { followWindowControls } from './window-controls';
import './styles/index.css';

startAppearance();
void followWindowControls();

(window as unknown as Record<string, unknown>).__VIBECOOLS_RUNTIME__ = {
  React,
  jsxRuntime: ReactJsxRuntime,
  sdk: VibenessSdk,
  ds: DesignSystem,
  icons: LucideIcons,
};

initVibenessApi().finally(() => {
  startToolsLiveUpdates();
  (window as unknown as Record<string, unknown>).__VIBENESS_MOUNTED__ = true;
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <VibenessApp />
    </StrictMode>,
  );
});
