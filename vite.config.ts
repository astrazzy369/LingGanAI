import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  root: fileURLToPath(new URL('./src/client', import.meta.url)),
  publicDir: false,
  plugins: [vue()],
  server: {host:'127.0.0.1',port:18943, strictPort:true,
    fs: { strict:true,allow:[fileURLToPath(new URL('./src/client',import.meta.url)),fileURLToPath(new URL('./node_modules',import.meta.url))],
      deny:['**/.git/**','**/.env','**/.env.*','**/*.{crt,pem}','**/.dev.vars','**/.dev.vars.*','**/.local/**','**/.wrangler/**'] },
  },
  build: { outDir: fileURLToPath(new URL('./dist/client', import.meta.url)), emptyOutDir: true, manifest: true },
})
