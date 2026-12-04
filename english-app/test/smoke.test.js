const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const http = require('node:http');

const root = path.join(__dirname, '..');
function request(port, route, { method='GET', headers={}, body }={}) {
  return new Promise((resolve,reject) => {
    const data=body===undefined?null:Buffer.from(JSON.stringify(body));
    const req=http.request({hostname:'127.0.0.1',port,path:route,method,headers:{...(data?{'content-type':'application/json','content-length':data.length}:{}),...headers}},res=>{
      let text='';res.setEncoding('utf8');res.on('data',chunk=>text+=chunk);res.on('end',()=>{let json;try{json=JSON.parse(text)}catch(_){}resolve({status:res.statusCode,body:json});});
    });req.on('error',reject);if(data)req.write(data);req.end();
  });
}

test('account, lesson, spaced review, protected admin and persistence smoke test', async t => {
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'learn-english-'));
  const port=Number(process.env.TEST_PORT)||3100+Math.floor(Math.random()*1000);
  const dbFile=path.join(temp,'state.db');
  const child=spawn(process.execPath,['server.js'],{cwd:root,env:{...process.env,NODE_ENV:'test',PORT:String(port),DB_FILE:dbFile,JWT_SECRET:'test-secret-with-more-than-thirty-two-characters',ADMIN_KEY:'test-admin-key-long-enough'},stdio:['ignore','pipe','pipe']});
  let logs='';child.stdout.on('data',x=>logs+=x);child.stderr.on('data',x=>logs+=x);
  t.after(()=>{child.kill('SIGTERM');fs.rmSync(temp,{recursive:true,force:true});});
  let healthy=false;
  for(let i=0;i<50;i++) { try { if((await request(port,'/api/health')).status===200){healthy=true;break;} } catch(_){} await new Promise(r=>setTimeout(r,100)); }
  assert.equal(healthy,true,logs);
  const email=`test-${Date.now()}@example.test`;
  const register=await request(port,'/api/register',{method:'POST',body:{email,password:'safe-password-123',name:'Test',level:'A1',dailyGoal:5}});
  assert.equal(register.status,201);
  const token=register.body.token;
  const auth={authorization:`Bearer ${token}`};
  const course=await request(port,'/api/course',{headers:auth});
  assert.ok(course.body.topics.home.w.length>0);
  const wordId=course.body.topics.home.w[0][7];
  const review=await request(port,`/api/reviews/${wordId}`,{method:'POST',headers:auth,body:{correct:false}});
  assert.equal(review.status,200);
  assert.equal(review.body.intervalDays,0);
  const lesson=await request(port,'/api/lessons/home/complete',{method:'POST',headers:auth,body:{score:90,attemptId:'test-attempt'}});
  assert.equal(lesson.status,200);
  assert.ok(lesson.body.gained>0);
  assert.equal((await request(port,'/api/admin/topics')).status,403);
  const added=await request(port,'/api/admin/topics',{method:'POST',headers:{'x-admin-key':'test-admin-key-long-enough'},body:{key:'test-topic',title:'Test topic',level:'A1',words:[['test','اختبار','','📝','This is a test','هذا اختبار']]}});
  assert.equal(added.status,201);
  const login=await request(port,'/api/login',{method:'POST',body:{email,password:'safe-password-123'}});
  assert.equal(login.status,200);
  child.kill('SIGTERM');
  await new Promise(resolve=>child.once('exit',resolve));
  const restarted=spawn(process.execPath,['server.js'],{cwd:root,env:{...process.env,NODE_ENV:'test',PORT:String(port),DB_FILE:dbFile,JWT_SECRET:'test-secret-with-more-than-thirty-two-characters',ADMIN_KEY:'test-admin-key-long-enough'},stdio:['ignore','pipe','pipe']});
  t.after(()=>restarted.kill('SIGTERM'));
  let ready=false;for(let i=0;i<50;i++){try{if((await request(port,'/api/health')).status===200){ready=true;break;}}catch(_){}await new Promise(r=>setTimeout(r,100));}
  assert.equal(ready,true);
  const afterRestart=await request(port,'/api/course',{headers:auth});
  assert.ok(afterRestart.body.topics['test-topic']);
});
