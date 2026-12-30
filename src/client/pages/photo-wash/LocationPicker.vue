<script setup lang="ts">
import {computed,onMounted,onBeforeUnmount,ref} from 'vue'
import L from 'leaflet'
import {useNetworkMode} from '../../services/community'
const networkMode=useNetworkMode()
const enabled=ref(false)
import leafletLicense from 'leaflet/LICENSE?raw'
import 'leaflet/dist/leaflet.css'
import {toWgs84,type Point,type CRS} from '../../../../media/wash/coordinates'
import type {WashSettings} from '../../../shared/photo-wash'

type Place=NonNullable<WashSettings['location']>
const props=defineProps<{location:Place|null;count:number;timeoutMs:number}>()
const emit=defineEmits<{save:[value:Place];close:[]}>()
const dialog=ref<HTMLDialogElement>(),canvas=ref<HTMLElement>()
const lat=ref<number|''>(props.location?.lat??''),lng=ref<number|''>(props.location?.lng??'')
const crs=ref<CRS>(props.location?.crs??'wgs84'),address=ref(props.location?.address??'')
const query=ref(''),error=ref(''),searching=ref(false),locating=ref(false),tileError=ref(false)
const results=ref<Array<Point&{label:string;name:string}>>([])
const point=computed(()=>{
 if(typeof lat.value!=='number'||typeof lng.value!=='number')return
 try{return toWgs84({lat:lat.value,lng:lng.value},crs.value)}catch{return}
})
let map:L.Map|undefined,marker:L.Marker|undefined,tiles:L.TileLayer|undefined,observer:ResizeObserver|undefined
let request:AbortController|undefined,timer:number|undefined,turn=0
const icon=L.divIcon({className:'wash-pin',html:'<span></span>',iconSize:[32,40],iconAnchor:[16,38]})
function draw(p:Point,zoom?:number){
 if(!map)return
 if(!marker){
  marker=L.marker(p,{icon,draggable:true,autoPan:true,title:'拖动调整地点'}).addTo(map)
  marker.on('dragend',()=>pick(marker!.getLatLng()))
 }else marker.setLatLng(p)
 if(zoom)map.setView(p,zoom,{animate:false})
}
function stopSearch(){
 turn++;request?.abort();clearTimeout(timer);searching.value=false;locating.value=false
 results.value=[];error.value=''
}
function pick(p:Point,label?:string,zoom?:number){
 stopSearch()
 crs.value='wgs84'
 lat.value=Number(p.lat.toFixed(6));lng.value=Number(L.Util.wrapNum(p.lng,[-180,180],true).toFixed(6))
 if(label!==undefined)address.value=label
 draw({lat:lat.value,lng:lng.value},zoom)
}
function recenter(){
 stopSearch()
 if(point.value)draw(point.value,Math.max(13,map?.getZoom()??0))
 else{marker?.remove();marker=undefined}
}
async function search(){
 stopSearch()
 if(!query.value.trim()||!enabled.value)return
 const token=turn
 searching.value=true
 const controller=new AbortController()
 request=controller;timer=window.setTimeout(()=>controller.abort(),props.timeoutMs)
 try{
  const url=new URL('https://photon.komoot.io/api/')
  url.searchParams.set('q',query.value.trim());url.searchParams.set('limit','6')
  const r=await fetch(url,{signal:controller.signal,credentials:'omit',referrerPolicy:'origin'})
  if(!r.ok)throw Error()
  const body=await r.json()
  if(turn!==token)return
  const kinds:Record<string,string>={subway_entrance:'地铁出入口',station:'车站',subway:'地铁',bus_stop:'公交站',attraction:'景点',restaurant:'餐厅',museum:'博物馆',hotel:'酒店',park:'公园',place_of_worship:'宗教场所',platform:'站台'}
  for(const f of body.features??[]){
   const [x,y]=f.geometry?.coordinates??[],p=f.properties??{}
   if(!Number.isFinite(x)||!Number.isFinite(y)||Math.abs(y)>90||Math.abs(x)>180)continue
   const name=String(p.name||p.street||p.city||query.value).slice(0,180)
   results.value.push({lng:x,lat:y,name,label:[...new Set([name,kinds[p.osm_value],p.street,p.district,p.city,p.state,p.country].filter(Boolean))].join(' · ')})
  }
  const labels=results.value.map(p=>p.label)
  for(const r of results.value)if(labels.indexOf(r.label)!==labels.lastIndexOf(r.label))r.label+=' · '+r.lat.toFixed(5)+', '+r.lng.toFixed(5)
  if(!results.value.length)error.value='没有找到地点，试试城市名加地标，或直接点击地图。'
 }catch{if(turn===token)error.value='地点搜索暂不可用，可点击地图或输入坐标。'}
 finally{if(turn===token){clearTimeout(timer);searching.value=false}}
}
function locate(){
 stopSearch()
 if(!navigator.geolocation){error.value='浏览器不支持定位，请在地图上选点。';return}
 const token=turn;locating.value=true
 navigator.geolocation.getCurrentPosition(({coords})=>{
  if(token===turn)pick({lat:coords.latitude,lng:coords.longitude},'',16)
 },()=>{if(token===turn){locating.value=false;error.value='无法获取当前位置，请检查定位权限或手动选点。'}},{timeout:props.timeoutMs,enableHighAccuracy:true})
}
function save(){
 if(!point.value||lat.value===''||lng.value==='')return
 emit('save',{lat:lat.value,lng:lng.value,crs:crs.value,address:address.value.trim()})
}
onMounted(()=>{
 dialog.value!.showModal()
})
function enableMap(){
 if(networkMode.value!=='online'||enabled.value)return
 enabled.value=true
 map=L.map(canvas.value!,{zoomControl:false,minZoom:2,maxZoom:19,worldCopyJump:true}).setView(point.value??[35.6,105.5],point.value?15:4)
 L.control.zoom({position:'bottomright',zoomInTitle:'放大',zoomOutTitle:'缩小'}).addTo(map)
 map.attributionControl.setPrefix(false)
 tiles=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{
  maxZoom:19,updateWhenIdle:true,referrerPolicy:'strict-origin-when-cross-origin',
  attribution:'© <a target="_blank" rel="noopener" href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
 }).on('tileerror',()=>{tileError.value=true}).addTo(map)
 map.on('click',e=>pick(e.latlng))
 if(point.value)draw(point.value)
 observer=new ResizeObserver(()=>map?.invalidateSize())
 observer.observe(canvas.value!)
}
onBeforeUnmount(()=>{stopSearch();observer?.disconnect();map?.remove();dialog.value?.close()})
</script>
<template>
<dialog ref="dialog" class="location-dialog" aria-label="地图选点" @cancel.prevent="emit('close')">
 <header><div><h2>选择拍摄地点</h2><small>点击地图放置标记，拖动图钉可微调位置</small></div><button aria-label="关闭地图" @click="emit('close')">×</button></header>
 <div v-if="!enabled">
  <p>可直接输入坐标。加载地图会连接 OpenStreetMap，搜索由 Photon 提供。</p>
  <button v-if="networkMode==='online'" @click="enableMap">加载在线地图</button>
  <p v-else>在线地图当前不可用。</p>
 </div>
 <form v-else class="search" @submit.prevent="search">
  <input v-model="query" aria-label="搜索地点" maxlength="100" type="search" placeholder="输入城市、街道或地标，例如 南京 夫子庙" @input="stopSearch">
  <button :disabled="!query.trim()||searching">{{searching?'查询中…':'搜索'}}</button>
  <button type="button" :disabled="locating" @click="locate">{{locating?'定位中…':'我的位置'}}</button>
  <div v-if="results.length" class="hits"><button v-for="(p,i) in results" :key="i" type="button" @click="pick(p,p.name,16)">{{p.label}}</button></div>
 </form>
 <div v-show="enabled" class="map-area"><div ref="canvas" class="wash-map" aria-label="点击地图选择经纬度"/>
  <div v-if="error||tileError" role="status">{{error||'部分地图未加载，仍可手动填写经纬度。'}} <button v-if="tileError" @click="tileError=false;tiles?.redraw()">重试地图</button></div>
 </div>
 <div class="fields">
  <label>坐标系<select v-model="crs" @change="recenter"><option value="wgs84">WGS-84</option><option value="gcj02">GCJ-02（高德）</option><option value="bd09">BD-09（百度）</option></select></label>
  <label>纬度<input v-model.number="lat" type="number" placeholder="−90 ~ 90" min="-90" max="90" step="any" @change="recenter"></label>
  <label>经度<input v-model.number="lng" type="number" placeholder="−180 ~ 180" min="-180" max="180" step="any" @change="recenter"></label>
  <label>地点说明（选填）<input v-model="address" placeholder="写入照片的地点名称" maxlength="500"></label>
 </div>
 <p v-if="!point&&(lat!==''||lng!=='')" role="alert">请填写有效的纬度和经度。</p>
 <footer><div class="disclosure"><small>地图由 OpenStreetMap 提供，搜索词发送至 Photon。不会上传图片。<br>确认后，{{count?'已选 '+count+' 张图片':'本批图片'}}的副本会写入同一位置。</small><details><summary>Leaflet 开源许可</summary><pre>{{leafletLicense}}</pre></details></div>
  <button @click="emit('close')">取消</button><button class="confirm" :disabled="!point||searching||locating" @click="save">确认地点</button>
 </footer>
</dialog>
</template>
<style scoped>
.location-dialog{border:0;padding:0;border-radius:19px;width:min(940px,94vw);max-height:94dvh;background:var(--lg-surface);color:var(--lg-text);box-shadow:0 18px 80px #1613263d}
.location-dialog::backdrop{background:#17192c73;backdrop-filter:blur(3px)}
header,footer,.search{display:flex;align-items:center;gap:10px;padding:17px 24px}header{justify-content:space-between;padding-bottom:0}
h2{font-size:19px;margin:0 0 5px}small,label{font-size:12px;color:var(--lg-secondary);line-height:1.7}
button,input,select{border:1px solid var(--lg-line);border-radius:8px;padding:10px 13px;color:inherit;background:var(--lg-field);font-size:14px;min-width:0;box-sizing:border-box}
button{cursor:pointer;white-space:nowrap}button:disabled{opacity:.42;cursor:default}button:hover:not(:disabled){color:var(--lg-accent);background:var(--lg-field)}
header button{font-size:25px;padding:0 8px;border:0}.search{position:relative}.search input{flex:1}
.hits{position:absolute;top:calc(100% - 14px);left:24px;right:24px;z-index:1500;display:grid;box-shadow:0 8px 20px #17173326;background:var(--lg-surface);padding:6px;border-radius:10px;max-height:28vh;overflow:auto}
.hits button{text-align:left;border:0;white-space:normal}
.map-area{position:relative}.wash-map{height:clamp(240px,46dvh,500px);background:var(--lg-raised)}
.map-area [role=status]{position:absolute;top:10px;left:12px;z-index:1200;background:var(--lg-surface);padding:6px 10px;font-size:13px;border-radius:8px;box-shadow:0 2px 8px #12112622}
.wash-map :deep(.wash-pin span){display:block;width:28px;height:28px;background:var(--lg-accent-fill);border:3px solid var(--lg-line);border-radius:50% 50% 50% 0;transform:rotate(-45deg);box-shadow:0 2px 7px #0006}
.wash-map :deep(.wash-pin span:after){content:'';display:block;background:var(--lg-surface);width:8px;height:8px;border-radius:50%;margin:7px}
.fields{display:grid;grid-template-columns:1fr 1fr 1fr 1.45fr;gap:12px;padding:16px 24px}.fields input,.fields select{display:block;width:100%;margin-top:4px}
footer{border-top:1px solid var(--lg-line)}.disclosure{flex:1;min-width:0}.disclosure summary{cursor:pointer;font-size:11px;color:var(--lg-muted)}.disclosure pre{white-space:pre-wrap;font-size:11px}.confirm{background:var(--lg-accent-fill);color:white;border-color:var(--lg-accent)}p[role=alert]{margin:0 24px 12px;color:var(--lg-accent)}
@media(max-width:740px){.fields{grid-template-columns:1fr 1fr}footer{flex-wrap:wrap}.disclosure{flex-basis:100%}}
</style>
