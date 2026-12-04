'use strict';

const csvCell = value => {
  const text = value == null ? '' : String(value);
  // Spreadsheet formula injection protection for user-controlled values.
  const safe = /^[\s]*[=+@\-]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
};
const csv = rows => rows.map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
const dateOK = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;

function reportsModule(db, { auth, send, httpErr, audit }) {
  function sendCsv(res, filename, rows) {
    const body = csv(rows);
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Length': Buffer.byteLength(body),
    });
    res.end(body);
  }
  function filters(url) {
    const from = url.searchParams.get('from') || '';
    const to = url.searchParams.get('to') || '';
    if ((from && !dateOK(from)) || (to && !dateOK(to)) || (from && to && from > to)) throw httpErr(400, 'Use a valid date range (YYYY-MM-DD)');
    return { from, to };
  }
  async function handle(req, res, pathname, ip) {
    if (req.method !== 'GET' || !pathname.startsWith('/api/reports/')) return false;
    const u = auth(req);
    if (!['admin', 'teacher'].includes(u.role)) throw httpErr(403, 'Not allowed');
    const url = new URL(req.url, 'http://localhost');
    const { from, to } = filters(url);
    const range = (column, start, end) => ({ sql: `${start ? ` AND ${column} >= ?` : ''}${end ? ` AND ${column} <= ?` : ''}`, args: [...(start ? [start] : []), ...(end ? [end] : [])] });
    const teacherFilter = u.role === 'teacher' ? ' AND c.teacher_id=?' : '';
    const teacherArgs = u.role === 'teacher' ? [u.id] : [];

    if (pathname === '/api/reports/academic-summary') {
      if (u.role !== 'admin') throw httpErr(403, 'Institution-wide summary is admin-only');
      const attendance = db.prepare(`SELECT COUNT(*) total, SUM(CASE WHEN status IN ('present','late') THEN 1 ELSE 0 END) attended, SUM(CASE WHEN status='absent' THEN 1 ELSE 0 END) absent FROM attendance WHERE (?='' OR session_date>=?) AND (?='' OR session_date<=?)`).get(from, from, to, to);
      const grades = db.prepare(`SELECT COUNT(*) records, ROUND(AVG(100.0*marks/max_marks),2) averagePercent, SUM(CASE WHEN published=1 THEN 1 ELSE 0 END) published FROM grade_records WHERE (?='' OR date(created_at)>=?) AND (?='' OR date(created_at)<=?)`).get(from, from, to, to);
      const classes = db.prepare('SELECT COUNT(*) n FROM classes').get().n;
      const students = db.prepare("SELECT COUNT(*) n FROM users WHERE role='student' AND disabled=0").get().n;
      send(res, 200, { summary: { students, classes, attendanceRecords: attendance.total || 0, attendancePercent: attendance.total ? Math.round(attendance.attended * 1000 / attendance.total) / 10 : null, absentRecords: attendance.absent || 0, gradeRecords: grades.records || 0, publishedGradeRecords: grades.published || 0, averageGradePercent: grades.averagePercent == null ? null : Number(grades.averagePercent) }, range: { from: from || null, to: to || null } });
      return true;
    }
    if (pathname === '/api/reports/grades.csv') {
      const r = range('date(g.created_at)', from, to);
      const rows = db.prepare('SELECT s.username,s.name,co.code,co.title course_title,c.section,g.category,g.title assessment_title,g.marks,g.max_marks,g.published,g.created_at FROM grade_records g JOIN users s ON s.id=g.student_id JOIN classes c ON c.id=g.class_id JOIN courses co ON co.id=c.course_id WHERE 1=1' + teacherFilter + r.sql + ' ORDER BY g.created_at DESC LIMIT 10000').all(...teacherArgs, ...r.args);
      audit(u.username, 'export_grade_report', `${rows.length} rows`, ip);
      sendCsv(res, 'bce-grade-report.csv', [['Student username','Student name','Course code','Course title','Section','Category','Assessment','Marks','Maximum marks','Published','Recorded at'], ...rows.map(x => [x.username,x.name,x.code,x.course_title,x.section,x.category,x.assessment_title,x.marks,x.max_marks,x.published ? 'Yes' : 'No',x.created_at])]);
      return true;
    }
    if (pathname === '/api/reports/attendance.csv') {
      const r = range('a.session_date', from, to);
      const rows = db.prepare('SELECT s.username,s.name,co.code,co.title course_title,c.section,a.session_date,a.status FROM attendance a JOIN users s ON s.id=a.student_id JOIN classes c ON c.id=a.class_id JOIN courses co ON co.id=c.course_id WHERE 1=1' + teacherFilter + r.sql + ' ORDER BY a.session_date DESC LIMIT 20000').all(...teacherArgs, ...r.args);
      audit(u.username, 'export_attendance_report', `${rows.length} rows`, ip);
      sendCsv(res, 'bce-attendance-report.csv', [['Student username','Student name','Course code','Course title','Section','Session date','Status'], ...rows.map(x => [x.username,x.name,x.code,x.course_title,x.section,x.session_date,x.status])]);
      return true;
    }
    return false;
  }
  return { handle };
}
module.exports = { reportsModule, csvCell };
