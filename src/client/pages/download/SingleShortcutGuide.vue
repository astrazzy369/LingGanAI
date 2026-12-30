<script setup lang="ts">
import { liveShortcutName } from '../../../shared/live-shortcut'
</script>
<template>
  <ol>
    <li>
      在 iOS 26 或更高版本安装
      <a href="https://apps.apple.com/jp/app/actions/id1586435171" target="_blank" rel="noopener noreferrer"
        >Actions（Sindre Sorhus）</a
      >，打开一次。找不到动作时，重启 iPhone 再试。
    </li>
    <li>
      在「快捷指令」中点右上角 +，新建名为 <strong>{{ liveShortcutName }}</strong> 的快捷指令，Live
      两边没有空格。已有同名手动版可以先改名保留。
    </li>
    <li>
      打开编辑器底部
      ⓘ，启用「在共享表单中显示」，返回编辑器。此时可以选择蓝色变量「输入快捷指令的信息」。这是输入变量，无需搜索同名动作。
    </li>
    <li>
      添加「获取 URL 内容」。长按 URL 输入位置，选择变量，再选蓝色「输入快捷指令的信息」，方法保持
      GET。不要把某次测试清单地址写死在这里。
    </li>
    <li>
      添加「从输入中获取字典」，输入选上一步绿色「URL
      的内容」。添加「设定变量」，名称填「下载清单」，值选择橙色「字典」。
    </li>
    <li>
      添加「获取字典值」，在变量「下载清单」中获取键
      <code>videoUrl</code> 的值。随后添加「设定变量」，名称填「MP4地址」，值选紧挨着的「字典值」。
    </li>
    <li>
      再添加「获取字典值」，输入仍选变量「下载清单」，键填
      <code>coverTimestampSeconds</code>。随后添加「设定变量」，名称填「封面秒数」，值选紧挨着的「字典值」。
    </li>
    <li>
      搜索并添加 Actions 的 <strong>Download File</strong>（卡片显示 Download file
      from）。长按地址输入位置，选择橙色变量「MP4地址」。不要选「下载清单」或「封面秒数」。
    </li>
    <li>
      添加 Actions 的 <strong>Make Live Photo from Video</strong>。长按浅蓝色 Video，选择下载动作的紫色变量
      <strong>Downloaded File</strong>；不要手选本地文件。展开小箭头，<strong>Key Frame Time</strong>
      选择橙色变量「封面秒数」，单位为秒。
    </li>
    <li>
      可在末尾添加「显示通知」，文字填「本次处理完成，请到照片 App 检查」。返回此下载页，点击「保存为 iPhone
      实况照片」，按权限提示授权，到「照片」确认「实况」标记并长按播放。
    </li>
  </ol>
  <p class="data-help">
    MP4 通过本次会话下载到你的手机，并由你授权的 Actions 动作处理。系统可能询问网络、动作运行和照片访问权限。
  </p>
</template>
