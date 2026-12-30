import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  // D1/workerd suites launch native runtimes; bound concurrency to avoid CPU starvation.
  // Real workerd/D1 fixtures apply the complete schema and may perform several
  // synthetic creation rounds. Give native startup/IPC room on Windows CI.
  test: { include: ['tests/**/*.test.ts'], environment: 'node', maxWorkers: 4, testTimeout: 15000, hookTimeout: 30000 },
})
