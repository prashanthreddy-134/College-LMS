'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {generateVapidKeys,validateVapidKeys,vapidToken,encryptPayload,sendWebPush}=require('../src/web_push');

test('VAPID key generation produces a matching P-256 key pair and rejects mismatches',()=>{
  const keys=generateVapidKeys();
  assert.equal(Buffer.from(keys.privateKey,'base64url').length,32);
  assert.equal(validateVapidKeys(keys.publicKey,keys.privateKey),true);
  const other=generateVapidKeys();
  assert.equal(validateVapidKeys(keys.publicKey,other.privateKey),false);
});

test('VAPID JWT is ES256 signed for the exact push-service origin',()=>{
  const keys=generateVapidKeys();
  const endpoint='https://fcm.googleapis.com/fcm/send/example';
  const token=vapidToken(endpoint,keys.publicKey,keys.privateKey,'mailto:security@example.edu',1000);
  const [head,body,sig]=token.split('.');
  const claims=JSON.parse(Buffer.from(body,'base64url').toString());
  assert.equal(claims.aud,'https://fcm.googleapis.com');
  assert.equal(claims.exp,1000+12*60*60);
  assert.equal(claims.sub,'mailto:security@example.edu');
  const pub=Buffer.from(keys.publicKey,'base64url');
  const publicJwk={kty:'EC',crv:'P-256',x:pub.subarray(1,33).toString('base64url'),y:pub.subarray(33,65).toString('base64url')};
  assert.equal(crypto.verify('sha256',Buffer.from(`${head}.${body}`),{key:crypto.createPublicKey({key:publicJwk,format:'jwk'}),dsaEncoding:'ieee-p1363'},Buffer.from(sig,'base64url')),true);
  assert.throws(()=>vapidToken('https://127.0.0.1/admin',keys.publicKey,keys.privateKey,'mailto:security@example.edu'),/Unsupported/);
});

test('Web Push encrypts payload into an aes128gcm record and posts only to allowed push endpoints',async()=>{
  const keys=generateVapidKeys(),client=crypto.createECDH('prime256v1');client.generateKeys();
  const subscription={endpoint:'https://fcm.googleapis.com/fcm/send/example',keys:{p256dh:client.getPublicKey().toString('base64url'),auth:crypto.randomBytes(16).toString('base64url')}};
  const encrypted=encryptPayload(subscription,Buffer.from('{"body":"generic"}'));
  assert.equal(encrypted[20],65);assert.equal(encrypted.readUInt32BE(16),4096);assert.ok(encrypted.length>100);
  // Independently derive the RFC 8291 content key as the browser would and decrypt the record.
  const hmac=(key,data)=>crypto.createHmac('sha256',key).update(data).digest();
  const expand=(prk,info,len)=>{let prev=Buffer.alloc(0),out=Buffer.alloc(0),i=1;while(out.length<len){prev=hmac(prk,Buffer.concat([prev,info,Buffer.from([i++])]));out=Buffer.concat([out,prev]);}return out.subarray(0,len);};
  const salt=encrypted.subarray(0,16),serverPublic=encrypted.subarray(21,86),shared=client.computeSecret(serverPublic),auth=Buffer.from(subscription.keys.auth,'base64url'),clientPublic=Buffer.from(subscription.keys.p256dh,'base64url');
  const ikm=expand(hmac(auth,shared),Buffer.concat([Buffer.from('WebPush: info\0'),clientPublic,serverPublic]),32),prk=hmac(salt,ikm);
  const cek=expand(prk,Buffer.from('Content-Encoding: aes128gcm\0'),16),nonce=expand(prk,Buffer.from('Content-Encoding: nonce\0'),12);
  const decipher=crypto.createDecipheriv('aes-128-gcm',cek,nonce);decipher.setAuthTag(encrypted.subarray(-16));
  const clear=Buffer.concat([decipher.update(encrypted.subarray(86,-16)),decipher.final()]);
  assert.equal(clear.subarray(0,-1).toString(),' {\"body\":\"generic\"}'.trim());assert.equal(clear.at(-1),2);
  let request;
  const response=await sendWebPush(subscription,'{"body":"generic"}',{...keys,subject:'mailto:security@example.edu',fetchImpl:async(url,options)=>{request={url,options};return{ok:true,status:201};}});
  assert.equal(response.status,201);assert.equal(request.url,subscription.endpoint);assert.equal(request.options.redirect,'error');
  assert.match(request.options.headers.Authorization,/^vapid t=/);assert.equal(request.options.headers['Content-Encoding'],'aes128gcm');
  assert.ok(Buffer.isBuffer(request.options.body));
});
