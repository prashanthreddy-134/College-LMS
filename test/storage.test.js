'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const {presignGet}=require('../src/storage');
test('presigned object downloads reject traversal keys and insecure endpoints',()=>{
  const cfg={endpoint:'https://account.r2.cloudflarestorage.com',bucket:'private-bucket',accessKey:'access',secretKey:'secret',region:'auto'};
  assert.throws(()=>presignGet('../private.db',cfg));
  assert.throws(()=>presignGet('course/../private.db',cfg));
  assert.throws(()=>presignGet('course/file.pdf',{...cfg,endpoint:'http://insecure.example'}));
  assert.throws(()=>presignGet('course/file.pdf',{...cfg,endpoint:'https://user:pass@example.com'}));
});
