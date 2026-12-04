import React from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';

function App() {
  return <main className="shell">
    <header className="topbar"><div className="brand-mark">BC</div><div><strong>Brindavan College</strong><span>Academic Management Platform</span></div><span className="environment">MIGRATION BUILD</span></header>
    <section className="hero"><p className="eyebrow">ONE COLLEGE · THREE CONNECTED PORTALS</p><h1>Learning, teaching and administration in one secure place.</h1><p className="intro">The new React interface is being built alongside the verified v1.21.0 system. Portal access will be enabled only after authentication, permissions and data migration are verified.</p><div className="status"><i /> Migration foundation initialized</div></section>
    <section className="portals" aria-label="Platform portals"><article><span>01</span><h2>Student portal</h2><p>Courses, attendance, assignments, exams, results and AI study support.</p><b>Coming after identity and API migration</b></article><article><span>02</span><h2>Teacher portal</h2><p>Classes, attendance, assessments, grading and AI teaching support.</p><b>Coming after identity and API migration</b></article><article><span>03</span><h2>Admin portal</h2><p>Academic operations, user management, reports, approvals and audit.</p><b>Coming after identity and API migration</b></article></section>
    <footer>Brindavan College LMS · New frontend foundation · Not yet connected to production data</footer>
  </main>;
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);
