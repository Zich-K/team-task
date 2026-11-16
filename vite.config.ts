import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// GitHub Pages 주소(https://zich-k.github.io/team-task/) 기준
export default defineConfig({
  base: '/team-task/',
  plugins: [react()],
  server: { port: 5180 },
  build: {
    rolldownOptions: {
      output: {
        // 라이브러리(React·Supabase)는 따로 묶는다 — 화면을 고쳐 다시 올려도 이 묶음은 그대로라
        // 이미 받아 둔 것을 다시 쓴다 (2026-11 점검)
        codeSplitting: {
          groups: [{ name: 'vendor', test: /node_modules[\\/](react|react-dom|scheduler|@supabase)[\\/]/ }],
        },
      },
    },
  },
});
