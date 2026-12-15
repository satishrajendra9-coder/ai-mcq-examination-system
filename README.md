# AI-Powered MCQ Examination System

A full-stack starter project for scheduled MCQ examinations with email OTP login, AI-assisted question generation, webcam proctoring, full-screen monitoring, server-authoritative timing, auto-submission, results, and CSV/XLSX export.

## Stack
- Frontend: React, TypeScript, Vite
- Backend: Node.js, Express, TypeScript
- Database: PostgreSQL
- Authentication: email OTP + JWT; bcrypt admin passwords
- AI: OpenAI-compatible Chat Completions API
- Proctoring: browser webcam, periodic evidence snapshots, full-screen exit and camera-stop events

## Important proctoring limitations
A browser app cannot reliably detect every operating-system app switch, external device, remote assistance, or all forms of cheating. Webcam snapshots and browser events are evidence signals, not proof of misconduct. Face-count / gaze analysis is not enabled by default in this starter. Obtain informed consent, publish retention rules, restrict evidence access, and test false-positive behavior before using this for high-stakes exams. A managed kiosk browser or dedicated secure-exam client is needed for stronger lockdown.

## Requirements
- Node.js 20+
- PostgreSQL 14+
- SMTP account (optional in development; OTP is printed to backend console if SMTP is not configured)
- OpenAI-compatible API key (optional; manual question creation still works)

## Setup

### 1. Database
Create a database:
```sql
CREATE DATABASE ai_mcq_exam;
```
Run `database/schema.sql` against it:
```bash
psql -U postgres -d ai_mcq_exam -f database/schema.sql
```

### 2. Backend
```bash
cd backend
cp .env.example .env
# Edit DATABASE_URL, JWT_SECRET, SMTP and AI settings
npm install
npm run create-admin -- --email admin@example.com --password ChangeMe123! --name "System Admin"
npm run dev
```
Backend runs on `http://localhost:4000`.

### 3. Frontend
In another terminal:
```bash
cd frontend
cp .env.example .env
npm install
npm run dev
```
Open `http://localhost:5173`.

## First login
Use the admin email/password created by `npm run create-admin`. Student login is OTP-based: enter name, roll number, course, passing year, section, and email. For real deployments, validate student records against an institutional roster rather than allowing open self-registration.

## Core workflow
1. Admin creates an exam, schedule, duration, eligibility filters and proctoring policy.
2. Admin creates questions manually or uses the AI question generator, reviews them, and attaches them to an exam.
3. Student requests OTP and verifies it.
4. Student selects an available exam, grants camera permission, reads instructions, enters full screen, and starts.
5. Answers autosave to the backend. The backend enforces the deadline.
6. Full-screen exit / camera stream stop can be configured to auto-submit. Backend time expiry also auto-submits.
7. Admin reviews results and exports CSV or XLSX.

## Production checklist
- Use HTTPS; camera access requires a secure context (localhost is allowed for development).
- Set strong random JWT and OTP secrets.
- Configure SMTP and an institutional student roster / eligibility policy.
- Restrict CORS to the real frontend domain.
- Add backups, monitoring, rate limiting at the edge, and database migrations.
- Store evidence in private object storage in production; this starter stores evidence metadata and base64 snapshots in PostgreSQL for demonstration only.
- Add consent, privacy notice, retention/deletion workflow, accessibility review, and security testing.
- Do not rely on client-side proctoring events as the sole basis for disciplinary action.

## API overview
- `POST /api/auth/admin/login`
- `POST /api/auth/student/request-otp`
- `POST /api/auth/student/verify-otp`
- `GET /api/admin/exams`
- `POST /api/admin/exams`
- `POST /api/admin/exams/:id/questions`
- `POST /api/admin/ai/generate`
- `GET /api/student/exams`
- `POST /api/student/exams/:id/start`
- `PUT /api/student/sessions/:id/answers`
- `POST /api/student/sessions/:id/violations`
- `POST /api/student/sessions/:id/evidence`
- `POST /api/student/sessions/:id/submit`
- `GET /api/admin/results`
- `GET /api/admin/results/export?examId=<uuid>&format=csv|xlsx`

See `backend/src/server.ts` for request schemas and implementation.

## Current scope
This is a runnable baseline, not a certified secure-exam product. It includes the end-to-end core workflow and extension points. Validate it in a staging environment before conducting a real examination.
