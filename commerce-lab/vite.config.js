import {defineConfig} from 'vite'
import vue from '@vitejs/plugin-vue'
export default defineConfig({base:'/api/v1/commerce/',plugins:[vue()],resolve:{dedupe:['vue']},envDir:false,build:{outDir:'dist-workflows'}})