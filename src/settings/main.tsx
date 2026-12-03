import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './settings.css';
import { SettingsPanel } from './Settings';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SettingsPanel />
  </StrictMode>,
);
