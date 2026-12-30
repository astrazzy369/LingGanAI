export function allocateQuantities(input:string,names:string[]):number[]{
 const fail=():never=>{throw new Error('请逐组填写“组名称 数量张”，名称需完全一致，每组1–9张、总计3–9张')}
 if(typeof input!=='string'||input.length>500||!names.length||names.length>3||new Set(names).size!==names.length)return fail()
 const parts=input.trim().split(/[，,；;\n]+/).map(s=>s.trim()),result=new Map<string,number>(),digits='一二三四五六七八九'
 for(const part of parts){const match=/^(.+?)\s*([1-9一二三四五六七八九])\s*张$/.exec(part);if(!match)return fail();const name=match[1].trim();if(!names.includes(name)||result.has(name))return fail();result.set(name,/^[1-9]$/.test(match[2])?Number(match[2]):digits.indexOf(match[2])+1)}
 const values=names.map(name=>result.get(name)??0),sum=values.reduce((a,b)=>a+b,0);if(result.size!==names.length||values.some(n=>!n)||sum<3||sum>9)return fail();return values
}
