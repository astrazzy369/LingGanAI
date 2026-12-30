import {createHash} from 'node:crypto'
import sharp from 'sharp'
import {copyFile,mkdir,readdir,readFile,writeFile} from 'node:fs/promises'
import {spawnSync} from 'node:child_process'
import {resolve} from 'node:path'
const run=spawnSync(process.execPath,[resolve('commerce-lab/node_modules/vite/bin/vite.js'),'build'],{cwd:resolve('commerce-lab'),stdio:'inherit',windowsHide:true})
if(run.status!==0)throw Error('画布构建失败，请安装 commerce-lab 的依赖')
const dir='commerce-lab/dist-workflows',out='dist/client/canvas-static'
await mkdir(out,{recursive:true})
for(const name of await readdir(dir+'/assets')){
 if(!/^[\w.-]+\.(js|css|png|jpg|webp|svg|woff2)$/.test(name))throw Error('画布静态文件格式未获准')
 await copyFile(dir+'/assets/'+name,out+'/'+name)
}
const shell=await readFile(dir+'/index.html','utf8')
if(!shell.includes('/api/v1/commerce/assets/'))throw Error('画布静态资源路径有误')
const client='dist/client'
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const files={},warm=[],hints=[]
for(const [folder,prefix] of [['assets','/assets/'],['canvas-static','/api/v1/commerce/assets/']]){
 for(const file of (await readdir(client+'/'+folder)).sort()){
  if(!/^[\w.-]+-[\w-]{8,}\.(js|css)$/.test(file))continue
  const path=prefix+file
  files[path]=digest(await readFile(client+'/'+folder+'/'+file))
  if(folder==='canvas-static'){
   if(/^(index|Workspace)-/.test(file))warm.push(path)
   if(/^(Workspace|studio|FreeCanvas)-.*\.js$/.test(file))hints.push('<link rel="modulepreload" crossorigin href="'+path+'">')
  }
 }
}
await writeFile(out+'/receive.shell',shell)
await writeFile(out+'/editor.shell',shell.replace('<body',hints.join('')+'<body'))
const template=await readFile('src/client/pwa/worker.js','utf8')
// Keep the navigation fallback entirely inside the worker so it needs no running server.
const mark=await readFile('src/client/linggan-mark.svg','utf8')
const offline=(await readFile('src/client/pwa/offline.html','utf8')).replace('__COMMUNITY_MARK__',()=>mark)
const worker=template.replace('__PROGRAM_FILES__',JSON.stringify(files)).replace('__EDITOR_FILES__',JSON.stringify(warm))
 .replace('__OFFLINE_PAGE__',()=>JSON.stringify(offline))
await writeFile(client+'/assets/linggan-sw.js',worker.replace('__BUILD_KEY__',digest(worker).slice(0,20)))
const icons=[]
for(const size of [192,512]){
 const src='/assets/linggan-'+size+'.png'
 await sharp(Buffer.from(mark)).resize(size,size).png().toFile(client+src)
 icons.push({src,sizes:size+'x'+size,type:'image/png'})
}
await writeFile(client+'/assets/linggan.webmanifest',JSON.stringify({
 id:'/app/',name:'灵感AI',short_name:'灵感AI',lang:'zh-CN',start_url:'/app/home',scope:'/app/',
 display:'standalone',background_color:'#111112',theme_color:'#111112',icons
}))
const page=await readFile(client+'/index.html','utf8')
await writeFile(client+'/index.html',page.replace('</head>','<link rel="manifest" crossorigin="use-credentials" href="/assets/linggan.webmanifest"><link rel="apple-touch-icon" href="/assets/linggan-192.png"></head>'))
