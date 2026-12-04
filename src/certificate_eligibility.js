'use strict';
const CERTIFICATE_TYPES=Object.freeze(['bonafide','course-completion','participation','achievement','other']);
function evaluateCertificateEligibility(db,studentId,type){
  const row=db.prepare('SELECT policy_json,active,version FROM certificate_eligibility_policy WHERE id=1').get();
  if(!row||row.active!==1)return{configured:false,eligible:null,reason:'No active college-approved eligibility policy; administrator manual review is required.'};
  const policy=JSON.parse(row.policy_json);if(!policy.appliesTo.includes(type))return{configured:false,eligible:null,reason:'This certificate type is outside the configured policy; administrator manual review is required.'};
  const criteria=[];let attendancePercent=null,gradePercent=null,modulePercent=null;
  if(policy.minimumAttendancePercent!==null){const a=db.prepare("SELECT COUNT(*) total,SUM(CASE WHEN status IN ('present','late') THEN 1 ELSE 0 END) attended FROM attendance WHERE student_id=?").get(studentId);attendancePercent=a.total?Math.round(a.attended/a.total*1000)/10:null;criteria.push({name:'attendance',required:policy.minimumAttendancePercent,actual:attendancePercent,passed:attendancePercent!==null&&attendancePercent>=policy.minimumAttendancePercent});}
  if(policy.minimumPublishedGradePercent!==null){const g=db.prepare('SELECT SUM(marks) marks,SUM(max_marks) maxMarks FROM grade_records WHERE student_id=? AND published=1').get(studentId);gradePercent=g.maxMarks?Math.round(g.marks/g.maxMarks*1000)/10:null;criteria.push({name:'published_grade_average',required:policy.minimumPublishedGradePercent,actual:gradePercent,passed:gradePercent!==null&&gradePercent>=policy.minimumPublishedGradePercent});}
  if(policy.requireAllModulesComplete){const m=db.prepare(`SELECT COUNT(*) total,SUM(CASE WHEN mp.module_id IS NOT NULL THEN 1 ELSE 0 END) done FROM modules m JOIN enrolments e ON e.class_id=m.class_id LEFT JOIN module_progress mp ON mp.module_id=m.id AND mp.student_id=e.student_id WHERE e.student_id=?`).get(studentId);modulePercent=m.total?Math.round(m.done/m.total*1000)/10:null;criteria.push({name:'all_modules_complete',required:100,actual:modulePercent,passed:m.total>0&&m.done===m.total});}
  return{configured:true,eligible:criteria.every(c=>c.passed),policyVersion:row.version,metrics:{attendancePercent,gradePercent,modulePercent},criteria};
}
module.exports={CERTIFICATE_TYPES,evaluateCertificateEligibility};
