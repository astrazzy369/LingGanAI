<template>
 <div class="batch-guide">
  <p>已安装 Actions 后，在苹果「快捷指令」中新建 <strong>灵感Live批量保存</strong>，名称中的 Live 两边没有空格。</p>
  <ol>
   <li>打开编辑器底部 ⓘ，启用「在共享表单中显示」。</li>
   <li>添加「获取 URL 内容」，URL 选蓝色「输入快捷指令的信息」，方法为 GET。</li>
   <li>添加「从输入中获取字典」，接上一步请求结果。再添加「设定变量」，将字典存为「批量清单」。</li>
   <li>添加「获取字典值」，在「批量清单」中取键 <code>items</code> 的值，再用「设定变量」存为「作品列表」。</li>
   <li>添加「重复每一项」，输入选「作品列表」。以下动作放在「重复每一项」和「结束重复」之间。</li>
   <li>添加「设定变量」，把蓝色「重复项目」存为「当前作品」。</li>
   <li>从「当前作品」获取 <code>videoUrl</code> 的字典值，设定变量「MP4地址」。</li>
   <li>从同一个「当前作品」获取 <code>coverTimestampSeconds</code>，设定变量「封面秒数」。</li>
   <li>从同一个「当前作品」获取 <code>savedUrl</code>，设定变量「确认地址」。</li>
   <li>添加 Actions 的 Download File，地址选「MP4地址」。</li>
   <li>添加 Make Live Photo from Video，长按 Video，选择下载动作的 Downloaded File。展开小箭头，Key Frame Time 选「封面秒数」。</li>
   <li>添加「获取 URL 内容」，地址选「确认地址」，展开小箭头把方法改为 <strong>POST</strong>。可以保持空请求正文。这个动作接在 Make Live Photo 后面，仍然位于循环里面。</li>
   <li>在「结束重复」后可添加「显示通知」，文字填「本次处理完成，请到照片检查实况」。</li>
  </ol>
  <p>保存后回 Safari，点「批量保存到 iPhone」。权限提示按实际请求授权，到「照片」确认多张实况及长按播放。</p>
  <p class="data-help">每次打开清单只处理尚未确认的作品。循环报错时可以修正后再次启动。若相册已保存而确认请求失败，重试可能保存出重复项。</p>
 </div>
</template>

<style scoped>.batch-guide{margin:20px 0}.batch-guide li{margin:12px 0;line-height:1.7}.batch-guide code{overflow-wrap:anywhere}.batch-guide summary{cursor:pointer;font-weight:600}</style>
