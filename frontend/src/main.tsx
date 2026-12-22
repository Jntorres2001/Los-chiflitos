import '@fontsource-variable/figtree';
import '@fontsource-variable/bricolage-grotesque';
import './index.css';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App';
import { client } from './api';
import { UiProvider } from './ui';

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={client}><BrowserRouter><UiProvider><App /></UiProvider></BrowserRouter></QueryClientProvider>,
);
