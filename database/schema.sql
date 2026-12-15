CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS admins (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS students (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  roll_number TEXT NOT NULL,
  course TEXT NOT NULL,
  passing_year INTEGER NOT NULL,
  section TEXT NOT NULL CHECK (section IN ('A','B','C','None')),
  email TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (roll_number, email)
);

CREATE TABLE IF NOT EXISTS otp_challenges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL,
  otp_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS examinations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  course TEXT NOT NULL,
  passing_year INTEGER NOT NULL,
  section TEXT NOT NULL DEFAULT 'None' CHECK (section IN ('A','B','C','None')),
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
  max_violations INTEGER NOT NULL DEFAULT 0,
  auto_submit_on_violation BOOLEAN NOT NULL DEFAULT TRUE,
  proctoring_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  is_published BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (ends_at > starts_at)
);

CREATE TABLE IF NOT EXISTS questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  prompt TEXT NOT NULL,
  options JSONB NOT NULL,
  correct_option INTEGER NOT NULL CHECK (correct_option BETWEEN 0 AND 3),
  explanation TEXT DEFAULT '',
  difficulty TEXT NOT NULL DEFAULT 'Medium',
  topic TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS examination_questions (
  examination_id UUID NOT NULL REFERENCES examinations(id) ON DELETE CASCADE,
  question_id UUID NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  question_order INTEGER NOT NULL,
  marks NUMERIC(8,2) NOT NULL DEFAULT 1,
  PRIMARY KEY (examination_id, question_id),
  UNIQUE (examination_id, question_order)
);

CREATE TABLE IF NOT EXISTS examination_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  examination_id UUID NOT NULL REFERENCES examinations(id),
  student_id UUID NOT NULL REFERENCES students(id),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deadline_at TIMESTAMPTZ NOT NULL,
  submitted_at TIMESTAMPTZ,
  submission_reason TEXT,
  status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress','submitted')),
  violation_count INTEGER NOT NULL DEFAULT 0,
  UNIQUE (examination_id, student_id)
);

CREATE TABLE IF NOT EXISTS student_answers (
  session_id UUID NOT NULL REFERENCES examination_sessions(id) ON DELETE CASCADE,
  question_id UUID NOT NULL REFERENCES questions(id),
  selected_option INTEGER CHECK (selected_option BETWEEN 0 AND 3),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (session_id, question_id)
);

CREATE TABLE IF NOT EXISTS proctoring_violations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES examination_sessions(id) ON DELETE CASCADE,
  violation_type TEXT NOT NULL,
  details TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS proctoring_evidence (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES examination_sessions(id) ON DELETE CASCADE,
  mime_type TEXT NOT NULL DEFAULT 'image/jpeg',
  image_data TEXT NOT NULL,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS examination_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL UNIQUE REFERENCES examination_sessions(id) ON DELETE CASCADE,
  total_questions INTEGER NOT NULL,
  attempted INTEGER NOT NULL,
  correct INTEGER NOT NULL,
  incorrect INTEGER NOT NULL,
  unanswered INTEGER NOT NULL,
  total_marks NUMERIC(10,2) NOT NULL,
  obtained_marks NUMERIC(10,2) NOT NULL,
  percentage NUMERIC(7,2) NOT NULL,
  result_status TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_exams_schedule ON examinations(starts_at, ends_at);
CREATE INDEX IF NOT EXISTS idx_sessions_student ON examination_sessions(student_id);
CREATE INDEX IF NOT EXISTS idx_sessions_exam ON examination_sessions(examination_id);
CREATE INDEX IF NOT EXISTS idx_violations_session ON proctoring_violations(session_id);
