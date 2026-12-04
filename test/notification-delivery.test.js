'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {openDb}=require('../src/db');
const {hashPassword}=require('../src/security');
const {dispatchPendingPush}=require('../src/notification_delivery');
function setup(){
  const db=openDb(':memory:');
  db.prepare("INSERT INTO users(username,name,role,pw_hash,must_change) VALUES('pushstudent','Push Student','student',?,0)").run(hashPassword('Fresh-Pass-123'));
  const id=db.prepare("SELECT id FROM users WHERE username='pushstudent'").get().id;
  db.prepare('INSERT INTO student_notification_preferences(student_id,web_push) VALUES(?,1)').run(id);
  const client=crypto.createECDH('prime256v1');client.generateKeys();
  const endpoint='https://fcm.googleapis.com/fcm/send/test-endpoint';
  db.prepare('INSERT INTO student_web_push_subscriptions(student_id,endpoint,p256dh,auth_secret) VALUES(?,?,?,?)').run(id,endpoint,client.getPublicKey().toString('base64url'),crypto.randomBytes(16).toString('base64url'));
  return{db,id,endpoint};
}

test('notification creation queues generic push and dispatcher sends without private notification content',async()=>{
  const {db,id}=setup();
  db.prepare("INSERT INTO notifications(user_id,title,body,kind) VALUES(?,?,?,'grade')").run(id,'Private grade title','Marks: 98/100');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM notification_push_queue').get().n,1);
  let sent;
  const result=await dispatchPendingPush(db,{publicKey:'public',privateKey:'private',subject:'mailto:it@example.edu',sendPushImpl:async(sub,payload)=>{sent={sub,payload};return{ok:true,status:201};}});
  assert.deepEqual({sent:result.sent,failed:result.failed,processed:result.processed},{sent:1,failed:0,processed:1});
  assert.equal(db.prepare("SELECT status FROM notification_push_queue").get().status,'sent');
  assert.doesNotMatch(sent.payload,/98|Private grade/);
  db.close();
});

test('expired push endpoints are removed and disable preference when no subscriptions remain',async()=>{
  const {db,id}=setup();
  db.prepare("INSERT INTO notifications(user_id,title,body,kind) VALUES(?,?,?,'announcement')").run(id,'Announcement','Private content');
  const result=await dispatchPendingPush(db,{publicKey:'public',privateKey:'private',subject:'mailto:it@example.edu',sendPushImpl:async()=>({ok:false,status:410})});
  assert.equal(result.failed,1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM student_web_push_subscriptions WHERE student_id=?').get(id).n,0);
  assert.equal(db.prepare('SELECT web_push FROM student_notification_preferences WHERE student_id=?').get(id).web_push,0);
  assert.equal(db.prepare("SELECT last_error_code FROM notification_push_queue").get().last_error_code,'subscription_expired');
  db.close();
});

test('push dispatcher fails closed when VAPID credentials are absent',async()=>{
  const {db}=setup();
  assert.deepEqual(await dispatchPendingPush(db,{publicKey:'',privateKey:'',subject:''}),{skipped:true,reason:'vapid_not_configured',sent:0,failed:0});
  db.close();
});
