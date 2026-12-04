'use strict';
const crypto=require('node:crypto');
function createRealtimeHub(){
  const clients=new Set();
  function publishClass(classId,event,data={}){for(const client of clients){if(client.classId!==classId)continue;try{client.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);}catch{clearInterval(client.heartbeat);clearTimeout(client.maxAge);clients.delete(client);}}}
  function activeUserIds(classId){return [...new Set([...clients].filter(c=>c.classId===classId).map(c=>c.userId))];}
  function publish({classId,recipientIds,event,data}){
    const allowed=new Set(recipientIds||[]);const payload=JSON.stringify(data);
    for(const client of clients){if(client.classId!==classId||!allowed.has(client.userId))continue;try{client.res.write(`event: ${event}\ndata: ${payload}\n\n`);}catch{clearInterval(client.heartbeat);clearTimeout(client.maxAge);clients.delete(client);}}
  }
  function subscribe(req,res,userId,classId,expiresAt){
    if(clients.size>=500||[...clients].filter(c=>c.userId===userId).length>=3)return false;
    res.writeHead(200,{
      'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store, no-transform',
      'Connection':'keep-alive','X-Accel-Buffering':'no','X-Content-Type-Options':'nosniff',
      'Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'",
    });
    if(typeof res.flushHeaders==='function')res.flushHeaders();
    const client={userId,classId,res,heartbeat:null,maxAge:null};clients.add(client);
    res.write(`event: ready\ndata: ${JSON.stringify({classId})}\n\n`);
    publishClass(classId,'presence.changed');
    const heartbeat=setInterval(()=>{try{res.write(': heartbeat\n\n');}catch{clearInterval(heartbeat);clearTimeout(client.maxAge);clients.delete(client);publishClass(classId,'presence.changed');}},25000);client.heartbeat=heartbeat;heartbeat.unref?.();
    const remaining=Math.max(0,Math.min(30*60*1000,Number(expiresAt)-Date.now()));client.maxAge=setTimeout(()=>{clearInterval(heartbeat);const removed=clients.delete(client);if(removed)publishClass(classId,'presence.changed');try{res.end();}catch{}},remaining);client.maxAge.unref?.();
    res.on('close',()=>{clearInterval(heartbeat);clearTimeout(client.maxAge);const removed=clients.delete(client);if(removed)publishClass(classId,'presence.changed');});
    return true;
  }
  function closeUser(userId){const affected=new Set();for(const client of clients){if(client.userId!==userId)continue;affected.add(client.classId);clearInterval(client.heartbeat);clearTimeout(client.maxAge);clients.delete(client);try{client.res.end();}catch{}}for(const id of affected)publishClass(id,'presence.changed');}
  return {publish,publishClass,activeUserIds,subscribe,closeUser,clientCount:()=>clients.size};
}
function realtimeModule(db,{auth,hub,httpErr,send}){
  const cls=db.prepare('SELECT id,teacher_id FROM classes WHERE id=?');
  const enrolled=db.prepare('SELECT 1 FROM enrolments WHERE class_id=? AND student_id=?');
  async function handle(req,res,p){
    const presence=/^\/api\/realtime\/classes\/(\d{1,9})\/presence$/.exec(p);
    if(req.method==='GET'&&presence){
      const u=auth(req),classId=Number(presence[1]),row=cls.get(classId);
      if(!row)throw httpErr(404,'Class not found');
      const allowed=u.role==='admin'||(u.role==='teacher'&&row.teacher_id===u.id)||(u.role==='student'&&!!enrolled.get(classId,u.id));
      if(!allowed)throw httpErr(404,'Class not found');
      let ids=hub.activeUserIds(classId);
      if(u.role==='student')ids=ids.filter(id=>id===row.teacher_id);
      else if(u.role==='teacher')ids=ids.filter(id=>id===row.teacher_id||!!enrolled.get(classId,id));
      if(!ids.length){send(res,200,{online:[]});return true;}
      const userById=db.prepare('SELECT id,name,role FROM users WHERE id=? AND disabled=0');
      const online=ids.map(id=>userById.get(id)).filter(Boolean).sort((a,b)=>a.role.localeCompare(b.role)||a.name.localeCompare(b.name));
      send(res,200,{online});return true;
    }
    if(req.method!=='GET')return false;
    const match=/^\/api\/realtime\/classes\/(\d{1,9})\/stream$/.exec(p);if(!match)return false;
    const u=auth(req),classId=Number(match[1]),row=cls.get(classId);
    if(!row)throw httpErr(404,'Class not found');
    const token=/(?:^|;\s*)bce_sid=([A-Za-z0-9_-]{43})(?:;|$)/.exec(req.headers.cookie||'');
    if(!token)throw httpErr(401,'Sign in required');
    const tokenHash=crypto.createHash('sha256').update(token[1]).digest('hex');
    const session=db.prepare('SELECT expires_at FROM sessions WHERE token_hash=? AND user_id=?').get(tokenHash,u.id);
    if(!session||session.expires_at<=Date.now())throw httpErr(401,'Session expired');
    const allowed=u.role==='admin'||(u.role==='teacher'&&row.teacher_id===u.id)||(u.role==='student'&&!!enrolled.get(classId,u.id));
    if(!allowed)throw httpErr(404,'Class not found');
    if(!hub.subscribe(req,res,u.id,classId,session.expires_at))throw httpErr(429,'Live connection limit reached. Close another class discussion and retry.');return true;
  }
  return {handle};
}
module.exports={createRealtimeHub,realtimeModule};
