import {build} from 'esbuild'
await build({entryPoints:['src/worker/community.ts'],bundle:true,platform:'browser',format:'esm',target:'es2022',outfile:'dist/worker.mjs',logLevel:'warning',legalComments:'inline'})
