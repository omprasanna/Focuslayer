import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/styles/tailwind.css';
import './options.css';
import App from './App.tsx';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Failed to find options #root element.');
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
