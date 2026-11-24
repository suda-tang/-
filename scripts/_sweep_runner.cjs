// 全项目浏览器测试批量执行器（串行，防抢服务）。
// 用法:
//   node scripts/_sweep_runner.cjs <清单文件> <结果jsonl> [超时秒]
// 清单文件每行一个脚本相对路径（相对项目根）。逐条 spawnSync，记录 status/output。
const {spawnSync}=require('child_process');
const fs=require('fs');
const [listFile,outFile,timeoutArg]=process.argv.slice(2);
if(!listFile||!outFile){console.error('usage: node _sweep_runner.cjs <list> <out.jsonl> [timeoutSec]');process.exit(2);}
const timeoutMs=(Number(timeoutArg)||90)*1000;
const files=fs.readFileSync(listFile,'utf8').split(/\r?\n/).map(s=>s.trim()).filter(s=>s&&!s.startsWith('#'));
const PW_ROOT='C:/Users/mail/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
// PIANO_PLAYWRIGHT_MODULE 供读环境变量的脚本用；NODE_PATH 供裸 require('playwright-core') 的脚本用。
const env={...process.env,PIANO_PLAYWRIGHT_MODULE:PW_ROOT+'/playwright',NODE_PATH:PW_ROOT+(process.env.NODE_PATH?';'+process.env.NODE_PATH:'')};
let pass=0,fail=0,skip=0;
const t0=Date.now();
for(let i=0;i<files.length;i++){
  const file=files[i];
  if(!fs.existsSync(file)){fs.appendFileSync(outFile,JSON.stringify({file,status:'MISSING'})+'\n');console.log(`[${i+1}/${files.length}] MISSING ${file}`);skip++;continue;}
  const r=spawnSync(process.execPath,[file],{encoding:'utf8',timeout:timeoutMs,env,cwd:process.cwd(),maxBuffer:4*1024*1024});
  const status=r.status===0?'PASS':'FAIL';
  const out=(r.stdout||'').trim(),err=(r.stderr||'').trim();
  const rec={file,status,code:r.status,timedOut:!!r.error&&r.error.code==='ETIMEDOUT',out:out.slice(-900),err:err.slice(-900)};
  fs.appendFileSync(outFile,JSON.stringify(rec)+'\n');
  if(status==='PASS')pass++;else fail++;
  console.log(`[${i+1}/${files.length}] ${status}${rec.timedOut?' (TIMEOUT)':''} ${file}  ${out.split('\n').slice(-1)[0]?.slice(0,90)||''}`);
}
console.log(`\n==== SWEEP DONE ==== PASS=${pass} FAIL=${fail} SKIP=${skip}  elapsed=${((Date.now()-t0)/1000).toFixed(0)}s`);
