import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

// 크롬·엣지의 설치 요청은 화면이 뜨기 전에 올 수 있어 먼저 잡아 둔다 (lib/install)
import './lib/install';

// 사내 웹호스팅(DW, http) 빌드는 설치 기능을 쓰지 않으므로 등록하지 않는다
if ('serviceWorker' in navigator && import.meta.env.VITE_DW !== '1') {
  navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL }).catch(() => {});
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
