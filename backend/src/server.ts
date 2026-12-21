
import 'dotenv/config';
import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmetModule from 'helmet';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import nodemailer from 'nodemailer';
import crypto from 'node:crypto';
import { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import OpenAIModule from 'openai';
import * as XLSX from 'xlsx';

const helmet: any =
  (helmetModule as any).default ?? helmetModule;

const OpenAI: any =
  (OpenAIModule as any).default ?? OpenAIModule;

const app = express();
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const PORT = Number(process.env.PORT || 4000);
const JWT_SECRET = process.env.JWT_SECRET || 'development-only-change-me';
const OTP_SECRET = process.env.OTP_SECRET || JWT_SECRET;

app.use(helmet());
app.use(cors({
  origin: process.env.FRONTEND_ORIGIN || 'http://localhost:5173'
}));
app.use(express.json({ limit: '8mb' }));

type AuthRequest = Request & {
  user?: {
    id: string;
    role: 'admin' | 'student';
    email: string;
  };
};

function auth(role?: 'admin' | 'student') {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      const payload = jwt.verify(token, JWT_SECRET) as any;

      if (role && payload.role !== role) {
        return res.status(403).json({ error: 'Forbidden' });
      }

      req.user = {
        id: payload.id,
        role: payload.role,
        email: payload.email
      };

      next();
    } catch {
      return res.status(401).json({
        error: 'Authentication required'
      });
    }
  };
}

const asyncRoute = (
  fn: (req: AuthRequest, res: Response) => Promise<unknown>
) =>
  (req: Request, res: Response, next: NextFunction) =>
    Promise.resolve(fn(req as AuthRequest, res)).catch(next);

function otpDigest(otp: string) {
  return crypto
    .createHmac('sha256', OTP_SECRET)
    .update(otp)
    .digest('hex');
}

// =====================================================
// NORMALIZATION HELPERS
// =====================================================

function normalizeRollNumber(value: string): string {
  return value.trim().toUpperCase();
}

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

// =====================================================
// SMTP CONFIGURATION AND OTP EMAIL
// =====================================================

const smtpConfigured = Boolean(
  process.env.SMTP_HOST?.trim() &&
  process.env.SMTP_PORT?.trim() &&
  process.env.SMTP_USER?.trim() &&
  process.env.SMTP_PASS?.trim()
);

const smtpPort = Number(process.env.SMTP_PORT || 587);

const mailTransporter = smtpConfigured
  ? nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: smtpPort,
      secure: smtpPort === 465,
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS
      },
      connectionTimeout: 15000,
      greetingTimeout: 15000,
      socketTimeout: 20000
    })
  : null;

async function sendOtp(email: string, otp: string): Promise<void> {
  if (!mailTransporter) {
    const error: any = new Error(
      'SMTP is not configured. Configure SMTP_HOST, SMTP_PORT, SMTP_USER and SMTP_PASS in backend .env.'
    );
    error.status = 503;
    throw error;
  }

  const from = process.env.SMTP_FROM?.trim() || process.env.SMTP_USER;

  try {
    await mailTransporter.sendMail({
      from,
      to: email,
      subject: 'Your Examination Login OTP',
      text: `Your examination login OTP is ${otp}. This OTP is valid for 5 minutes. Do not share it with anyone.`,
      html: `
        <div style="font-family:Arial,sans-serif;max-width:520px;margin:20px auto;padding:25px;border:1px solid #e5e7eb;border-radius:12px">
          <h2 style="color:#1d4ed8">Examination Login Verification</h2>
          <p>Your One-Time Password (OTP) is:</p>
          <div style="font-size:32px;font-weight:bold;letter-spacing:9px;color:#1d4ed8;padding:15px 0">
            ${otp}
          </div>
          <p>This OTP is valid for <strong>5 minutes</strong>.</p>
          <p style="color:#666">Do not share this OTP with anyone.</p>
          <hr style="border:none;border-top:1px solid #eee;margin:20px 0"/>
          <p style="font-size:12px;color:#999">AI MCQ Examination System</p>
        </div>
      `
    });

    console.log(`OTP email accepted by SMTP server for ${email}`);
  } catch (error: any) {
    console.error('SMTP email sending failed:', error?.message || error);

    const smtpError: any = new Error(
      'Unable to send OTP email. Please check the SMTP configuration or try again later.'
    );
    smtpError.status = 502;
    throw smtpError;
  }
}

// =====================================================
// HEALTH CHECK
// =====================================================

app.get('/api/health', async (_req, res) => {
  try {
    const result = await pool.query('SELECT NOW() AS database_time');

    res.json({
      status: 'ok',
      database: 'connected',
      databaseTime: result.rows[0].database_time,
      service: 'AI MCQ Examination API'
    });
  } catch (error: any) {
    console.error('Database health check failed:', error);

    res.status(503).json({
      status: 'error',
      database: 'disconnected',
      message: 'Unable to connect to PostgreSQL'
    });
  }
});

// =====================================================
// ADMIN LOGIN
// =====================================================

app.post('/api/auth/admin/login', asyncRoute(async (req, res) => {
  const body = z.object({
    email: z.string().email(),
    password: z.string().min(1)
  }).parse(req.body);

  const email = normalizeEmail(body.email);

  const result = await pool.query(
    'SELECT id,name,email,password_hash FROM admins WHERE email=$1',
    [email]
  );

  const admin = result.rows[0];

  if (!admin || !(await bcrypt.compare(body.password, admin.password_hash))) {
    return res.status(401).json({
      error: 'Invalid email or password'
    });
  }

  const token = jwt.sign(
    {
      id: admin.id,
      role: 'admin',
      email: admin.email
    },
    JWT_SECRET,
    { expiresIn: '8h' }
  );

  res.json({
    token,
    user: {
      id: admin.id,
      name: admin.name,
      email: admin.email,
      role: 'admin'
    }
  });
}));

// =====================================================
// STUDENT REGISTRATION
// =====================================================

const studentRegistrationSchema = z.object({
  name: z.string().trim().min(2, 'Full name must contain at least 2 characters.'),
  rollNumber: z.string().trim().min(1, 'Roll number is required.'),
  course: z.enum([
    'BCA',
    'MCA',
    'B.Tech CSE',
    'B.Tech AI & ML',
    'Polytechnic CSE'
  ]),
  passingYear: z.coerce.number().int().min(2000).max(2100),
  section: z.enum(['A', 'B', 'C', 'None']),
  email: z.string().trim().email('Enter a valid email address.')
});

app.post('/api/auth/student/register', asyncRoute(async (req, res) => {
  const requestId = crypto.randomUUID();

  console.log(`[${requestId}] Registration request received`);

  const body = studentRegistrationSchema.parse(req.body);

  const name = body.name.trim();
  const rollNumber = normalizeRollNumber(body.rollNumber);
  const email = normalizeEmail(body.email);

  console.log(`[${requestId}] Validation successful`, {
    rollNumber,
    course: body.course,
    passingYear: body.passingYear
  });

  const client = await pool.connect();
  let transactionStarted = false;

  try {
    console.log(`[${requestId}] Starting registration transaction`);
    await client.query('BEGIN');
    transactionStarted = true;

    // Serialize registration requests for the same normalized roll number.
    // This prevents two simultaneous requests from creating duplicate accounts.
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtext($1))`,
      [`student-roll:${rollNumber}`]
    );

    const existingStudent = await client.query(
      `SELECT id
       FROM students
       WHERE UPPER(TRIM(roll_number)) = $1
       LIMIT 1`,
      [rollNumber]
    );

    if (existingStudent.rowCount) {
      await client.query('ROLLBACK');
      transactionStarted = false;

      return res.status(409).json({
        error: 'This roll number is already registered. Please contact the administrator if you need to correct your registration details.'
      });
    }

    console.log(`[${requestId}] Roll number is available; inserting student`);

    const result = await client.query(
      `INSERT INTO students
       (name,roll_number,course,passing_year,section,email)
       VALUES($1,$2,$3,$4,$5,$6)
       RETURNING id,name,roll_number,course,passing_year,section,email,created_at`,
      [name, rollNumber, body.course, body.passingYear, body.section, email]
    );

    await client.query('COMMIT');
    transactionStarted = false;

    console.log(`[${requestId}] Registration INSERT successful`);

    return res.status(201).json({
      success: true,
      message: 'Student registration completed successfully. You can now log in.',
      student: result.rows[0]
    });
  } catch (error: any) {
    if (transactionStarted) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error(`[${requestId}] Registration rollback failed`, rollbackError);
      }
    }

    console.error(`[${requestId}] Registration database error`, {
      message: error.message,
      code: error.code,
      constraint: error.constraint,
      detail: error.detail
    });

    if (error?.code === '23505') {
      return res.status(409).json({
        error: 'This roll number or email address is already registered.'
      });
    }

    throw error;
  } finally {
    client.release();
  }
}));
// =====================================================
// ADMIN: REGISTERED STUDENT MANAGEMENT
// =====================================================

app.get('/api/admin/students', auth('admin'), asyncRoute(async (_req, res) => {
  const result = await pool.query(
    `SELECT st.id, st.name, st.roll_number, st.course, st.passing_year,
            st.section, st.email, st.created_at,
            (SELECT COUNT(*)::int
             FROM examination_sessions ss
             WHERE ss.student_id=st.id) AS attempt_count
     FROM students st
     ORDER BY st.created_at DESC NULLS LAST, st.name ASC`
  );

  res.json(result.rows);
}));

app.delete('/api/admin/students/:id', auth('admin'), asyncRoute(async (req, res) => {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const student = await client.query(
      'SELECT id, email FROM students WHERE id=$1 FOR UPDATE',
      [req.params.id]
    );

    if (!student.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Student not found.' });
    }

    const attempts = await client.query(
      `SELECT COUNT(*)::int AS count
       FROM examination_sessions
       WHERE student_id=$1`,
      [req.params.id]
    );

    if (Number(attempts.rows[0]?.count || 0) > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'This student cannot be removed because an examination attempt exists for this account. Keeping the account preserves examination attempts and result records.'
      });
    }

    await client.query(
      'DELETE FROM otp_challenges WHERE LOWER(email)=LOWER($1)',
      [student.rows[0].email]
    );
    await client.query('DELETE FROM students WHERE id=$1', [req.params.id]);

    await client.query('COMMIT');
    res.json({ message: 'Student registration removed successfully.' });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}));

// =====================================================
// STUDENT OTP AUTHENTICATION
// =====================================================

// STEP 1: REQUEST OTP
// Only roll number and registered email are accepted.
// No student profile data is inserted or updated here.

app.post('/api/auth/student/request-otp', asyncRoute(async (req, res) => {
  const body = z.object({
    rollNumber: z.string().trim().min(1),
    email: z.string().trim().email()
  }).parse(req.body);

  const rollNumber = normalizeRollNumber(body.rollNumber);
  const email = normalizeEmail(body.email);

  // Verify that both details belong to the same registered student.
  const studentResult = await pool.query(
    `SELECT id,email
     FROM students
     WHERE UPPER(TRIM(roll_number))=$1
       AND LOWER(TRIM(email))=$2
     LIMIT 1`,
    [rollNumber, email]
  );

  if (!studentResult.rowCount) {
    return res.status(404).json({
      error: 'No registered student was found with this roll number and email address. Please check your details or register first.'
    });
  }

  const otp = String(crypto.randomInt(100000, 1000000));
  const otpHash = otpDigest(otp);

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Invalidate earlier active OTPs for this email.
    await client.query(
      `UPDATE otp_challenges
       SET consumed_at=NOW()
       WHERE email=$1 AND consumed_at IS NULL`,
      [email]
    );

    // Store the new OTP. Validity is 5 minutes.
    await client.query(
      `INSERT INTO otp_challenges
       (email,otp_hash,expires_at)
       VALUES($1,$2,NOW()+INTERVAL '5 minutes')`,
      [email, otpHash]
    );

    // Send OTP through SMTP.
    await sendOtp(email, otp);

    await client.query('COMMIT');

    return res.json({
      success: true,
      message: 'OTP sent successfully to your registered email address. It expires in 5 minutes.'
    });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}));

// STEP 2: VERIFY OTP
// The student must already exist in the students table.
// This route NEVER inserts or updates student records.

app.post('/api/auth/student/verify-otp', asyncRoute(async (req, res) => {
  const body = z.object({
    rollNumber: z.string().trim().min(1),
    email: z.string().trim().email(),
    otp: z.string().regex(/^\d{6}$/, 'OTP must contain exactly 6 digits.')
  }).parse(req.body);

  const rollNumber = normalizeRollNumber(body.rollNumber);
  const email = normalizeEmail(body.email);

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Find the existing student using BOTH roll number and email.
    const studentResult = await client.query(
      `SELECT id,name,roll_number,course,passing_year,section,email
       FROM students
       WHERE UPPER(TRIM(roll_number))=$1
         AND LOWER(TRIM(email))=$2
       LIMIT 1`,
      [rollNumber, email]
    );

    const student = studentResult.rows[0];

    if (!student) {
      await client.query('ROLLBACK');

      return res.status(404).json({
        error: 'Student registration not found for the supplied roll number and email address.'
      });
    }

    // Lock the latest active OTP for this email.
    const challenge = await client.query(
      `SELECT *
       FROM otp_challenges
       WHERE email=$1 AND consumed_at IS NULL
       ORDER BY created_at DESC
       LIMIT 1
       FOR UPDATE`,
      [email]
    );

    const row = challenge.rows[0];

    if (!row) {
      await client.query('ROLLBACK');

      return res.status(400).json({
        error: 'No active OTP found. Please request a new OTP.'
      });
    }

    if (new Date(row.expires_at).getTime() <= Date.now()) {
      await client.query(
        'UPDATE otp_challenges SET consumed_at=NOW() WHERE id=$1',
        [row.id]
      );

      await client.query('COMMIT');

      return res.status(400).json({
        error: 'OTP has expired. Please request a new OTP.'
      });
    }

    if (Number(row.attempts) >= 5) {
      await client.query(
        'UPDATE otp_challenges SET consumed_at=NOW() WHERE id=$1',
        [row.id]
      );

      await client.query('COMMIT');

      return res.status(400).json({
        error: 'Maximum OTP verification attempts exceeded. Please request a new OTP.'
      });
    }

    // Compare the supplied OTP with the stored HMAC digest.
    const suppliedDigest = otpDigest(body.otp);

    const storedBuffer = Buffer.from(row.otp_hash, 'hex');
    const suppliedBuffer = Buffer.from(suppliedDigest, 'hex');

    const otpMatches =
      storedBuffer.length === suppliedBuffer.length &&
      crypto.timingSafeEqual(storedBuffer, suppliedBuffer);

    if (!otpMatches) {
      await client.query(
        `UPDATE otp_challenges
         SET attempts=attempts+1
         WHERE id=$1`,
        [row.id]
      );

      await client.query('COMMIT');

      return res.status(400).json({
        error: `Invalid OTP. ${Math.max(0, 4 - Number(row.attempts))} attempt(s) remaining.`
      });
    }

    // Consume the OTP after successful verification.
    await client.query(
      'UPDATE otp_challenges SET consumed_at=NOW() WHERE id=$1',
      [row.id]
    );

    // IMPORTANT:
    // There is deliberately NO INSERT or UPDATE on the students table.
    // The authenticated student is the existing database record.
    await client.query('COMMIT');

    const token = jwt.sign(
      {
        id: student.id,
        role: 'student',
        email: student.email
      },
      JWT_SECRET,
      { expiresIn: '12h' }
    );

    return res.json({
      token,
      user: {
        ...student,
        role: 'student'
      }
    });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}));

// =====================================================
// EXAMINATION MANAGEMENT
// =====================================================

const examSchema = z.object({
  title: z.string().min(3),
  description: z.string().optional().default(''),
  course: z.string().min(1),
  passingYear: z.coerce.number().int(),
  section: z.enum(['A', 'B', 'C', 'None']).default('None'),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  durationMinutes: z.coerce.number().int().positive(),
  maxViolations: z.coerce.number().int().min(0).default(0),
  autoSubmitOnViolation: z.boolean().default(true),
  proctoringEnabled: z.boolean().default(true),
  isPublished: z.boolean().default(false)
});

app.get('/api/admin/exams', auth('admin'), asyncRoute(async (_req, res) => {
  const r = await pool.query(
    `SELECT e.*,
      (SELECT COUNT(*) FROM examination_questions q
       WHERE q.examination_id=e.id) question_count
     FROM examinations e
     ORDER BY created_at DESC`
  );

  res.json(r.rows);
}));

app.delete('/api/admin/exams/:id', auth('admin'), asyncRoute(async (req, res) => {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const exam = await client.query(
      'SELECT id FROM examinations WHERE id=$1 FOR UPDATE',
      [req.params.id]
    );

    if (!exam.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Examination not found.' });
    }

    // Remove all records belonging to this examination's student attempts.
    await client.query(
      `DELETE FROM examination_results
       WHERE session_id IN (
         SELECT id FROM examination_sessions WHERE examination_id=$1
       )`,
      [req.params.id]
    );
    await client.query(
      `DELETE FROM student_answers
       WHERE session_id IN (
         SELECT id FROM examination_sessions WHERE examination_id=$1
       )`,
      [req.params.id]
    );
    await client.query(
      `DELETE FROM proctoring_evidence
       WHERE session_id IN (
         SELECT id FROM examination_sessions WHERE examination_id=$1
       )`,
      [req.params.id]
    );
    await client.query(
      `DELETE FROM proctoring_violations
       WHERE session_id IN (
         SELECT id FROM examination_sessions WHERE examination_id=$1
       )`,
      [req.params.id]
    );
    await client.query(
      'DELETE FROM examination_sessions WHERE examination_id=$1',
      [req.params.id]
    );

    // Delete only questions belonging to this exam and not shared with another exam.
    await client.query(
      `DELETE FROM questions q
       WHERE q.id IN (
         SELECT question_id FROM examination_questions WHERE examination_id=$1
       )
       AND NOT EXISTS (
         SELECT 1 FROM examination_questions eq
         WHERE eq.question_id=q.id AND eq.examination_id<>$1
       )`,
      [req.params.id]
    );
    await client.query(
      'DELETE FROM examination_questions WHERE examination_id=$1',
      [req.params.id]
    );
    await client.query('DELETE FROM examinations WHERE id=$1', [req.params.id]);

    await client.query('COMMIT');
    res.json({ message: 'Examination and its linked attempts, results and questions were deleted.' });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}));

app.post('/api/admin/exams', auth('admin'), asyncRoute(async (req, res) => {
  const b = examSchema.parse(req.body);

  if (new Date(b.endsAt) <= new Date(b.startsAt)) {
    return res.status(400).json({
      error: 'Examination end time must be after start time.'
    });
  }

  const r = await pool.query(
    `INSERT INTO examinations
     (title,description,course,passing_year,section,starts_at,ends_at,
      duration_minutes,max_violations,auto_submit_on_violation,
      proctoring_enabled,is_published)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     RETURNING *`,
    [
      b.title,
      b.description,
      b.course,
      b.passingYear,
      b.section,
      b.startsAt,
      b.endsAt,
      b.durationMinutes,
      b.maxViolations,
      b.autoSubmitOnViolation,
      b.proctoringEnabled,
      b.isPublished
    ]
  );

  res.status(201).json(r.rows[0]);
}));

app.patch('/api/admin/exams/:id/publish', auth('admin'), asyncRoute(async (req, res) => {
  const body = z.object({
    isPublished: z.boolean(),
    startsAt: z.string().datetime().optional(),
    endsAt: z.string().datetime().optional()
  }).refine(
    value => (value.startsAt === undefined) === (value.endsAt === undefined),
    { message: 'Provide both the new start and end date/time.' }
  ).parse(req.body);

  if (body.startsAt && body.endsAt) {
    if (new Date(body.endsAt).getTime() <= new Date(body.startsAt).getTime()) {
      return res.status(400).json({
        error: 'Examination end date/time must be later than start date/time.'
      });
    }
  }

  const r = await pool.query(
    `UPDATE examinations
     SET is_published=$2,
         starts_at=COALESCE($3::timestamptz, starts_at),
         ends_at=COALESCE($4::timestamptz, ends_at),
         publication_version = CASE
           WHEN $2 = TRUE AND $3::timestamptz IS NOT NULL
             THEN publication_version + 1
           ELSE publication_version
         END
     WHERE id=$1
     RETURNING *`,
    [req.params.id, body.isPublished, body.startsAt || null, body.endsAt || null]
  );

  if (!r.rowCount) {
    return res.status(404).json({
      error: 'Examination not found'
    });
  }

  res.json({
    message: body.isPublished
      ? (body.startsAt ? 'Examination republished with the new schedule.' : 'Examination published successfully.')
      : 'Examination unpublished.',
    exam: r.rows[0]
  });
}));

// =====================================================
// MANUAL QUESTION MANAGEMENT
// =====================================================

const questionSchema = z.object({
  prompt: z.string().min(5),
  options: z.array(z.string().min(1)).length(4),
  correctOption: z.coerce.number().int().min(0).max(3),
  explanation: z.string().optional().default(''),
  difficulty: z.enum(['Easy', 'Medium', 'Hard']).default('Medium'),
  topic: z.string().optional().default(''),
  marks: z.coerce.number().positive().default(1)
});

app.get('/api/admin/exams/:id/questions', auth('admin'), asyncRoute(async (req, res) => {
  const exam = await pool.query(
    'SELECT id,title FROM examinations WHERE id=$1',
    [req.params.id]
  );

  if (!exam.rowCount) {
    return res.status(404).json({ error: 'Examination not found' });
  }

  const result = await pool.query(
    `SELECT
       q.id,
       q.prompt,
       q.options,
       q.correct_option,
       q.explanation,
       q.difficulty,
       q.topic,
       eq.question_order,
       eq.marks
     FROM examination_questions eq
     JOIN questions q ON q.id=eq.question_id
     WHERE eq.examination_id=$1
     ORDER BY eq.question_order ASC`,
    [req.params.id]
  );

  res.json({
    exam: exam.rows[0],
    questions: result.rows,
    totalQuestions: result.rows.length,
    totalMarks: result.rows.reduce(
      (total: number, question: any) => total + Number(question.marks || 0),
      0
    )
  });
}));

app.delete('/api/admin/exams/:examId/questions/:questionId', auth('admin'), asyncRoute(async (req, res) => {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const exam = await client.query(
      'SELECT id FROM examinations WHERE id=$1 FOR UPDATE',
      [req.params.examId]
    );
    if (!exam.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Examination not found.' });
    }

    const link = await client.query(
      `SELECT question_id FROM examination_questions
       WHERE examination_id=$1 AND question_id=$2 FOR UPDATE`,
      [req.params.examId, req.params.questionId]
    );
    if (!link.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Question not found in this examination.' });
    }

    const attempts = await client.query(
      'SELECT 1 FROM examination_sessions WHERE examination_id=$1 LIMIT 1',
      [req.params.examId]
    );
    if (attempts.rowCount) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'This question cannot be deleted because students have already started an attempt for this examination. This protects existing attempts and results.'
      });
    }

    await client.query(
      'DELETE FROM examination_questions WHERE examination_id=$1 AND question_id=$2',
      [req.params.examId, req.params.questionId]
    );
    await client.query(
      `DELETE FROM questions q
       WHERE q.id=$1
         AND NOT EXISTS (
           SELECT 1 FROM examination_questions eq WHERE eq.question_id=q.id
         )`,
      [req.params.questionId]
    );

    await client.query('COMMIT');
    res.json({ message: 'Question removed from this examination.' });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}));

app.post('/api/admin/exams/:id/questions', auth('admin'), asyncRoute(async (req, res) => {
  const b = questionSchema.parse(req.body);
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const exam = await client.query(
      'SELECT id FROM examinations WHERE id=$1 FOR UPDATE',
      [req.params.id]
    );

    if (!exam.rowCount) {
      await client.query('ROLLBACK');

      return res.status(404).json({
        error: 'Examination not found'
      });
    }

    const q = await client.query(
      `INSERT INTO questions
       (prompt,options,correct_option,explanation,difficulty,topic)
       VALUES($1,$2,$3,$4,$5,$6)
       RETURNING *`,
      [
        b.prompt,
        JSON.stringify(b.options),
        b.correctOption,
        b.explanation,
        b.difficulty,
        b.topic
      ]
    );

    const order = await client.query(
      `SELECT COALESCE(MAX(question_order),0)+1 n
       FROM examination_questions
       WHERE examination_id=$1`,
      [req.params.id]
    );

    await client.query(
      `INSERT INTO examination_questions
       (examination_id,question_id,question_order,marks)
       VALUES($1,$2,$3,$4)`,
      [
        req.params.id,
        q.rows[0].id,
        order.rows[0].n,
        b.marks
      ]
    );

    await client.query('COMMIT');

    res.status(201).json({
      ...q.rows[0],
      marks: b.marks
    });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}));

// =====================================================
// AI MCQ GENERATOR - SUPPORTS 1 TO 100 QUESTIONS
// =====================================================

const aiQuestionSchema = z.object({
  prompt: z.string().min(5),
  options: z.array(z.string().min(1)).length(4),
  correctOption: z.number().int().min(0).max(3),
  explanation: z.string().min(1),
  difficulty: z.enum(['Easy', 'Medium', 'Hard']),
  topic: z.string().min(1)
});

type AIQuestion = z.infer<typeof aiQuestionSchema>;

function normalizePrompt(prompt: string): string {
  return prompt
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function isDuplicatePrompt(
  prompt: string,
  existingPrompts: Set<string>
): boolean {
  const normalized = normalizePrompt(prompt);

  if (!normalized || existingPrompts.has(normalized)) {
    return true;
  }

  const newWords = new Set(normalized.split(' '));

  if (newWords.size < 5) {
    return false;
  }

  for (const existing of existingPrompts) {
    const oldWords = new Set(existing.split(' '));

    if (oldWords.size < 5) continue;

    let common = 0;

    for (const word of newWords) {
      if (oldWords.has(word)) common++;
    }

    const similarity =
      common / (newWords.size + oldWords.size - common);

    if (similarity >= 0.90) {
      return true;
    }
  }

  return false;
}

function normalizeAIQuestion(
  raw: any,
  requestedTopic: string,
  requestedDifficulty: 'Easy' | 'Medium' | 'Hard' | 'Mixed'
): AIQuestion | null {
  if (!raw || typeof raw !== 'object') return null;

  const prompt =
    typeof raw.prompt === 'string' ? raw.prompt.trim() : '';

  if (prompt.length < 5 || !Array.isArray(raw.options)) {
    return null;
  }

  const options = raw.options
    .filter(
      (option: unknown): option is string =>
        typeof option === 'string' && option.trim().length > 0
    )
    .map((option: string) => option.trim());

  if (options.length < 4) return null;

  const finalOptions = options.slice(0, 4);

  const uniqueOptions = new Set(
  finalOptions.map((option: string) => option.toLowerCase())
  );

  if (uniqueOptions.size !== 4) return null;

  const correctOption = Number(raw.correctOption);

  if (
    !Number.isInteger(correctOption) ||
    correctOption < 0 ||
    correctOption > 3
  ) {
    return null;
  }

  let difficulty: 'Easy' | 'Medium' | 'Hard';

  if (
    raw.difficulty === 'Easy' ||
    raw.difficulty === 'Medium' ||
    raw.difficulty === 'Hard'
  ) {
    difficulty = raw.difficulty;
  } else if (
    requestedDifficulty === 'Easy' ||
    requestedDifficulty === 'Medium' ||
    requestedDifficulty === 'Hard'
  ) {
    difficulty = requestedDifficulty;
  } else {
    difficulty = 'Medium';
  }

  const explanation =
    typeof raw.explanation === 'string' && raw.explanation.trim()
      ? raw.explanation.trim()
      : `The correct answer is ${finalOptions[correctOption]}.`;

  const topic =
    typeof raw.topic === 'string' && raw.topic.trim()
      ? raw.topic.trim()
      : requestedTopic;

  const candidate = {
    prompt,
    options: finalOptions,
    correctOption,
    explanation,
    difficulty,
    topic
  };

  const validation = aiQuestionSchema.safeParse(candidate);

  return validation.success ? validation.data : null;
}

app.post('/api/admin/ai/generate', auth('admin'), asyncRoute(async (req, res) => {
  const b = z.object({
    subject: z.string().trim().min(1),
    topic: z.string().trim().min(1),
    count: z.coerce.number().int().min(1).max(100),
    difficulty: z.enum(['Easy', 'Medium', 'Hard', 'Mixed'])
  }).parse(req.body);

  if (!process.env.LLM_API_KEY) {
    return res.status(503).json({
      error: 'AI API is not configured. Set LLM_API_KEY in backend .env.'
    });
  }

  const ai = new OpenAI({
    apiKey: process.env.LLM_API_KEY,
    baseURL:
      process.env.LLM_BASE_URL ||
      'https://api.groq.com/openai/v1'
  });

  const allQuestions: AIQuestion[] = [];
  const seenPrompts = new Set<string>();

  const batchSize = 20;
  const maxAttemptsPerBatch = 4;
  let totalAttempts = 0;

  while (allQuestions.length < b.count) {
    const batchTarget = Math.min(
      batchSize,
      b.count - allQuestions.length
    );

    let acceptedInBatch = 0;
    let attempts = 0;

    while (
      acceptedInBatch < batchTarget &&
      attempts < maxAttemptsPerBatch
    ) {
      attempts++;
      totalAttempts++;

      const remaining = batchTarget - acceptedInBatch;

      console.log(
        `AI generation attempt ${totalAttempts}; requesting ${remaining} questions.`
      );

      const previousQuestions = allQuestions
        .map((q, index) => `${index + 1}. ${q.prompt}`)
        .join('\n');

      const completion = await ai.chat.completions.create({
        model: process.env.LLM_MODEL || 'openai/gpt-oss-120b',
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: `
You are an expert academic MCQ question generator.

Return a valid JSON object containing a "questions" array.

Requirements:
1. Generate exactly the requested number of NEW questions.
2. Every question must have exactly four different options.
3. There must be exactly one correct answer.
4. correctOption must be a number: 0, 1, 2 or 3.
5. Include an explanation, difficulty and topic.
6. Difficulty must be Easy, Medium or Hard.
7. Do not repeat or paraphrase previous questions.
8. Return JSON only, without markdown or extra text.

Required structure:
{
  "questions": [
    {
      "prompt": "Question text",
      "options": ["Option A", "Option B", "Option C", "Option D"],
      "correctOption": 0,
      "explanation": "Explanation",
      "difficulty": "Easy",
      "topic": "Topic name"
    }
  ]
}
            `
          },
          {
            role: 'user',
            content: `
Subject: ${b.subject}
Topic: ${b.topic}
Requested difficulty: ${b.difficulty}

Generate exactly ${remaining} NEW MCQs.

Do not repeat or paraphrase these previously generated questions:

${previousQuestions || 'No previous questions.'}

Cover different concepts within the requested topic.
            `
          }
        ]
      });

      const content = completion.choices[0]?.message?.content;

      if (!content) {
        console.warn('AI returned an empty response. Retrying.');
        continue;
      }

      let parsed: any;

      try {
        const cleanContent = content
          .replace(/^```(?:json)?\s*/i, '')
          .replace(/\s*```$/, '')
          .trim();

        parsed = JSON.parse(cleanContent);
      } catch {
        console.warn('AI returned invalid JSON. Retrying.');
        continue;
      }

      if (!parsed || !Array.isArray(parsed.questions)) {
        console.warn('AI response did not contain a questions array.');
        continue;
      }

      let acceptedThisAttempt = 0;
      let invalidThisAttempt = 0;
      let duplicateThisAttempt = 0;

      for (const rawQuestion of parsed.questions) {
        if (acceptedInBatch >= batchTarget) break;

        const question = normalizeAIQuestion(
          rawQuestion,
          b.topic,
          b.difficulty
        );

        if (!question) {
          invalidThisAttempt++;
          continue;
        }

        const normalized = normalizePrompt(question.prompt);

        if (isDuplicatePrompt(question.prompt, seenPrompts)) {
          duplicateThisAttempt++;
          continue;
        }

        seenPrompts.add(normalized);
        allQuestions.push(question);

        acceptedInBatch++;
        acceptedThisAttempt++;
      }

      console.log(
        `AI attempt: accepted ${acceptedThisAttempt}, invalid ${invalidThisAttempt}, duplicates ${duplicateThisAttempt}. Total ${allQuestions.length}/${b.count}.`
      );
    }

    if (acceptedInBatch < batchTarget) {
      console.error(
        `Could not complete batch. Generated ${allQuestions.length}/${b.count}.`
      );

      return res.status(502).json({
        error:
          `AI could generate only ${allQuestions.length} of ${b.count} requested questions after ${maxAttemptsPerBatch} attempts. Try a smaller count or a more specific topic.`,
        requestedCount: b.count,
        generatedCount: allQuestions.length,
        totalBatches: Math.ceil(b.count / batchSize)
      });
    }
  }

  if (allQuestions.length !== b.count) {
    return res.status(502).json({
      error: 'Could not generate the exact requested number of questions.',
      requestedCount: b.count,
      generatedCount: allQuestions.length,
      totalBatches: Math.ceil(b.count / batchSize)
    });
  }

  console.log(
    `AI generation completed successfully: ${allQuestions.length} questions.`
  );

  res.json({
    success: true,
    requestedCount: b.count,
    generatedCount: allQuestions.length,
    totalAttempts,
    batchSize,
    totalBatches: Math.ceil(b.count / batchSize),
    questions: allQuestions
  });
}));

// =====================================================
// STUDENT EXAM LIST
// =====================================================

app.get('/api/student/exams', auth('student'), asyncRoute(async (req, res) => {
  const s = await pool.query(
    'SELECT course,passing_year,section FROM students WHERE id=$1',
    [req.user!.id]
  );

  const student = s.rows[0];

  if (!student) {
    return res.status(404).json({
      error: 'Student not found.'
    });
  }

  const r = await pool.query(
    `SELECT e.*,
      (SELECT COUNT(*) FROM examination_questions eq
       WHERE eq.examination_id=e.id) question_count,
      ss.id session_id,
      ss.status session_status
     FROM examinations e
     LEFT JOIN examination_sessions ss
       ON ss.examination_id=e.id
      AND ss.student_id=$1
      AND ss.publication_version=e.publication_version
     WHERE e.is_published=TRUE
       AND e.course=$2
       AND e.passing_year=$3
       AND (e.section='None' OR e.section=$4)
     ORDER BY e.starts_at`,
    [
      req.user!.id,
      student.course,
      student.passing_year,
      student.section
    ]
  );

  res.json(r.rows);
}));

// =====================================================
// START EXAMINATION
// =====================================================

app.post('/api/student/exams/:id/start', auth('student'), asyncRoute(async (req, res) => {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const e = await client.query(
      `SELECT * FROM examinations
       WHERE id=$1 AND is_published=TRUE
       FOR UPDATE`,
      [req.params.id]
    );

    const exam = e.rows[0];

    if (!exam) {
      await client.query('ROLLBACK');

      return res.status(404).json({
        error: 'Examination not found'
      });
    }

    const studentResult = await client.query(
      'SELECT * FROM students WHERE id=$1',
      [req.user!.id]
    );

    const student = studentResult.rows[0];

    if (!student) {
      await client.query('ROLLBACK');

      return res.status(404).json({
        error: 'Student not found.'
      });
    }

    if (
      student.course !== exam.course ||
      student.passing_year !== exam.passing_year ||
      (exam.section !== 'None' && student.section !== exam.section)
    ) {
      await client.query('ROLLBACK');

      return res.status(403).json({
        error: 'You are not eligible for this examination.'
      });
    }

    const now = new Date();

    if (
      now < new Date(exam.starts_at) ||
      now >= new Date(exam.ends_at)
    ) {
      await client.query('ROLLBACK');

      return res.status(400).json({
        error: 'Examination is not currently available.'
      });
    }

    const existing = await client.query(
      `SELECT * FROM examination_sessions
       WHERE examination_id=$1
         AND student_id=$2
         AND publication_version=$3
       FOR UPDATE`,
      [exam.id, req.user!.id, exam.publication_version]
    );

    if (existing.rows[0]?.status === 'submitted') {
      await client.query('ROLLBACK');

      return res.status(409).json({
        error: 'This examination has already been submitted.'
      });
    }

    let session = existing.rows[0];

    if (!session) {
      const deadline = new Date(
        Math.min(
          now.getTime() + exam.duration_minutes * 60000,
          new Date(exam.ends_at).getTime()
        )
      );

      const created = await client.query(
        `INSERT INTO examination_sessions
         (examination_id,student_id,deadline_at,publication_version)
         VALUES($1,$2,$3,$4)
         RETURNING *`,
        [exam.id, req.user!.id, deadline, exam.publication_version]
      );

      session = created.rows[0];
    }

    const questions = await client.query(
      `SELECT q.id,q.prompt,q.options,eq.question_order,eq.marks
       FROM examination_questions eq
       JOIN questions q ON q.id=eq.question_id
       WHERE eq.examination_id=$1
       ORDER BY eq.question_order`,
      [exam.id]
    );

    const answers = await client.query(
      `SELECT question_id,selected_option
       FROM student_answers
       WHERE session_id=$1`,
      [session.id]
    );

    await client.query('COMMIT');

    res.json({
      session,
      exam: {
        id: exam.id,
        title: exam.title,
        proctoringEnabled: exam.proctoring_enabled,
        maxViolations: exam.max_violations,
        autoSubmitOnViolation: exam.auto_submit_on_violation
      },
      questions: questions.rows,
      answers: answers.rows,
      serverTime: new Date().toISOString()
    });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}));

// =====================================================
// SUBMISSION CALCULATION
// =====================================================

async function submitSession(
  client: PoolClient,
  sessionId: string,
  reason: string
) {
  const sr = await client.query(
    `SELECT ss.*,e.id exam_id
     FROM examination_sessions ss
     JOIN examinations e ON e.id=ss.examination_id
     WHERE ss.id=$1
     FOR UPDATE`,
    [sessionId]
  );

  const session = sr.rows[0];

  if (!session) {
    throw new Error('Session not found');
  }

  if (session.status === 'submitted') {
    const old = await client.query(
      'SELECT * FROM examination_results WHERE session_id=$1',
      [sessionId]
    );

    return old.rows[0];
  }

  const calc = await client.query(
    `SELECT COUNT(*) total,
      COUNT(*) FILTER (WHERE sa.selected_option IS NOT NULL) attempted,
      COUNT(*) FILTER (WHERE sa.selected_option=q.correct_option) correct,
      COALESCE(
        SUM(eq.marks) FILTER (
          WHERE sa.selected_option=q.correct_option
        ),0
      ) obtained,
      COALESCE(SUM(eq.marks),0) total_marks
     FROM examination_questions eq
     JOIN questions q ON q.id=eq.question_id
     LEFT JOIN student_answers sa
       ON sa.question_id=q.id AND sa.session_id=$2
     WHERE eq.examination_id=$1`,
    [session.exam_id, sessionId]
  );

  const c = calc.rows[0];

  const total = Number(c.total);
  const attempted = Number(c.attempted);
  const correct = Number(c.correct);
  const incorrect = attempted - correct;
  const unanswered = total - attempted;

  const totalMarks = Number(c.total_marks);
  const obtained = Number(c.obtained);

  const percentage = totalMarks
    ? obtained / totalMarks * 100
    : 0;

  const resultStatus = percentage >= 40 ? 'Pass' : 'Fail';

  await client.query(
    `UPDATE examination_sessions
     SET status='submitted',
         submitted_at=NOW(),
         submission_reason=$2
     WHERE id=$1`,
    [sessionId, reason]
  );

  const result = await client.query(
    `INSERT INTO examination_results
     (session_id,total_questions,attempted,correct,incorrect,
      unanswered,total_marks,obtained_marks,percentage,result_status)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     ON CONFLICT(session_id)
     DO UPDATE SET session_id=EXCLUDED.session_id
     RETURNING *`,
    [
      sessionId,
      total,
      attempted,
      correct,
      incorrect,
      unanswered,
      totalMarks,
      obtained,
      percentage,
      resultStatus
    ]
  );

  return result.rows[0];
}

// =====================================================
// SAVE STUDENT ANSWERS
// =====================================================

app.put('/api/student/sessions/:id/answers', auth('student'), asyncRoute(async (req, res) => {
  const b = z.object({
    questionId: z.string().uuid(),
    selectedOption: z.number().int().min(0).max(3)
  }).parse(req.body);

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const s = await client.query(
      `SELECT ss.*,e.ends_at
       FROM examination_sessions ss
       JOIN examinations e ON e.id=ss.examination_id
       WHERE ss.id=$1 AND ss.student_id=$2
       FOR UPDATE`,
      [req.params.id, req.user!.id]
    );

    const session = s.rows[0];

    if (!session || session.status !== 'in_progress') {
      await client.query('ROLLBACK');

      return res.status(409).json({
        error: 'Session is not active.'
      });
    }

    if (
      Date.now() >= Math.min(
        new Date(session.deadline_at).getTime(),
        new Date(session.ends_at).getTime()
      )
    ) {
      await submitSession(client, session.id, 'Time Expired');
      await client.query('COMMIT');

      return res.status(409).json({
        error: 'Time expired. Examination submitted.'
      });
    }

    const allowed = await client.query(
      `SELECT 1 FROM examination_questions
       WHERE examination_id=$1 AND question_id=$2`,
      [session.examination_id, b.questionId]
    );

    if (!allowed.rowCount) {
      await client.query('ROLLBACK');

      return res.status(400).json({
        error: 'Question does not belong to this examination.'
      });
    }

    await client.query(
      `INSERT INTO student_answers
       (session_id,question_id,selected_option)
       VALUES($1,$2,$3)
       ON CONFLICT(session_id,question_id)
       DO UPDATE SET
         selected_option=EXCLUDED.selected_option,
         updated_at=NOW()`,
      [session.id, b.questionId, b.selectedOption]
    );

    await client.query('COMMIT');

    res.json({ saved: true });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}));

// =====================================================
// PROCTORING VIOLATIONS
// =====================================================

app.post('/api/student/sessions/:id/violations', auth('student'), asyncRoute(async (req, res) => {
  const b = z.object({
    type: z.string().min(2).max(100),
    details: z.string().max(1000).optional().default('')
  }).parse(req.body);

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const s = await client.query(
      `SELECT ss.*,e.max_violations,e.auto_submit_on_violation
       FROM examination_sessions ss
       JOIN examinations e ON e.id=ss.examination_id
       WHERE ss.id=$1 AND ss.student_id=$2
       FOR UPDATE`,
      [req.params.id, req.user!.id]
    );

    const session = s.rows[0];

    if (!session || session.status !== 'in_progress') {
      await client.query('ROLLBACK');

      return res.status(409).json({
        error: 'Session is not active.'
      });
    }

    await client.query(
      `INSERT INTO proctoring_violations
       (session_id,violation_type,details)
       VALUES($1,$2,$3)`,
      [session.id, b.type, b.details]
    );

    const count = Number(session.violation_count) + 1;

    await client.query(
      'UPDATE examination_sessions SET violation_count=$2 WHERE id=$1',
      [session.id, count]
    );

    let submitted = false;

    if (
      session.auto_submit_on_violation &&
      (
        Number(session.max_violations) === 0 ||
        count > Number(session.max_violations)
      )
    ) {
      await submitSession(
        client,
        session.id,
        `Violation: ${b.type}`
      );

      submitted = true;
    }

    await client.query('COMMIT');

    res.json({
      violationCount: count,
      submitted
    });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}));

// =====================================================
// PROCTORING EVIDENCE
// =====================================================

app.post('/api/student/sessions/:id/evidence', auth('student'), asyncRoute(async (req, res) => {
  const b = z.object({
    imageData: z.string().min(20).max(2_000_000),
    mimeType: z.string().default('image/jpeg')
  }).parse(req.body);

  const s = await pool.query(
    `SELECT id FROM examination_sessions
     WHERE id=$1 AND student_id=$2 AND status='in_progress'`,
    [req.params.id, req.user!.id]
  );

  if (!s.rowCount) {
    return res.status(409).json({
      error: 'Session is not active.'
    });
  }

  await pool.query(
    `INSERT INTO proctoring_evidence
     (session_id,mime_type,image_data)
     VALUES($1,$2,$3)`,
    [req.params.id, b.mimeType, b.imageData]
  );

  res.json({ saved: true });
}));

// =====================================================
// STUDENT SUBMISSION
// =====================================================

app.post('/api/student/sessions/:id/submit', auth('student'), asyncRoute(async (req, res) => {
  const reason = z.string().max(100).default('Student Submitted')
    .parse(req.body?.reason ?? 'Student Submitted');

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const owned = await client.query(
      `SELECT id FROM examination_sessions
       WHERE id=$1 AND student_id=$2`,
      [req.params.id, req.user!.id]
    );

    if (!owned.rowCount) {
      await client.query('ROLLBACK');

      return res.status(404).json({
        error: 'Session not found.'
      });
    }

    const result = await submitSession(
      client,
     String(req.params.id),
      reason
    );

    await client.query('COMMIT');

    res.json({
      submitted: true,
      result
    });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}));

// =====================================================
// ADMIN RESULTS
// =====================================================

app.get('/api/admin/results', auth('admin'), asyncRoute(async (req, res) => {
  const values: any[] = [];
  let where = '';

  if (req.query.examId) {
    values.push(req.query.examId);
    where = `WHERE e.id=$${values.length}`;
  }

  const r = await pool.query(
    `SELECT st.name,st.roll_number,st.course,st.passing_year,
      st.section,st.email,e.title exam_title,er.*,
      ss.started_at,ss.submitted_at,ss.submission_reason,
      ss.violation_count
     FROM examination_results er
     JOIN examination_sessions ss ON ss.id=er.session_id
     JOIN students st ON st.id=ss.student_id
     JOIN examinations e ON e.id=ss.examination_id
     ${where}
     ORDER BY ss.submitted_at DESC`,
    values
  );

  res.json(r.rows);
}));

// =====================================================
// EXPORT RESULTS
// =====================================================

app.get('/api/admin/results/export', auth('admin'), asyncRoute(async (req, res) => {
  const values: any[] = [];
  let where = '';

  if (req.query.examId) {
    values.push(req.query.examId);
    where = `WHERE e.id=$${values.length}`;
  }

  const r = await pool.query(
    `SELECT st.name AS "Student Name",
      st.roll_number AS "Roll Number",
      st.course AS "Course",
      st.passing_year AS "Passing Year",
      st.section AS "Section",
      st.email AS "Email",
      e.title AS "Examination",
      er.total_questions AS "Total Questions",
      er.attempted AS "Attempted",
      er.correct AS "Correct",
      er.incorrect AS "Incorrect",
      er.unanswered AS "Unanswered",
      er.total_marks AS "Total Marks",
      er.obtained_marks AS "Obtained Marks",
      er.percentage AS "Percentage",
      er.result_status AS "Result",
      ss.started_at AS "Start Time",
      ss.submitted_at AS "Submission Time",
      ss.violation_count AS "Violation Count",
      ss.submission_reason AS "Submission Reason"
     FROM examination_results er
     JOIN examination_sessions ss ON ss.id=er.session_id
     JOIN students st ON st.id=ss.student_id
     JOIN examinations e ON e.id=ss.examination_id
     ${where}
     ORDER BY ss.submitted_at DESC`,
    values
  );

  const format = String(req.query.format || 'csv').toLowerCase();

  const sheet = XLSX.utils.json_to_sheet(r.rows);
  const book = XLSX.utils.book_new();

  XLSX.utils.book_append_sheet(book, sheet, 'Results');

  if (format === 'xlsx') {
    const data = XLSX.write(book, {
      type: 'buffer',
      bookType: 'xlsx'
    });

    res.setHeader(
      'Content-Disposition',
      'attachment; filename="exam-results.xlsx"'
    );

    res.type(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    ).send(data);
  } else {
    const data = XLSX.utils.sheet_to_csv(sheet);

    res.setHeader(
      'Content-Disposition',
      'attachment; filename="exam-results.csv"'
    );

    res.type('text/csv').send(data);
  }
}));

// =====================================================
// ERROR HANDLER
// =====================================================

app.use((
  err: any,
  _req: Request,
  res: Response,
  _next: NextFunction
) => {
  console.error(err);

  if (err instanceof z.ZodError) {
    return res.status(400).json({
      error: 'Validation failed',
      details: err.issues
    });
  }

  const status = Number(err?.status || err?.statusCode);

  if (status === 429) {
    return res.status(429).json({
      error: 'AI provider rate limit reached. Please wait and try again.',
      details: err?.message
    });
  }

  if (status === 503) {
    return res.status(503).json({
      error: err.message
    });
  }

  if (status === 502) {
    return res.status(502).json({
      error: err.message
    });
  }

  res.status(500).json({
    error: process.env.NODE_ENV === 'production'
      ? 'Internal server error'
      : err.message
  });
});

// =====================================================
// START SERVER
// =====================================================

app.listen(PORT, () => {
  console.log(`API listening on http://localhost:${PORT}`);

  if (!smtpConfigured) {
    console.warn(
      'SMTP is not configured. Student OTP email requests will fail until SMTP settings are added to backend .env.'
    );
  } else {
    console.log(
      `SMTP configured: ${process.env.SMTP_HOST}:${smtpPort}`
    );
  }
});
