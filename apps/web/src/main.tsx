import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';
import { applyTheme, resolveInitialTheme } from './theme';

// 首屏挂载前同步主题（同步从 localStorage 读取，无 FOUC 闪烁，也兼容 CSP script-src 'self'）。
const initialTheme = resolveInitialTheme(window.localStorage, window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false);
applyTheme(initialTheme, document.documentElement);

const container = document.getElementById('root');
if (!container) throw new Error('页面缺少 root 挂载点。');

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
