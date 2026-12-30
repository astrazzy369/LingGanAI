import('./main.ts').catch(() => {
 const root=document.getElementById('app')
 if(!root||root.childElementCount)return
 const link=document.createElement('a')
 link.href=location.href
 link.textContent='社区版加载失败，点击重新加载'
 root.append(link)
})
