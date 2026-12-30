import type { AnalysisEvidence,ProductExtractionResult,ProductHint,PurchaseIntentAnalysis,CommentSignal } from '../../../shared/xhs-selection'
export interface AnalysisTextInput {title:string;description:string;comments:string[];commentIds?:string[]}
export interface SelectionAnalysisProvider {
  extractProducts(input:AnalysisTextInput):Promise<ProductExtractionResult>
  analyzeComments(input:{title:string;comments:string[];commentIds?:string[]}):Promise<PurchaseIntentAnalysis>
}
const dictionary:{category:string;words:string[];kind?:'category'}[]=[
  {category:'食品饮料',words:['贝果','燕麦杯','燕麦','咖啡豆','咖啡','坚果','面包','饼干','酸奶','奶茶','果茶']},
  {category:'家居日用',words:['收纳推车','收纳盒','收纳箱','台灯','香薰蜡烛','香薰','地毯','床品','床单','保温杯','杯子','抽屉柜','置物架']},
  {category:'个护美妆',words:['护手霜','保湿面霜','面霜','唇釉','润唇膏','防晒霜','防晒','腮红','眼影','洗发水','洗面奶']},
  {category:'数码配件',words:['耳机','充电宝','手机支架','数据线','键盘']},
  {category:'穿搭箱包',words:['双肩包','帆布包','运动鞋','手提包']},
  {category:'宠物用品',words:['猫粮','狗粮','猫砂']},
  {category:'家居日用',words:['收纳'],kind:'category'},{category:'个护美妆',words:['护肤'],kind:'category'}
]
const terms=dictionary.flatMap(group=>group.words.map(name=>({name,category:group.category,kind:group.kind??'product' as const}))).sort((a,b)=>b.name.length-a.name.length)
const selling=/低糖|无糖|低脂|高蛋白|便携|防水|可折叠|大容量|易清洗|省空间|温和|保湿|持久|性价比/g
const price=/多少钱|价格|价位|贵不贵|太贵|便宜|预算|优惠|折扣|[¥￥]\s*\d+(?:\.\d+)?|\d+(?:\.\d+)?(?:\s*[-~～至到]\s*\d+(?:\.\d+)?)?\s*(?:元|块|r(?![a-z]))/gi
const question=/[?？]|吗|哪里|怎么|如何|能不能|可不可以/g
const pain=/漏水|卡顿|过敏|刺激|起皮|不耐用|难清洗|太贵|买不起|占地方|占空间|掉色|掉渣|不方便|太甜|太干|踩雷|不好用|不防水|不够保湿/g
const scene=/早餐|通勤|办公室|学生|宿舍|小户型|租房|旅行|露营|运动|送礼|加班|早八|厨房/g
const alternative=/替代|平替|同价位|对比|比起|相比|竞品|类似|换成/g
const positive=/想买|想入手|准备买|准备下单|打算买|打算入手|求链接|哪里买|在哪(?:里)?买|怎么买|如何购买|蹲链接|链接发我|求同款|已下单|下单了|已购买|买了|入手了/
const negative=/(?:并非|并不|不是|没有|没|不)(?:想|想要|打算|准备|会)?(?:购买|买|入手|下单|求链接|要链接|蹲链接)|不(?:想|会|打算|准备)?(?:再)?(?:买|入手|下单)|不会回购|不回购|劝退|没(?:有)?(?:购买|买|下单)(?:打算|意愿)|不要买|别买|拒绝购买|退货|买不起/g
const uncertain=/如果|要是|假如|可能|也许|考虑|纠结|听说|别人说|有人说|有人问|他说|她说|[“「『"']|不是不想买|并非不想买|不是不买|举例|关键词/
function uniqueComments(input:{comments:string[];commentIds?:string[]}){
  const seen=new Set<string>(),rows:{text:string;commentId?:string;index:number}[]=[];let duplicates=0
  for(const [index,raw] of input.comments.slice(0,200).entries()){
    if(typeof raw!=='string'||!raw.trim())continue
    const text=raw.trim().slice(0,4000),key=text.replace(/\s+/g,' ').toLowerCase()
    if(seen.has(key)){duplicates++;continue}seen.add(key);rows.push({text,index,...(input.commentIds?.[index]?{commentId:input.commentIds[index]}:{})})
  }
  return {rows,duplicates}
}
function sources(input:AnalysisTextInput){return [{source:'title' as const,text:input.title.slice(0,300)},{source:'description' as const,text:input.description.slice(0,4000)},...uniqueComments(input).rows.map(row=>({...row,source:'comment' as const}))].filter(x=>x.text.trim())}
function excerpt(text:string,index=0){return text.slice(Math.max(0,index-28),Math.max(0,index-28)+140)}
function evidence(source:ReturnType<typeof sources>[number],index:number):AnalysisEvidence{return {source:source.source,excerpt:excerpt(source.text,index),...('commentId' in source&&source.commentId?{commentId:source.commentId}:{}),...('index' in source?{index:source.index}:{})}}
function facets(input:AnalysisTextInput){
  const result:ProductExtractionResult['facets']={sellingPoints:[],prices:[],questions:[],painPoints:[],scenarios:[],alternatives:[]}
  const patterns={sellingPoints:selling,prices:price,questions:question,painPoints:pain,scenarios:scene,alternatives:alternative}
  for(const source of sources(input))for(const [key,pattern] of Object.entries(patterns)){
    const list=result[key as keyof typeof result]
    for(const match of source.text.matchAll(new RegExp(pattern.source,pattern.flags))){
      const at=match.index??0,prefix=source.text.slice(Math.max(0,at-5),at)
      if((key==='sellingPoints'||key==='painPoints')&&/(?:不|没|无|非)(?:是|会|够|能|有|再|怎么|容易)?$/.test(prefix))continue
      const item=evidence(source,at)
      if(list.length<8&&!list.some(x=>x.source===item.source&&x.commentId===item.commentId&&x.index===item.index&&x.excerpt===item.excerpt))list.push(item)
    }
  }
  return result
}
export class RuleAnalysisProvider implements SelectionAnalysisProvider {
  async extractProducts(input:AnalysisTextInput):Promise<ProductExtractionResult>{
    const found=new Map<string,{hint:ProductHint;priority:number}>()
    for(const source of sources(input)){
      const occupied:boolean[]=[]
      for(const term of terms){let from=0
        while(true){const index=source.text.indexOf(term.name,from);if(index<0)break;from=index+term.name.length
          if(Array.from({length:term.name.length},(_,i)=>occupied[index+i]).some(Boolean))continue
          for(let i=index;i<index+term.name.length;i++)occupied[i]=true
          const item=evidence(source,index),priority=source.source==='title'?3:source.source==='description'?2:1
          const old=found.get(term.name)??{hint:{name:term.name,category:term.category,kind:term.kind,evidence:[]},priority:0}
          old.priority=Math.max(old.priority,priority)
          if(old.hint.evidence.length<3&&!old.hint.evidence.some(x=>x.source===item.source&&x.excerpt===item.excerpt&&x.commentId===item.commentId))old.hint.evidence.push(item)
          found.set(term.name,old)
        }
      }
    }
    const products=[...found.values()].sort((a,b)=>b.priority-a.priority||b.hint.evidence.length-a.hint.evidence.length||a.hint.name.localeCompare(b.hint.name,'zh-CN')).slice(0,8).map(x=>x.hint)
    return {method:'rules',version:'rules-v1',products,keywords:[...new Set([...products.map(x=>x.name),...(input.title+' '+input.description).match(scene)??[]])],facets:facets(input),limitations:['固定词典可能漏识别；商品与属性为文本线索，需人工验证','价格只保留原话，不推断成本或利润']}
  }
  async analyzeComments(input:{title:string;comments:string[];commentIds?:string[]}):Promise<PurchaseIntentAnalysis>{
    const {rows,duplicates}=uniqueComments(input),matches:CommentSignal[]=[]
    let purchaseIntent=0,negativeIntent=0,uncertainIntent=0,priceQuestions=0,questions=0
    for(const row of rows){
      const neg=new RegExp(negative.source).test(row.text),pos=positive.test(row.text.replace(negative,'')),rawPos=positive.test(row.text)
      const intent:CommentSignal['intent']=(rawPos||neg)&&uncertain.test(row.text)||pos&&neg?'uncertain':neg?'negative':pos?'positive':'none'
      if(intent==='positive')purchaseIntent++;if(intent==='negative')negativeIntent++;if(intent==='uncertain')uncertainIntent++
      const labels:string[]=[]
      if(new RegExp(price.source,'i').test(row.text)){priceQuestions++;labels.push('价格关注')}
      if(new RegExp(question.source).test(row.text)){questions++;labels.push('疑问')}
      if(new RegExp(pain.source).test(row.text))labels.push('痛点线索')
      if(new RegExp(scene.source).test(row.text))labels.push('使用场景')
      if(new RegExp(alternative.source).test(row.text))labels.push('替代/对比')
      if(intent!=='none')labels.unshift(intent==='positive'?'明确购买/索链接':intent==='negative'?'否定/放弃':'不确定/引用/混合')
      const decisive=intent==='negative'?new RegExp(negative.source).exec(row.text):intent!=='none'?positive.exec(row.text)??new RegExp(negative.source).exec(row.text):new RegExp([price.source,question.source,pain.source,scene.source,alternative.source].join('|'),'i').exec(row.text)
      if(labels.length)matches.push({index:row.index,...(row.commentId?{commentId:row.commentId}:{}),excerpt:excerpt(row.text,decisive?.index??0),intent,labels,reason:intent==='positive'?'命中明确购买或索链接表达，未发现同句否定/假设':intent==='negative'?'命中否定购买或放弃表达':intent==='uncertain'?'含假设、引用、双重否定或正负混合，不计入明确购买':'仅匹配需求相关词，不作为购买意向'})
    }
    return {method:'rules',version:'rules-v1',purchaseIntent,negativeIntent,uncertainIntent,priceQuestions,questions,sampleCount:rows.length,inputCount:input.comments.slice(0,200).filter(x=>typeof x==='string'&&x.trim()).length,duplicateCount:duplicates,matches,limitations:['规则线索不等于真实购买或转化；不识别个人身份',...(rows.length<5?['去重样本少于5条，不用于购买意向评分']:[])]}
  }
}
