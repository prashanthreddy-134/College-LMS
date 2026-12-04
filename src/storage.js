'use strict';
const crypto=require('node:crypto');
const hmac=(key,value,encoding)=>crypto.createHmac('sha256',key).update(value,'utf8').digest(encoding);
const sha=value=>crypto.createHash('sha256').update(value,'utf8').digest('hex');
const enc=v=>encodeURIComponent(v).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
function signingContext(objectKey,{endpoint=process.env.STORAGE_ENDPOINT||'',bucket=process.env.STORAGE_BUCKET||'',accessKey=process.env.STORAGE_ACCESS_KEY_ID||'',secretKey=process.env.STORAGE_SECRET_ACCESS_KEY||'',region=process.env.STORAGE_REGION||'auto',expires=60,now=new Date()}={}) {
  if(!endpoint||!bucket||!accessKey||!secretKey) return null;
  if(typeof objectKey!=='string'||!objectKey||objectKey.startsWith('/')||objectKey.split('/').some(p=>!p||p==='.'||p==='..')) throw new Error('Invalid private object key');
  const base=new URL(endpoint);if(base.protocol!=='https:'||base.username||base.password||base.search||base.hash)throw new Error('Object storage endpoint must be a clean HTTPS origin');
  if(!Number.isInteger(expires)||expires<1||expires>3600)throw new Error('Presigned URL expiry must be between 1 and 3600 seconds');
  const host=base.host,path=`${base.pathname.replace(/\/$/,'')}/${enc(bucket)}/${objectKey.split('/').map(enc).join('/')}`;
  const date=now.toISOString().replace(/[:-]|\.\d{3}/g,'');const day=date.slice(0,8),scope=`${day}/${region}/s3/aws4_request`;
  const params={ 'X-Amz-Algorithm':'AWS4-HMAC-SHA256','X-Amz-Credential':`${accessKey}/${scope}`,'X-Amz-Date':date,'X-Amz-Expires':String(expires),'X-Amz-SignedHeaders':'host' };
  const canonicalQuery=Object.keys(params).sort().map(k=>`${enc(k)}=${enc(params[k])}`).join('&');
  return {base,host,path,date,day,scope,canonicalQuery,secretKey};
}
function presignMethod(method,objectKey,options={}) {
  const c=signingContext(objectKey,options);if(!c)return null;
  const canonicalRequest=`${method}\n${c.path}\n${c.canonicalQuery}\nhost:${c.host}\n\nhost\nUNSIGNED-PAYLOAD`;
  const stringToSign=`AWS4-HMAC-SHA256\n${c.date}\n${c.scope}\n${sha(canonicalRequest)}`;
  const kDate=hmac('AWS4'+c.secretKey,c.day),kRegion=hmac(kDate,options.region||process.env.STORAGE_REGION||'auto'),kService=hmac(kRegion,'s3'),kSigning=hmac(kService,'aws4_request');
  const signature=hmac(kSigning,stringToSign,'hex');
  return `${c.base.protocol}//${c.host}${c.path}?${c.canonicalQuery}&X-Amz-Signature=${signature}`;
}
function presignGet(objectKey,options={}) { return presignMethod('GET',objectKey,{...options,expires:options.expires??60}); }
function presignPut(objectKey,options={}) { return presignMethod('PUT',objectKey,{...options,expires:options.expires??300}); }
function presignHead(objectKey,options={}) { return presignMethod('HEAD',objectKey,{...options,expires:options.expires??60}); }
function presignDelete(objectKey,options={}) { return presignMethod('DELETE',objectKey,{...options,expires:options.expires??60}); }
module.exports={presignGet,presignPut,presignHead,presignDelete};
