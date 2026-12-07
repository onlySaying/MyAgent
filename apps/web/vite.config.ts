import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// 개발할 때는 Vite 개발 서버(5173)가 화면을 내보내고, /ws와 /health 요청은 NestJS 서버(55558)로 넘긴다.
// 브라우저 입장에서는 같은 출처(5173)라 CORS 설정이 필요 없다. (GetNFood의 CORS 전체 허용 대신 쓰는 방법)
// 빌드한 뒤에는 NestJS 서버가 dist를 직접 내보내서 주소 하나로 쓴다.

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/ws': { target: 'ws://127.0.0.1:55558', ws: true },
      '/api/workboard': 'http://127.0.0.1:55558',
      '/health': 'http://127.0.0.1:55558',
      '/images': 'http://127.0.0.1:55558', // 교재 17장: 첨부 이미지
    },
  },
})
