// Original local starter cards. Workflows live only in the gallery database.
export const samples=[
 ['拍清小物','商品摄影','从能够看清边缘的位置拍摄，保留接缝、纹理与实际比例，背景只留一种低反差材料。'],
 ['穿搭观察','服饰搭配','先说明领口、袖长与面料的可见特征，再根据实际层次写一个适用场景，不臆测尺码。'],
 ['餐桌记录','食饮生鲜','围绕现有餐具组织构图，保留真实切面与份量。避免添加标签、配料或额外装饰。'],
 ['图文留白','活动推广','把主体放在一侧，另一侧留出完整连续的底色。文案单独输出，图片里不合成字。'],
 ['说明卡片','内容整理','把输入按外观、使用方法、待确认信息分成三行。没有可靠信息的项目留空。'],
 ['日常场景','生活方式','选一个与物件用途相符的位置。接触面与透视一致，光线均匀，画面里不放无关道具。']
].map(([title,category,text],i)=>({id:'example-'+i,title,category,kind:'skill',nodes:[{id:'s',x:0,y:0,type:'skill',label:title,text,links:[]}],builtin:true,uses:0,stars:0}))
