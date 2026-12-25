import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/styles/tailwind.css';
import '../options/options.css';
import App from './App.tsx';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Failed to find blocked #root element.');
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
