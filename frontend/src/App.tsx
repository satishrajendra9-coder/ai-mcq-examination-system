import { Fragment, useEffect, useRef, useState } from 'react';

const API = import.meta.env.VITE_API_URL || 'http://localhost:4000/api';

const COURSE_OPTIONS = [
  'BCA',
  'MCA',
  'B.Tech CSE',
  'B.Tech AI & ML',
  'Polytechnic CSE'
];

type User = {
  id: string;
  name: string;
  email: string;
  role: string;
  [key: string]: any;
};

type Exam = {
  id: string;
  title: string;
  description: string;
  course: string;
  passing_year: number;
  section: string;
  starts_at: string;
  ends_at: string;
  duration_minutes: number;
  question_count: number;
  session_status?: string;
  session_submission_reason?: string | null;
  session_submission_status?: string | null;
  student_display_status?: string | null;
  publication_version?: number;
  is_published?: boolean;
};

function toDateTimeLocal(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return localDate.toISOString().slice(0, 16);
}

type ExamScheduleStatus =
  | 'upcoming'
  | 'available'
  | 'ended'
  | 'invalid';

type Question = {
  id: string;
  prompt: string;
  options: string[];
  question_order: number;
  marks: number;
};

type SavedExamQuestion = {
  id: string;
  prompt: string;
  options: string[];
  correct_option: number;
  explanation: string;
  difficulty: 'Easy' | 'Medium' | 'Hard';
  topic: string;
  question_order: number;
  marks: number;
};

type GeneratedQuestion = {
  prompt: string;
  options: string[];
  correctOption: number;
  explanation: string;
  difficulty: 'Easy' | 'Medium' | 'Hard';
  topic: string;
};

function getExamScheduleStatus(
  exam: Exam,
  now: number = Date.now()
): ExamScheduleStatus {
  const start = new Date(exam.starts_at).getTime();
  const end = new Date(exam.ends_at).getTime();

  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    end <= start
  ) {
    return 'invalid';
  }

  if (now < start) return 'upcoming';
  if (now >= end) return 'ended';

  return 'available';
}

async function request(
  path: string,
  token: string | null,
  options: RequestInit = {}
) {
  const controller = new AbortController();

  const timeoutId = window.setTimeout(
    () => controller.abort(),
    30000
  );

  try {
    const response = await fetch(`${API}${path}`, {
      ...options,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(options.headers || {})
      }
    });

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));

      throw new Error(
        data.message ||
        data.error ||
        `Request failed (${response.status})`
      );
    }

    if (response.status === 204) {
      return {
        json: async () => ({}),
        blob: async () => new Blob()
      };
    }

    const contentType = response.headers.get('content-type') || '';

    if (contentType.includes('application/json')) {
      const data = await response.json();

      return {
        json: async () => data,
        blob: async () => new Blob()
      };
    }

    const blob = await response.blob();

    return {
      json: async () => ({}),
      blob: async () => blob
    };

  } catch (error: any) {
    if (error.name === 'AbortError') {
      throw new Error(
        'Request timed out after 30 seconds. Please check your backend server.'
      );
    }

    if (error instanceof TypeError) {
      throw new Error(
        'Unable to connect to the server. Check the API URL, backend status and CORS configuration.'
      );
    }

    throw error;

  } finally {
    window.clearTimeout(timeoutId);
  }
}

function QuestionPrompt({ text }: { text?: string }) {
  const normalized = String(text ?? '')
    .replace(/\\r\\n|\\n|\\r/g, '\n')
    .replace(/\r\n?/g, '\n');

  const codeStyle: React.CSSProperties = {
    margin: '0.75rem 0',
    padding: '0.9rem 1rem',
    overflowX: 'auto',
    borderRadius: '8px',
    background: '#111827',
    color: '#f9fafb',
    fontFamily: 'Consolas, Monaco, monospace',
    fontSize: '0.95rem',
    lineHeight: 1.6,
    whiteSpace: 'pre'
  };

  // Render bold text and inline code without displaying Markdown markers.
  function renderInlineMarkdown(value: string, keyPrefix: string): JSX.Element[] {
    const result: JSX.Element[] = [];
    const pattern = /(\*\*[\s\S]+?\*\*|`[^`]+`)/g;

    let lastIndex = 0;
    let match: RegExpExecArray | null;
    let index = 0;

    while ((match = pattern.exec(value)) !== null) {
      if (match.index > lastIndex) {
        result.push(
          <Fragment key={`${keyPrefix}-text-${index++}`}>
            {value.slice(lastIndex, match.index)}
          </Fragment>
        );
      }

      const token = match[0];

      if (token.startsWith('**')) {
        result.push(
          <strong key={`${keyPrefix}-bold-${index++}`}>
            {renderInlineMarkdown(token.slice(2, -2), `${keyPrefix}-nested`)}
          </strong>
        );
      } else {
        result.push(
          <code
            key={`${keyPrefix}-code-${index++}`}
            style={{
              background: '#e5e7eb',
              color: '#b91c1c',
              padding: '2px 6px',
              borderRadius: '4px',
              fontFamily: 'Consolas, Monaco, monospace',
              fontSize: '0.95em',
              fontWeight: 600
            }}
          >
            {token.slice(1, -1)}
          </code>
        );
      }

      lastIndex = pattern.lastIndex;
    }

    if (lastIndex < value.length) {
      result.push(
        <Fragment key={`${keyPrefix}-text-${index}`}>
          {value.slice(lastIndex)}
        </Fragment>
      );
    }

    return result;
  }

  const parts: JSX.Element[] = [];
  const fencePattern = /```([a-zA-Z0-9_+-]*)[ \t]*\n?([\s\S]*?)```/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let partIndex = 0;
  let foundFence = false;

  // Process fenced code blocks first so inline Markdown is not applied inside code.
  while ((match = fencePattern.exec(normalized)) !== null) {
    foundFence = true;
    const beforeCode = normalized.slice(lastIndex, match.index);

    if (beforeCode) {
      parts.push(
        <span key={`text-${partIndex++}`}>
          {renderInlineMarkdown(beforeCode, `fence-text-${partIndex}`)}
        </span>
      );
    }

    parts.push(
      <pre key={`code-${partIndex++}`} style={codeStyle}>
        <code>{match[2].replace(/^\n|\n$/g, '')}</code>
      </pre>
    );

    lastIndex = fencePattern.lastIndex;
  }

  if (foundFence) {
    const remaining = normalized.slice(lastIndex);

    if (remaining) {
      parts.push(
        <span key={`text-${partIndex++}`}>
          {renderInlineMarkdown(remaining, `remaining-${partIndex}`)}
        </span>
      );
    }
  } else {
    // Preserve support for code supplied without Markdown fences.
    const lines = normalized.split('\n');
    const codeStartPattern =
      /^\s*(def\s+|class\s+|for\s+|while\s+|if\s+|elif\s+|else\s*:|return\b|print\s*\(|import\s+|from\s+|try\s*:|except\b|with\s+|pass\s*$|break\s*$|continue\s*$|[a-zA-Z_]\w*\s*=(?!=)|[a-zA-Z_]\w*\s*\()/;

    let codeStart = -1;

    for (let i = 0; i < lines.length; i++) {
      if (codeStartPattern.test(lines[i])) {
        codeStart = i;
        break;
      }
    }

    if (codeStart >= 0) {
      const questionText = lines.slice(0, codeStart).join('\n').trimEnd();
      const codeText = lines.slice(codeStart).join('\n').trim();

      if (questionText) {
        parts.push(
          <span key="question-text">
            {renderInlineMarkdown(questionText, 'question')}
          </span>
        );
      }

      if (codeText) {
        parts.push(
          <pre key="unfenced-code" style={codeStyle}>
            <code>{codeText}</code>
          </pre>
        );
      }
    } else {
      parts.push(
        <span key="plain-text">
          {renderInlineMarkdown(normalized, 'plain')}
        </span>
      );
    }
  }

  return (
    <div
      className="question-prompt"
      style={{
        whiteSpace: 'pre-wrap',
        overflowWrap: 'anywhere',
        lineHeight: 1.65,
        fontWeight: 500
      }}
    >
      {parts}
    </div>
  );
}

export default function App() {
  const [token, setToken] = useState(localStorage.getItem('token'));

  const [user, setUser] = useState<User | null>(
    JSON.parse(localStorage.getItem('user') || 'null')
  );

  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [aiGenerating, setAiGenerating] = useState(false);

  const [exams, setExams] = useState<Exam[]>([]);
  const [results, setResults] = useState<any[]>([]);
  const [tab, setTab] = useState('dashboard');

  const [clockNow, setClockNow] = useState(Date.now());

  const [authMode, setAuthMode] = useState<
    'register' | 'student' | 'admin'
  >('register');

  const [registration, setRegistration] = useState({
    name: '',
    rollNumber: '',
    course: 'BCA',
    passingYear: '2027',
    section: 'A',
    email: ''
  });

  const [active, setActive] = useState<any>(null);

  // Fullscreen warning and restoration states.
  const [fullscreenExited, setFullscreenExited] = useState(false);
  const [restoringFullscreen, setRestoringFullscreen] = useState(false);
  const [showSubmitConfirm, setShowSubmitConfirm] = useState(false);

  // Exam setup before the student enters fullscreen.
  const [pendingExam, setPendingExam] = useState<Exam | null>(null);
  const [pendingExamData, setPendingExamData] = useState<any>(null);

  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [remaining, setRemaining] = useState(0);

  const [login, setLogin] = useState({
    rollNumber: '',
    email: '',
    otp: ''
  });

  const [otpSent, setOtpSent] = useState(false);

  const [adminLogin, setAdminLogin] = useState({
    email: '',
    password: ''
  });

  const [examForm, setExamForm] = useState({
    title: '',
    description: '',
    course: 'BCA',
    passingYear: '2027',
    section: 'A',
    startsAt: '',
    endsAt: '',
    durationMinutes: '60',
    maxViolations: '0',
    autoSubmitOnViolation: true,
    proctoringEnabled: true,
    isPublished: false
  });

  const [savedExamQuestions, setSavedExamQuestions] = useState<SavedExamQuestion[]>([]);
  const [savedQuestionsLoading, setSavedQuestionsLoading] = useState(false);

  const [questionForm, setQuestionForm] = useState({
    examId: '',
    prompt: '',
    options: ['', '', '', ''],
    correctOption: 0,
    explanation: '',
    difficulty: 'Medium',
    topic: '',
    marks: '1'
  });

  const [aiForm, setAiForm] = useState({
    subject: 'Computer Fundamentals',
    topic: 'Operating Systems',
    count: '5',
    difficulty: 'Mixed'
  });

  const [questions, setQuestions] = useState<GeneratedQuestion[]>([]);

  const [aiMeta, setAiMeta] = useState<{
    requestedCount: number;
    generatedCount: number;
    totalBatches: number;
  } | null>(null);

  const [editingQuestion, setEditingQuestion] = useState<number | null>(null);
  const [savingQuestion, setSavingQuestion] = useState<number | null>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const captureRef = useRef<number | undefined>(undefined);

  const violationLock = useRef(false);
  const submissionLock = useRef(false);

  // Prevent fullscreen exit during intentional exam completion
  // from being recorded as another violation.
  const finishingRef = useRef(false);

  const isAdmin = user?.role === 'admin';

  const [qIndex, setQIndex] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setClockNow(Date.now());
    }, 1000);

    return () => window.clearInterval(timer);
  }, []);

  function setAuth(data: any) {
    localStorage.setItem('token', data.token);
    localStorage.setItem('user', JSON.stringify(data.user));

    setToken(data.token);
    setUser(data.user);
    setTab('dashboard');
  }

  function logout() {
    finishingRef.current = true;
    setFullscreenExited(false);

    stopCamera();

    localStorage.removeItem('token');
    localStorage.removeItem('user');

    setToken(null);
    setUser(null);
    setActive(null);
    setPendingExam(null);
    setPendingExamData(null);
    setTab('dashboard');
    setAuthMode('student');
    setOtpSent(false);

    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
  }

  async function loadExams() {
    if (!token) return;

    const r = await request(
      isAdmin ? '/admin/exams' : '/student/exams',
      token
    );

    setExams(await r.json());
  }

  async function loadSavedExamQuestions(examId: string) {
    if (!token || !examId) {
      setSavedExamQuestions([]);
      return;
    }

    setSavedQuestionsLoading(true);
    try {
      const r = await request(`/admin/exams/${examId}/questions`, token);
      setSavedExamQuestions(await r.json());
    } catch (e: any) {
      setSavedExamQuestions([]);
      setMessage(e.message || 'Unable to load saved questions.');
    } finally {
      setSavedQuestionsLoading(false);
    }
  }

  async function loadResults() {
    if (!token || !isAdmin) return;

    const r = await request('/admin/results', token);
    setResults(await r.json());
  }

  useEffect(() => {
    if (token && user) {
      loadExams().catch(e => setMessage(e.message));

      if (isAdmin) {
        loadResults().catch(e => setMessage(e.message));
      }
    }
  }, [token, user?.id]);

  useEffect(() => {
    if (isAdmin && questionForm.examId) {
      loadSavedExamQuestions(questionForm.examId);
    } else {
      setSavedExamQuestions([]);
    }
  }, [questionForm.examId, token, isAdmin]);

  // Examination countdown.
  useEffect(() => {
    if (!active?.session?.deadline_at) return;

    const tick = () => {
      const left = Math.max(
        0,
        Math.floor(
          (new Date(active.session.deadline_at).getTime() - Date.now()) / 1000
        )
      );

      setRemaining(left);

      if (left === 0) {
        submit('Time Expired');
      }
    };

    tick();

    const id = window.setInterval(tick, 1000);

    return () => clearInterval(id);
  }, [active?.session?.id]);

  // =================================================
  // FULLSCREEN MONITORING
  // =================================================

  useEffect(() => {
    if (!active?.session?.id) return;

    const onFs = () => {
      if (
        !document.fullscreenElement &&
        !finishingRef.current &&
        !submissionLock.current
      ) {
        // Show the blocking popup immediately.
        setFullscreenExited(true);

        // Record the violation on the backend.
        reportViolation(
          'Fullscreen Exit',
          'Student exited browser full-screen mode.'
        );
      }
    };

    document.addEventListener('fullscreenchange', onFs);

    return () => {
      document.removeEventListener('fullscreenchange', onFs);
    };
  }, [active?.session?.id]);

  // Attach camera stream after React renders the video element.
  useEffect(() => {
    const video = videoRef.current;
    const stream = streamRef.current;

    if ((!active && !pendingExam) || !video || !stream) return;

    video.srcObject = stream;

    const playPromise = video.play();

    if (playPromise) {
      playPromise.catch((error) => {
        console.error('Unable to start camera preview:', error);

        setMessage(
          'Camera is connected, but the preview could not start. Please reload and check camera permissions.'
        );
      });
    }

    return () => {
      if (video.srcObject === stream) {
        video.srcObject = null;
      }
    };
  }, [active?.session?.id, pendingExam?.id]);

  // =================================================
  // STUDENT REGISTRATION
  // =================================================

  async function studentRegister(e: React.FormEvent) {
    e.preventDefault();

    if (busy) return;

    setBusy(true);
    setMessage('');

    try {
      const payload = {
        name: registration.name.trim(),
        rollNumber: registration.rollNumber.trim().toUpperCase(),
        course: registration.course,
        passingYear: Number(registration.passingYear),
        section: registration.section,
        email: registration.email.trim().toLowerCase()
      };

      if (!payload.name || !payload.rollNumber || !payload.email) {
        throw new Error('Please complete all registration fields.');
      }

      if (
        !Number.isInteger(payload.passingYear) ||
        payload.passingYear < 2000 ||
        payload.passingYear > 2100
      ) {
        throw new Error('Please enter a valid passing year.');
      }

      setMessage('Registering student. Please wait...');

      const r = await request('/auth/student/register', null, {
        method: 'POST',
        body: JSON.stringify(payload)
      });

      const data = await r.json();

      setLogin({
        rollNumber: payload.rollNumber,
        email: payload.email,
        otp: ''
      });

      setOtpSent(false);
      setAuthMode('student');

      setMessage(
        data.message ||
        'Registration successful. Please log in using your roll number and registered email.'
      );

    } catch (e: any) {
      console.error('Student registration error:', e);
      setMessage(e.message || 'Registration failed. Please try again.');

    } finally {
      setBusy(false);
    }
  }

  // =================================================
  // STUDENT OTP LOGIN
  // =================================================

  async function studentRequestOtp(e: React.FormEvent) {
    e.preventDefault();

    if (busy) return;

    setBusy(true);
    setMessage('');

    try {
      const payload = {
        rollNumber: login.rollNumber.trim().toUpperCase(),
        email: login.email.trim().toLowerCase()
      };

      if (!payload.rollNumber || !payload.email) {
        throw new Error('Please enter your roll number and registered email.');
      }

      await request('/auth/student/request-otp', null, {
        method: 'POST',
        body: JSON.stringify(payload)
      });

      setOtpSent(true);

      setMessage(
        'OTP sent successfully to your registered email address. Please check your inbox.'
      );

    } catch (e: any) {
      setMessage(e.message);

    } finally {
      setBusy(false);
    }
  }

  async function studentVerify(e: React.FormEvent) {
    e.preventDefault();

    if (busy) return;

    setBusy(true);
    setMessage('');

    try {
      const payload = {
        rollNumber: login.rollNumber.trim().toUpperCase(),
        email: login.email.trim().toLowerCase(),
        otp: login.otp.trim()
      };

      const r = await request('/auth/student/verify-otp', null, {
        method: 'POST',
        body: JSON.stringify(payload)
      });

      setAuth(await r.json());
      setMessage('Login successful.');

    } catch (e: any) {
      setMessage(e.message);

    } finally {
      setBusy(false);
    }
  }

  // =================================================
  // ADMIN LOGIN
  // =================================================

  async function adminSignIn(e: React.FormEvent) {
    e.preventDefault();

    if (busy) return;

    setBusy(true);
    setMessage('');

    try {
      const r = await request('/auth/admin/login', null, {
        method: 'POST',
        body: JSON.stringify(adminLogin)
      });

      setAuth(await r.json());
      setMessage('Admin login successful.');

    } catch (e: any) {
      setMessage(e.message);

    } finally {
      setBusy(false);
    }
  }

  // =================================================
  // EXAM ADMINISTRATION
  // =================================================

  async function createExam(e: React.FormEvent) {
    e.preventDefault();

    try {
      const startDate = new Date(examForm.startsAt);
      const endDate = new Date(examForm.endsAt);

      if (
        !Number.isFinite(startDate.getTime()) ||
        !Number.isFinite(endDate.getTime())
      ) {
        throw new Error('Please enter valid examination dates and times.');
      }

      if (endDate.getTime() <= startDate.getTime()) {
        throw new Error('Exam end time must be later than start time.');
      }

      const payload = {
        ...examForm,
        passingYear: Number(examForm.passingYear),
        durationMinutes: Number(examForm.durationMinutes),
        maxViolations: Number(examForm.maxViolations),
        startsAt: startDate.toISOString(),
        endsAt: endDate.toISOString()
      };

      await request('/admin/exams', token, {
        method: 'POST',
        body: JSON.stringify(payload)
      });

      setMessage('Examination created.');
      await loadExams();

    } catch (e: any) {
      setMessage(e.message);
    }
  }

  async function deleteExam(exam: Exam) {
    const confirmed = window.confirm(
      `Delete the examination "${exam.title}" permanently?\n\nThis will also delete its saved questions, student attempts, answers, proctoring records and results. Student accounts will not be deleted. This action cannot be undone.`
    );
    if (!confirmed) return;

    try {
      await request(`/admin/exams/${exam.id}`, token, { method: 'DELETE' });
      if (questionForm.examId === exam.id) {
        setQuestionForm(current => ({ ...current, examId: '' }));
        setSavedExamQuestions([]);
      }
      setMessage('Examination and its linked data deleted.');
      await loadExams();
      await loadResults();
    } catch (e: any) {
      setMessage(e.message || 'Unable to delete examination.');
    }
  }

  async function addQuestion(e: React.FormEvent) {
    e.preventDefault();

    try {
      await request(
        `/admin/exams/${questionForm.examId}/questions`,
        token,
        {
          method: 'POST',
          body: JSON.stringify({
            ...questionForm,
            marks: Number(questionForm.marks)
          })
        }
      );

      setMessage('Question added.');
      await loadSavedExamQuestions(questionForm.examId);
      await loadExams();

    } catch (e: any) {
      setMessage(e.message);
    }
  }

  // =================================================
  // AI GENERATOR - 1 TO 100 MCQs
  // =================================================

  async function generateAI(e: React.FormEvent) {
    e.preventDefault();

    const count = Number(aiForm.count);

    if (!Number.isInteger(count) || count < 1 || count > 100) {
      setMessage('Please select between 1 and 100 questions.');
      return;
    }

    if (!aiForm.subject.trim() || !aiForm.topic.trim()) {
      setMessage('Please enter subject and topic.');
      return;
    }

    setAiGenerating(true);
    setQuestions([]);
    setAiMeta(null);
    setEditingQuestion(null);
    setMessage(`Generating ${count} MCQs. Please wait...`);

    try {
      const r = await request('/admin/ai/generate', token, {
        method: 'POST',
        body: JSON.stringify({
          ...aiForm,
          count
        })
      });

      const d = await r.json();

      if (!Array.isArray(d.questions)) {
        throw new Error('Invalid response received from AI generator.');
      }

      if (d.questions.length !== count) {
        throw new Error(
          `Requested ${count} questions, but received ${d.questions.length}.`
        );
      }

      setQuestions(d.questions);

      setAiMeta({
        requestedCount: d.requestedCount,
        generatedCount: d.generatedCount,
        totalBatches: d.totalBatches ?? Math.ceil(count / 20)
      });

      setMessage(
        `Successfully generated ${d.generatedCount} MCQs in ${d.totalBatches ?? Math.ceil(count / 20)} batches. Review the questions before saving.`
      );

    } catch (e: any) {
      setMessage(e.message);

    } finally {
      setAiGenerating(false);
    }
  }

  function updateGeneratedQuestion(
    index: number,
    field: keyof GeneratedQuestion,
    value: any
  ) {
    setQuestions(previous =>
      previous.map((q, i) =>
        i === index ? { ...q, [field]: value } : q
      )
    );
  }

  function updateGeneratedOption(
    questionIndex: number,
    optionIndex: number,
    value: string
  ) {
    setQuestions(previous =>
      previous.map((q, i) =>
        i === questionIndex
          ? {
              ...q,
              options: q.options.map((o, j) =>
                j === optionIndex ? value : o
              )
            }
          : q
      )
    );
  }

  function deleteGeneratedQuestion(index: number) {
    if (!window.confirm('Delete this generated question?')) return;

    setQuestions(previous => previous.filter((_, i) => i !== index));

    setAiMeta(previous =>
      previous
        ? {
            ...previous,
            generatedCount: Math.max(0, previous.generatedCount - 1)
          }
        : null
    );

    if (editingQuestion === index) {
      setEditingQuestion(null);
    }
  }

  async function addGenerated(
    q: GeneratedQuestion,
    examId: string,
    index: number
  ) {
    if (!examId) {
      setMessage('Please select an examination.');
      return;
    }

    if (
      !q.prompt.trim() ||
      q.options.length !== 4 ||
      q.options.some(option => !option.trim())
    ) {
      setMessage('Please complete the question and all four options.');
      return;
    }

    setSavingQuestion(index);

    try {
      await request(`/admin/exams/${examId}/questions`, token, {
        method: 'POST',
        body: JSON.stringify({
          ...q,
          marks: 1
        })
      });

      setMessage(`Question ${index + 1} added to examination.`);
      await loadSavedExamQuestions(examId);
      await loadExams();

    } catch (e: any) {
      setMessage(e.message);

    } finally {
      setSavingQuestion(null);
    }
  }

  async function addAllGenerated(examId: string) {
    if (!examId) {
      setMessage('Please select an examination.');
      return;
    }

    if (!questions.length) {
      setMessage('No generated questions available.');
      return;
    }

    if (!window.confirm(`Add all ${questions.length} questions to this examination?`)) {
      return;
    }

    setBusy(true);
    let added = 0;

    try {
      for (const q of questions) {
        await request(`/admin/exams/${examId}/questions`, token, {
          method: 'POST',
          body: JSON.stringify({
            ...q,
            marks: 1
          })
        });

        added++;
      }

      setMessage(`${added} questions successfully added to the examination.`);
      await loadSavedExamQuestions(examId);
      await loadExams();

    } catch (e: any) {
      setMessage(
        `${added} questions were added before an error occurred: ${e.message}`
      );

    } finally {
      setBusy(false);
    }
  }

  // =================================================
  // STUDENT EXAMINATION
  // =================================================

  async function startExam(exam: Exam) {
    setMessage('');

    try {
      if (exam.is_published === false) {
        throw new Error('This examination has not been published yet.');
      }

      const scheduleStatus = getExamScheduleStatus(exam, Date.now());

      if (scheduleStatus === 'invalid') {
        throw new Error('This examination has an invalid schedule.');
      }

      if (scheduleStatus === 'upcoming') {
        throw new Error(
          `This examination has not started yet. Scheduled start: ${new Date(exam.starts_at).toLocaleString()}`
        );
      }

      if (scheduleStatus === 'ended') {
        throw new Error('This examination has ended. Starting is no longer allowed.');
      }

      const r = await request(
        `/student/exams/${exam.id}/start`,
        token,
        {
          method: 'POST',
          body: '{}'
        }
      );

      const data = await r.json();

      if (data.exam.proctoringEnabled) {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: false
        });

        streamRef.current = stream;

        stream.getVideoTracks().forEach(t =>
          t.addEventListener('ended', () =>
            reportViolation('Camera Disconnected', 'Camera stream ended.')
          )
        );
      }

      setPendingExamData(data);
      setPendingExam(exam);

      setMessage(
        data.exam.proctoringEnabled
          ? 'Camera is ready. Review the preview, then tap Continue to Exam.'
          : 'Ready to begin. Tap Continue to Exam.'
      );

    } catch (e: any) {
      stopCamera();
      setPendingExam(null);
      setPendingExamData(null);

      setMessage(
        e.message ||
        'Unable to prepare the examination. Please check camera permission and try again.'
      );
    }
  }

  async function continueToExam() {
    if (!pendingExam) return;

    setMessage('');

    const data = pendingExamData;

    if (!data) {
      setMessage('Exam session was not prepared. Please start again.');
      return;
    }

    if (document.fullscreenElement) {
      try {
        const violationResponse = await request(
          `/student/sessions/${data.session.id}/violations`,
          token,
          {
            method: 'POST',
            body: JSON.stringify({
              type: 'Fullscreen Already Active',
              details: 'Browser fullscreen was already active before the student used Continue to Exam.'
            })
          }
        );

        const violationData = await violationResponse.json();

        setMessage('Proctoring event recorded: Fullscreen Already Active');

        if (violationData.submitted) {
          stopCamera();
          setPendingExam(null);
          setPendingExamData(null);

          if (document.fullscreenElement) {
            await document.exitFullscreen().catch(() => {});
          }

          await loadExams();
          await loadResults().catch(() => {});

          setMessage('Violated-AutoSubmitted');
          return;
        }

      } catch (error: any) {
        console.error('Unable to record pre-existing fullscreen violation:', error);

        setMessage(
          error.message ||
          'Unable to record the fullscreen violation. The examination has not started. Please try again.'
        );

        return;
      }

    } else {
      const examElement = document.documentElement;

      if (
        !document.fullscreenEnabled ||
        typeof examElement.requestFullscreen !== 'function'
      ) {
        setMessage(
          'Fullscreen is unavailable. Open the exam over HTTPS in the latest Chrome browser and try again.'
        );

        stopCamera();
        setPendingExam(null);
        setPendingExamData(null);

        return;
      }

      try {
        try {
          await examElement.requestFullscreen({
            navigationUI: 'hide'
          });

        } catch (optionsError) {
          console.warn(
            'Fullscreen options were rejected; retrying standard fullscreen.',
            optionsError
          );

          await examElement.requestFullscreen();
        }

      } catch (fullscreenError) {
        console.error('Fullscreen request failed:', fullscreenError);

        stopCamera();
        setPendingExam(null);
        setPendingExamData(null);

        setMessage(
          'The browser could not enter fullscreen. Please select Start Exam and try again.'
        );

        return;
      }

      if (!document.fullscreenElement) {
        stopCamera();
        setPendingExam(null);
        setPendingExamData(null);

        setMessage(
          'Fullscreen was not activated. Please try again in the latest Chrome browser.'
        );

        return;
      }
    }

    try {
      if (data.exam.proctoringEnabled && !streamRef.current) {
        throw new Error(
          'Camera is not active. Please restart the exam and allow camera access.'
        );
      }

      // Reset state for a new active session.
      finishingRef.current = false;
      setFullscreenExited(false);
      violationLock.current = false;
      submissionLock.current = false;

      setActive(data);
      setPendingExam(null);
      setPendingExamData(null);

      setAnswers(
        Object.fromEntries(
          data.answers.map((a: any) => [
            a.question_id,
            a.selected_option
          ])
        )
      );

      setQIndex(0);

      if (data.exam.proctoringEnabled) {
        startEvidenceCapture(data.session.id);
      }

    } catch (e: any) {
      stopCamera();

      setPendingExam(null);
      setPendingExamData(null);

      if (document.fullscreenElement) {
        await document.exitFullscreen().catch(() => {});
      }

      setMessage(
        e.message ||
        'Unable to start the examination. Please try again.'
      );
    }
  }

  // =================================================
  // FULLSCREEN RESTORATION
  // =================================================

  async function restoreFullscreen() {
    if (restoringFullscreen || finishingRef.current) return;

    setRestoringFullscreen(true);
    setMessage('');

    try {
      if (!document.fullscreenElement) {
        try {
          await document.documentElement.requestFullscreen({
            navigationUI: 'hide'
          });

        } catch {
          // Some browsers do not support the navigationUI option.
          await document.documentElement.requestFullscreen();
        }
      }

      if (!document.fullscreenElement) {
        throw new Error(
          'Fullscreen could not be restored. Please try again.'
        );
      }

      setFullscreenExited(false);

      setMessage(
        'Fullscreen restored. You may continue your examination.'
      );

    } catch (error: any) {
      setMessage(
        error.message ||
        'Unable to restore fullscreen. Please try again.'
      );

    } finally {
      setRestoringFullscreen(false);
    }
  }

  // =================================================
  // CAMERA EVIDENCE CAPTURE
  // =================================================

  function startEvidenceCapture(sessionId: string) {
    captureRef.current = window.setInterval(async () => {
      const video = videoRef.current;

      if (!video || video.readyState < 2 || !video.videoWidth) return;

      const canvas = document.createElement('canvas');

      canvas.width = 640;

      canvas.height = Math.round(
        640 * video.videoHeight / video.videoWidth
      );

      const ctx = canvas.getContext('2d');

      if (!ctx) return;

      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

      try {
        await request(`/student/sessions/${sessionId}/evidence`, token, {
          method: 'POST',
          body: JSON.stringify({
            imageData: canvas.toDataURL('image/jpeg', 0.55),
            mimeType: 'image/jpeg'
          })
        });

      } catch {
        // Evidence upload failure does not interrupt the examination.
      }

    }, 30000);
  }

  function stopCamera() {
    if (captureRef.current) {
      clearInterval(captureRef.current);
    }

    captureRef.current = undefined;

    streamRef.current?.getTracks().forEach(t => t.stop());
    streamRef.current = null;

    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }

  // =================================================
  // VIOLATION REPORTING
  // =================================================

  async function reportViolation(type: string, details: string) {
    if (
      !active?.session?.id ||
      violationLock.current ||
      finishingRef.current ||
      submissionLock.current
    ) {
      return;
    }

    violationLock.current = true;

    try {
      const r = await request(
        `/student/sessions/${active.session.id}/violations`,
        token,
        {
          method: 'POST',
          body: JSON.stringify({ type, details })
        }
      );

      const d = await r.json();

      if (d.submitted) {
        await finishClient();
        setMessage('Violated-AutoSubmitted');
      } else {
        setMessage(`Proctoring event recorded: ${type}`);
      }

    } catch (e: any) {
      setMessage(e.message);

    } finally {
      violationLock.current = false;
    }
  }

  // =================================================
  // SAVE ANSWER
  // =================================================

  async function saveAnswer(q: Question, option: number) {
    if (fullscreenExited) return;

    setAnswers(previous => ({
      ...previous,
      [q.id]: option
    }));

    try {
      await request(`/student/sessions/${active.session.id}/answers`, token, {
        method: 'PUT',
        body: JSON.stringify({
          questionId: q.id,
          selectedOption: option
        })
      });

    } catch (e: any) {
      setMessage(e.message);
    }
  }

  // =================================================
  // FINISH EXAMINATION
  // =================================================

  async function finishClient() {
    finishingRef.current = true;

    setFullscreenExited(false);
    setRestoringFullscreen(false);
    setShowSubmitConfirm(false);

    stopCamera();

    setActive(null);

    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => {});
    }

    await loadExams();
    await loadResults().catch(() => {});
  }

  async function submit(reason = 'Student Submitted') {
    if (!active?.session?.id || submissionLock.current) return;

    submissionLock.current = true;

    try {
      await request(
        `/student/sessions/${active.session.id}/submit`,
        token,
        {
          method: 'POST',
          body: JSON.stringify({ reason })
        }
      );

      await finishClient();
      setMessage('Submitted');

    } catch (e: any) {
      setMessage(e.message);

    } finally {
      submissionLock.current = false;
    }
  }

  // =================================================
  // PUBLISH / REPUBLISH EXAM
  // =================================================

  async function publishExam(
    id: string,
    isPublished: boolean,
    startsAt?: string,
    endsAt?: string
  ) {
    try {
      const payload: {
        isPublished: boolean;
        startsAt?: string;
        endsAt?: string;
      } = { isPublished };

      if (startsAt !== undefined || endsAt !== undefined) {
        if (!startsAt || !endsAt) {
          throw new Error(
            'Please provide both the new start and end date/time.'
          );
        }

        const startDate = new Date(startsAt);
        const endDate = new Date(endsAt);

        if (
          !Number.isFinite(startDate.getTime()) ||
          !Number.isFinite(endDate.getTime())
        ) {
          throw new Error(
            'Please enter valid examination start and end date/time.'
          );
        }

        if (endDate.getTime() <= startDate.getTime()) {
          throw new Error(
            'Exam end date/time must be later than the start date/time.'
          );
        }

        payload.startsAt = startDate.toISOString();
        payload.endsAt = endDate.toISOString();
      }

      await request(`/admin/exams/${id}/publish`, token, {
        method: 'PATCH',
        body: JSON.stringify(payload)
      });

      setMessage(
        isPublished && startsAt
          ? 'Examination republished with the new schedule.'
          : isPublished
            ? 'Examination published successfully.'
            : 'Examination unpublished.'
      );

      await loadExams();

    } catch (e: any) {
      setMessage(e.message);
    }
  }

  // =================================================
  // EXPORT RESULTS
  // =================================================

  async function exportResults(format: 'csv' | 'xlsx') {
    try {
      const r = await request(
        `/admin/results/export?format=${format}`,
        token
      );

      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');

      a.href = url;
      a.download = `exam-results.${format}`;
      a.click();

      URL.revokeObjectURL(url);

    } catch (e: any) {
      setMessage(e.message);
    }
  }

  // =================================================
  // AUTHENTICATION SCREEN
  // =================================================

  if (!token || !user) {
    return (
      <main className="auth-shell">
        <section className="brand-panel">
          <div className="brand-mark">EX</div>
          <p className="eyebrow">ACADEMIC ASSESSMENT PLATFORM</p>

          <h1>
            AI-powered examinations.
            <br />
            Reliable results.
          </h1>

          <p className="muted light">
            Create assessments, conduct scheduled tests, and review results
            from one secure workspace.
          </p>

          <div className="feature-list">
            <span>✓ AI-assisted MCQ creation</span>
            <span>✓ OTP-based student access</span>
            <span>✓ Webcam and full-screen checks</span>
            <span>✓ Automated results and exports</span>
          </div>
        </section>

        <section className="auth-card">
          <div className="tabs">
            <button
              type="button"
              className={`tab ${authMode === 'register' ? 'active' : ''}`}
              onClick={() => {
                setAuthMode('register');
                setMessage('');
              }}
            >
              Student Registration
            </button>

            <button
              type="button"
              className={`tab ${authMode === 'student' ? 'active' : ''}`}
              onClick={() => {
                setAuthMode('student');
                setMessage('');
              }}
            >
              Student Login
            </button>

            <button
              type="button"
              className={`tab ${authMode === 'admin' ? 'active' : ''}`}
              onClick={() => {
                setAuthMode('admin');
                setMessage('');
              }}
            >
              Admin Login
            </button>
          </div>

          {authMode === 'register' && (
            <form onSubmit={studentRegister}>
              <h2>Student registration</h2>

              <p className="muted">
                Register your academic details before accessing examinations.
              </p>

              <div className="form-grid">
                <label>
                  Full name
                  <input
                    required
                    autoComplete="name"
                    value={registration.name}
                    onChange={e =>
                      setRegistration({
                        ...registration,
                        name: e.target.value
                      })
                    }
                    placeholder="Enter your full name"
                  />
                </label>

                <label>
                  Roll number
                  <input
                    required
                    value={registration.rollNumber}
                    onChange={e =>
                      setRegistration({
                        ...registration,
                        rollNumber: e.target.value
                      })
                    }
                    placeholder="Enter roll number"
                  />
                </label>

                <label>
                  Course
                  <select
                    required
                    value={registration.course}
                    onChange={e =>
                      setRegistration({
                        ...registration,
                        course: e.target.value
                      })
                    }
                  >
                    {COURSE_OPTIONS.map(course => (
                      <option key={course} value={course}>
                        {course}
                      </option>
                    ))}
                  </select>
                </label>

                <label>
                  Passing year
                  <input
                    type="number"
                    min="2000"
                    max="2100"
                    required
                    value={registration.passingYear}
                    onChange={e =>
                      setRegistration({
                        ...registration,
                        passingYear: e.target.value
                      })
                    }
                  />
                </label>

                <label>
                  Section
                  <select
                    required
                    value={registration.section}
                    onChange={e =>
                      setRegistration({
                        ...registration,
                        section: e.target.value
                      })
                    }
                  >
                    <option value="A">A</option>
                    <option value="B">B</option>
                    <option value="C">C</option>
                    <option value="None">None</option>
                  </select>
                </label>

                <label>
                  Email address
                  <input
                    type="email"
                    required
                    autoComplete="email"
                    value={registration.email}
                    onChange={e =>
                      setRegistration({
                        ...registration,
                        email: e.target.value
                      })
                    }
                    placeholder="Enter your email address"
                  />
                </label>
              </div>

              <button
                type="submit"
                className="primary"
                disabled={busy}
              >
                {busy ? 'Registering...' : 'Register'}
              </button>

              <p className="tiny">
                You can use an email address from any email provider.
                Your roll number and email address must be unique.
              </p>
            </form>
          )}

          {authMode === 'student' && (
            <>
              <h2>Student login</h2>

              <p className="muted">
                Enter the roll number and email address used during registration.
              </p>

              <form onSubmit={studentRequestOtp}>
                <label>
                  Roll number
                  <input
                    required
                    value={login.rollNumber}
                    onChange={e => {
                      setLogin({
                        ...login,
                        rollNumber: e.target.value
                      });
                      setOtpSent(false);
                    }}
                    placeholder="Enter registered roll number"
                  />
                </label>

                <label>
                  Registered email address
                  <input
                    type="email"
                    required
                    value={login.email}
                    onChange={e => {
                      setLogin({
                        ...login,
                        email: e.target.value
                      });
                      setOtpSent(false);
                    }}
                    placeholder="Enter registered email"
                  />
                </label>

                <button
                  type="submit"
                  className="secondary"
                  disabled={busy}
                >
                  {busy ? 'Sending OTP...' : 'Send OTP'}
                </button>
              </form>

              {otpSent && (
                <form onSubmit={studentVerify} className="otp-form">
                  <label>
                    Email OTP
                    <input
                      inputMode="numeric"
                      maxLength={6}
                      minLength={6}
                      pattern="[0-9]{6}"
                      required
                      value={login.otp}
                      onChange={e =>
                        setLogin({
                          ...login,
                          otp: e.target.value.replace(/\D/g, '').slice(0, 6)
                        })
                      }
                      placeholder="Enter 6-digit OTP"
                    />
                  </label>

                  <button
                    type="submit"
                    className="primary"
                    disabled={busy}
                  >
                    {busy ? 'Verifying...' : 'Verify & continue'}
                  </button>
                </form>
              )}

              <p className="tiny">
                Not registered yet? Select Student Registration above.
              </p>
            </>
          )}

          {authMode === 'admin' && (
            <form onSubmit={adminSignIn}>
              <h2>Admin sign in</h2>

              <label>
                Email
                <input
                  type="email"
                  required
                  autoComplete="username"
                  value={adminLogin.email}
                  onChange={e =>
                    setAdminLogin({
                      ...adminLogin,
                      email: e.target.value
                    })
                  }
                />
              </label>

              <label>
                Password
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  value={adminLogin.password}
                  onChange={e =>
                    setAdminLogin({
                      ...adminLogin,
                      password: e.target.value
                    })
                  }
                />
              </label>

              <button
                type="submit"
                className="primary"
                disabled={busy}
              >
                {busy ? 'Signing in...' : 'Sign in'}
              </button>
            </form>
          )}

          {message && <p className="notice">{message}</p>}

          <p className="tiny">
            By continuing, you confirm that you have read the examination
            and camera-proctoring notice.
          </p>
        </section>
      </main>
    );
  }

  // =================================================
  // LIVE EXAMINATION SCREEN
  // =================================================

  if (active) {
    const current = active.questions[qIndex] as Question | undefined;
    const unansweredQuestions = active.questions
      .map((question: Question, index: number) => ({
        id: question.id,
        number: index + 1
      }))
      .filter((question: { id: string; number: number }) => answers[question.id] === undefined);
    const unansweredCount = unansweredQuestions.length;

    return (
      <main className="exam-shell">

        {/* BLOCKING FULLSCREEN WARNING */}

        {fullscreenExited && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="fullscreen-warning-title"
            onKeyDown={e => {
              if (e.key !== 'Tab') {
                e.preventDefault();
                e.stopPropagation();
              }
            }}
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 99999,
              background: 'rgba(0, 0, 0, 0.88)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '20px'
            }}
          >
            <section
              className="panel"
              style={{
                width: '100%',
                maxWidth: '480px',
                textAlign: 'center',
                padding: '2rem'
              }}
            >
              <h2
                id="fullscreen-warning-title"
                style={{ color: '#dc2626' }}
              >
                Fullscreen Mode Required
              </h2>

              <p>
                You have exited fullscreen mode during the examination.
              </p>

              <p>
                This incident has been recorded as a proctoring violation.
                You cannot continue until fullscreen mode is restored.
              </p>

              {message && (
                <p className="notice">{message}</p>
              )}

              <button
                type="button"
                className="primary"
                disabled={restoringFullscreen}
                onClick={restoreFullscreen}
              >
                {restoringFullscreen
                  ? 'Restoring Fullscreen...'
                  : 'Return to Fullscreen'}
              </button>
            </section>
          </div>
        )}

        {showSubmitConfirm && !fullscreenExited && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="submit-confirm-title"
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 90000,
              background: 'rgba(0, 0, 0, 0.78)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '20px'
            }}
          >
            <section
              className="panel"
              style={{
                width: '100%',
                maxWidth: '520px',
                padding: '2rem',
                textAlign: 'center'
              }}
            >
              <h2 id="submit-confirm-title">Confirm Examination Submission</h2>
              <p>Are you sure you want to submit your examination?</p>
              {unansweredCount > 0 ? (
                <>
                  <p className="warning">
                    You have {unansweredCount} unanswered question(s).
                  </p>
                  <p className="tiny">
                    Unanswered: {unansweredQuestions
                      .map((question: { id: string; number: number }) => `Q${question.number}`)
                      .join(', ')}
                  </p>
                </>
              ) : (
                <p className="notice">You have answered all questions.</p>
              )}
              <p className="tiny">
                Your examination will be submitted only after you select “Yes, Submit”.
                This confirmation stays inside the exam fullscreen page.
              </p>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'center',
                  gap: '0.75rem',
                  flexWrap: 'wrap',
                  marginTop: '1.25rem'
                }}
              >
                <button
                  type="button"
                  className="secondary"
                  onClick={() => setShowSubmitConfirm(false)}
                >
                  Cancel
                </button>
                {unansweredCount > 0 && (
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => {
                      setShowSubmitConfirm(false);
                      setQIndex(unansweredQuestions[0].number - 1);
                    }}
                  >
                    Review unanswered
                  </button>
                )}
                <button
                  type="button"
                  className="danger"
                  disabled={submissionLock.current}
                  onClick={() => {
                    setShowSubmitConfirm(false);
                    void submit();
                  }}
                >
                  Yes, Submit
                </button>
              </div>
            </section>
          </div>
        )}

        <header className="exam-top">
          <div>
            <p className="eyebrow">LIVE EXAMINATION</p>
            <h2>{active.exam.title}</h2>
          </div>

          <div className="timer">
            {Math.floor(remaining / 60).toString().padStart(2, '0')}:
            {(remaining % 60).toString().padStart(2, '0')}
          </div>

          <button
            type="button"
            className="danger"
            disabled={fullscreenExited || submissionLock.current}
            onClick={() => setShowSubmitConfirm(true)}
          >
            Submit test
          </button>
        </header>

        <div className="exam-layout">
          <section className="question-card">
            <div className="question-meta">
              <span>
                Question {qIndex + 1} of {active.questions.length}
              </span>

              <span>{current?.marks} mark(s)</span>
            </div>

            <QuestionPrompt text={current?.prompt} />

            <div className="options">
              {current?.options.map((opt: string, i: number) => (
                <button
                  key={i}
                  disabled={fullscreenExited}
                  className={`option ${
                    current && answers[current.id] === i ? 'selected' : ''
                  }`}
                  onClick={() => current && saveAnswer(current, i)}
                >
                  <b>{String.fromCharCode(65 + i)}</b>
                  {opt}
                </button>
              ))}
            </div>

            <div className="question-actions">
              <button
                className="secondary"
                disabled={qIndex === 0 || fullscreenExited}
                onClick={() => setQIndex(qIndex - 1)}
              >
                Previous
              </button>

              <button
                className="primary"
                disabled={
                  qIndex === active.questions.length - 1 ||
                  fullscreenExited
                }
                onClick={() => setQIndex(qIndex + 1)}
              >
                Next question
              </button>
            </div>
          </section>

          <aside className="exam-side">
            <div className="camera-box">
              <video ref={videoRef} autoPlay muted playsInline />
              <small>Camera preview · periodic evidence capture</small>
            </div>

            <h3>Question navigator</h3>

            <div className="number-grid">
              {active.questions.map((q: Question, i: number) => (
                <button
                  key={q.id}
                  disabled={fullscreenExited}
                  className={
                    i === qIndex
                      ? 'current'
                      : answers[q.id] !== undefined
                        ? 'answered'
                        : ''
                  }
                  onClick={() => setQIndex(i)}
                >
                  {i + 1}
                </button>
              ))}
            </div>

            <p className="tiny">
              Answered: {Object.keys(answers).length} / {active.questions.length}
            </p>

            <p className="warning">
              Keep your face visible and remain in full-screen mode.
              A configured violation may submit your test automatically.
            </p>
          </aside>
        </div>

      </main>
    );
  }

  // =================================================
  // CAMERA READY / WAITING FOR SECOND USER TAP
  // =================================================

  if (pendingExam) {
    return (
      <main className="exam-shell">
        <section
          className="panel"
          style={{
            maxWidth: '640px',
            margin: '8vh auto',
            padding: '2rem'
          }}
        >
          <p className="eyebrow">EXAMINATION SETUP</p>

          <h2>{pendingExam.title}</h2>

          <p className="muted">
            {streamRef.current
              ? 'Camera is active. Check the preview, then continue to the examination.'
              : 'Camera proctoring is not required for this examination. You can continue.'}
          </p>

          {streamRef.current && (
            <div
              className="camera-box"
              style={{
                maxWidth: '360px',
                margin: '1rem auto'
              }}
            >
              <video ref={videoRef} autoPlay muted playsInline />
              <small>Camera preview</small>
            </div>
          )}

          <p className="tiny">
            Tap Continue to Exam to enter fullscreen. The examination timer starts
            only after the server successfully starts your session.
          </p>

          <button
            type="button"
            className="primary"
            onClick={continueToExam}
          >
            Continue to Exam
          </button>

          <button
            type="button"
            className="secondary"
            onClick={() => {
              stopCamera();
              setPendingExam(null);
              setPendingExamData(null);
              setMessage('Exam preparation cancelled.');
            }}
            style={{ marginLeft: '0.75rem' }}
          >
            Cancel
          </button>
        </section>
      </main>
    );
  }

  // =================================================
  // MAIN APPLICATION
  // =================================================

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="brand-small">
          <span className="brand-mark">EX</span>
          <b>ExamFlow</b>
        </div>

        <div className="user-mini">
          <div className="avatar">{user.name?.[0] || 'U'}</div>

          <div>
            <b>{user.name}</b>
            <small>{user.role}</small>
          </div>
        </div>

        <nav>
          {(isAdmin
            ? ['dashboard', 'exams', 'create', 'questions', 'ai', 'results']
            : ['dashboard', 'exams']
          ).map(x => (
            <button
              className={tab === x ? 'nav-active' : ''}
              onClick={() => setTab(x)}
              key={x}
            >
              {x === 'ai' ? 'AI generator' : x[0].toUpperCase() + x.slice(1)}
            </button>
          ))}
        </nav>

        <button className="logout" onClick={logout}>
          Sign out
        </button>
      </aside>

      <section className="workspace">
        <header className="page-header">
          <div>
            <p className="eyebrow">
              {isAdmin ? 'ADMINISTRATION' : 'STUDENT PORTAL'}
            </p>

            <h1>
              {tab === 'dashboard'
                ? 'Dashboard'
                : tab === 'ai'
                  ? 'AI question generator'
                  : tab[0].toUpperCase() + tab.slice(1)}
            </h1>
          </div>

          <div className="header-user">{user.email}</div>
        </header>

        {message && (
          <div className="notice global-notice">
            {message}
            <button onClick={() => setMessage('')}>×</button>
          </div>
        )}

        {tab === 'dashboard' && (
          <>
            <div className="welcome">
              <div>
                <h2>
                  {isAdmin ? 'Examination overview' : `Welcome, ${user.name}`}
                </h2>

                <p>
                  {isAdmin
                    ? 'Manage scheduled assessments and review student performance.'
                    : 'Your assigned examinations will appear below.'}
                </p>
              </div>

              <span className="status-pill">System ready</span>
            </div>

            <div className="stats-grid">
              <div className="stat-card">
                <span>Examinations</span>
                <strong>{exams.length}</strong>
              </div>

              <div className="stat-card">
                <span>
                  {isAdmin ? 'Submitted results' : 'Available tests'}
                </span>

                <strong>
                  {isAdmin
                    ? results.length
                    : exams.filter(e =>
                        !e.session_status &&
                        e.is_published !== false &&
                        getExamScheduleStatus(e, clockNow) === 'available'
                      ).length}
                </strong>
              </div>

              <div className="stat-card">
                <span>Published</span>
                <strong>
                  {exams.filter(e => e.is_published).length}
                </strong>
              </div>

              <div className="stat-card">
                <span>Pass rate</span>
                <strong>
                  {isAdmin && results.length
                    ? `${Math.round(
                        results.filter(r => r.result_status === 'Pass').length /
                          results.length *
                          100
                      )}%`
                    : '—'}
                </strong>
              </div>
            </div>

            <ExamList
              exams={exams}
              isAdmin={isAdmin}
              now={clockNow}
              onPublish={publishExam}
              onDelete={deleteExam}
              onStart={startExam}
            />
          </>
        )}

        {tab === 'exams' && (
          <ExamList
            exams={exams}
            isAdmin={isAdmin}
            now={clockNow}
            onPublish={publishExam}
            onDelete={deleteExam}
            onStart={startExam}
          />
        )}

        {tab === 'create' && isAdmin && (
          <section className="panel">
            <h2>Create examination</h2>

            <form onSubmit={createExam} className="form-grid">
              <label>
                Examination title
                <input
                  required
                  value={examForm.title}
                  onChange={e =>
                    setExamForm({
                      ...examForm,
                      title: e.target.value
                    })
                  }
                />
              </label>

              <label>
                Description
                <input
                  value={examForm.description}
                  onChange={e =>
                    setExamForm({
                      ...examForm,
                      description: e.target.value
                    })
                  }
                />
              </label>

              <label>
                Course
                <select
                  required
                  value={examForm.course}
                  onChange={e =>
                    setExamForm({
                      ...examForm,
                      course: e.target.value
                    })
                  }
                >
                  <option value="">Select Course</option>

                  {COURSE_OPTIONS.map(course => (
                    <option key={course} value={course}>
                      {course}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                Passing year
                <input
                  type="number"
                  value={examForm.passingYear}
                  onChange={e =>
                    setExamForm({
                      ...examForm,
                      passingYear: e.target.value
                    })
                  }
                />
              </label>

              <label>
                Section
                <select
                  value={examForm.section}
                  onChange={e =>
                    setExamForm({
                      ...examForm,
                      section: e.target.value
                    })
                  }
                >
                  <option>A</option>
                  <option>B</option>
                  <option>C</option>
                  <option>None</option>
                </select>
              </label>

              <label>
                Start date/time
                <input
                  type="datetime-local"
                  required
                  value={examForm.startsAt}
                  onChange={e =>
                    setExamForm({
                      ...examForm,
                      startsAt: e.target.value
                    })
                  }
                />
              </label>

              <label>
                End date/time
                <input
                  type="datetime-local"
                  required
                  value={examForm.endsAt}
                  onChange={e =>
                    setExamForm({
                      ...examForm,
                      endsAt: e.target.value
                    })
                  }
                />
              </label>

              <label>
                Duration (minutes)
                <input
                  type="number"
                  min="1"
                  value={examForm.durationMinutes}
                  onChange={e =>
                    setExamForm({
                      ...examForm,
                      durationMinutes: e.target.value
                    })
                  }
                />
              </label>

              <label>
                Max violations (0 = immediate submit)
                <input
                  type="number"
                  min="0"
                  value={examForm.maxViolations}
                  onChange={e =>
                    setExamForm({
                      ...examForm,
                      maxViolations: e.target.value
                    })
                  }
                />
              </label>

              <label className="check">
                <input
                  type="checkbox"
                  checked={examForm.proctoringEnabled}
                  onChange={e =>
                    setExamForm({
                      ...examForm,
                      proctoringEnabled: e.target.checked
                    })
                  }
                />
                Enable webcam proctoring
              </label>

              <label className="check">
                <input
                  type="checkbox"
                  checked={examForm.autoSubmitOnViolation}
                  onChange={e =>
                    setExamForm({
                      ...examForm,
                      autoSubmitOnViolation: e.target.checked
                    })
                  }
                />
                Auto-submit on configured violation
              </label>

              <label className="check">
                <input
                  type="checkbox"
                  checked={examForm.isPublished}
                  onChange={e =>
                    setExamForm({
                      ...examForm,
                      isPublished: e.target.checked
                    })
                  }
                />
                Publish immediately
              </label>

              <button className="primary">
                Create examination
              </button>
            </form>
          </section>
        )}

        {tab === 'questions' && isAdmin && (
          <section className="panel">
            <h2>Add MCQ manually</h2>

            <form className="form-grid" onSubmit={addQuestion}>
              <label>
                Examination
                <select
                  required
                  value={questionForm.examId}
                  onChange={e =>
                    setQuestionForm({
                      ...questionForm,
                      examId: e.target.value
                    })
                  }
                >
                  <option value="">Select examination</option>

                  {exams.map(e => (
                    <option value={e.id} key={e.id}>
                      {e.title}
                    </option>
                  ))}
                </select>
              </label>

              <label className="wide">
                Question
                <input
                  required
                  value={questionForm.prompt}
                  onChange={e =>
                    setQuestionForm({
                      ...questionForm,
                      prompt: e.target.value
                    })
                  }
                />
              </label>

              {questionForm.options.map((o, i) => (
                <label key={i}>
                  Option {String.fromCharCode(65 + i)}
                  <input
                    required
                    value={o}
                    onChange={e =>
                      setQuestionForm({
                        ...questionForm,
                        options: questionForm.options.map((x, j) =>
                          j === i ? e.target.value : x
                        )
                      })
                    }
                  />
                </label>
              ))}

              <label>
                Correct option
                <select
                  value={questionForm.correctOption}
                  onChange={e =>
                    setQuestionForm({
                      ...questionForm,
                      correctOption: Number(e.target.value)
                    })
                  }
                >
                  {[0, 1, 2, 3].map(i => (
                    <option value={i} key={i}>
                      {String.fromCharCode(65 + i)}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                Marks
                <input
                  type="number"
                  min="0.1"
                  step="0.1"
                  value={questionForm.marks}
                  onChange={e =>
                    setQuestionForm({
                      ...questionForm,
                      marks: e.target.value
                    })
                  }
                />
              </label>

              <label className="wide">
                Explanation
                <input
                  value={questionForm.explanation}
                  onChange={e =>
                    setQuestionForm({
                      ...questionForm,
                      explanation: e.target.value
                    })
                  }
                />
              </label>

              <button className="primary">
                Add question
              </button>
            </form>

            <div className="panel-heading" style={{ marginTop: '2rem' }}>
              <div>
                <h2>Saved examination questions</h2>
                <p className="muted">
                  {questionForm.examId
                    ? `${savedExamQuestions.length} question(s) saved · Total marks: ${savedExamQuestions.reduce((sum, q) => sum + Number(q.marks || 0), 0)}`
                    : 'Select an examination to view its saved questions.'}
                </p>
              </div>
              {questionForm.examId && (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => loadSavedExamQuestions(questionForm.examId)}
                  disabled={savedQuestionsLoading}
                >
                  {savedQuestionsLoading ? 'Loading...' : 'Refresh questions'}
                </button>
              )}
            </div>

            {questionForm.examId && (
              savedQuestionsLoading ? (
                <p className="muted">Loading saved questions...</p>
              ) : savedExamQuestions.length === 0 ? (
                <p className="muted">No questions have been added to this examination yet.</p>
              ) : (
                <div style={{ overflowX: 'auto' }}>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Question</th>
                        <th>Correct answer</th>
                        <th>Difficulty</th>
                        <th>Marks</th>
                      </tr>
                    </thead>
                    <tbody>
                      {savedExamQuestions.map((q, index) => (
                        <tr key={q.id}>
                          <td>{q.question_order || index + 1}</td>
                          <td><QuestionPrompt text={q.prompt} /></td>
                          <td>{q.options?.[q.correct_option] ?? '—'}</td>
                          <td>{q.difficulty || '—'}</td>
                          <td>{q.marks}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            )}
          </section>
        )}

        {/* AI GENERATOR */}

        {tab === 'ai' && isAdmin && (
          <section className="panel">
            <div className="panel-heading">
              <div>
                <h2>Generate MCQs with AI</h2>

                <p className="muted">
                  Generate between 1 and 100 questions in one request.
                </p>
              </div>

              <span className="status-pill">Maximum 100</span>
            </div>

            <form className="form-grid" onSubmit={generateAI}>
              <label>
                Subject
                <input
                  required
                  value={aiForm.subject}
                  onChange={e =>
                    setAiForm({
                      ...aiForm,
                      subject: e.target.value
                    })
                  }
                />
              </label>

              <label>
                Topic
                <input
                  required
                  value={aiForm.topic}
                  onChange={e =>
                    setAiForm({
                      ...aiForm,
                      topic: e.target.value
                    })
                  }
                />
              </label>

              <label>
                Number of questions (1–100)
                <input
                  type="number"
                  min="1"
                  max="100"
                  required
                  value={aiForm.count}
                  disabled={aiGenerating}
                  onChange={e => {
                    setAiForm({
                      ...aiForm,
                      count: e.target.value
                    });
                  }}
                  onBlur={() => {
                    const n = Number(aiForm.count);

                    if (aiForm.count === '') return;

                    setAiForm({
                      ...aiForm,
                      count: String(
                        Math.min(
                          100,
                          Math.max(1, Number.isFinite(n) ? n : 1)
                        )
                      )
                    });
                  }}
                />

                <small className="muted">
                  Select any number from 1 to 100.
                </small>
              </label>

              <label>
                Difficulty
                <select
                  value={aiForm.difficulty}
                  disabled={aiGenerating}
                  onChange={e =>
                    setAiForm({
                      ...aiForm,
                      difficulty: e.target.value
                    })
                  }
                >
                  <option>Mixed</option>
                  <option>Easy</option>
                  <option>Medium</option>
                  <option>Hard</option>
                </select>
              </label>

              <button
                className="primary"
                disabled={aiGenerating || busy}
              >
                {aiGenerating ? 'Generating MCQs...' : 'Generate questions'}
              </button>
            </form>

            {aiGenerating && (
              <div className="notice">
                <strong>AI generation in progress</strong>

                <p>
                  Your questions are being generated in batches of 20.
                  Please keep this page open until generation completes.
                </p>

                <p className="tiny">
                  The backend returns the complete result after all batches
                  have been validated.
                </p>
              </div>
            )}

            {aiMeta && (
              <div className="stats-grid">
                <div className="stat-card">
                  <span>Requested</span>
                  <strong>{aiMeta.requestedCount}</strong>
                </div>

                <div className="stat-card">
                  <span>Generated</span>
                  <strong>{aiMeta.generatedCount}</strong>
                </div>

                <div className="stat-card">
                  <span>Batches</span>
                  <strong>{aiMeta.totalBatches}</strong>
                </div>
              </div>
            )}

            {questions.length > 0 && (
              <>
                <div className="panel-heading">
                  <div>
                    <h2>Generated question review</h2>

                    <p className="muted">
                      Review the correct answer and explanation.
                      Edit or delete questions before adding them.
                    </p>
                  </div>

                  <strong>{questions.length} MCQs</strong>
                </div>

                <div className="form-grid">
                  <label>
                    Add all questions to examination

                    <select
                      id="bulkExamSelect"
                      defaultValue=""
                    >
                      <option value="">Select examination</option>

                      {exams.map(x => (
                        <option key={x.id} value={x.id}>
                          {x.title}
                        </option>
                      ))}
                    </select>
                  </label>

                  <button
                    type="button"
                    className="primary"
                    disabled={busy}
                    onClick={() => {
                      const select = document.getElementById(
                        'bulkExamSelect'
                      ) as HTMLSelectElement;

                      addAllGenerated(select.value);
                    }}
                  >
                    {busy ? 'Adding questions...' : 'Add all questions'}
                  </button>
                </div>

                {questions.map((q, i) => (
                  <article className="generated-q" key={i}>
                    <div className="panel-heading">
                      <div>
                        <b>Q{i + 1}.</b>
                        <QuestionPrompt text={q.prompt} />
                      </div>

                      <span className="muted">
                        {q.difficulty}
                      </span>
                    </div>

                    {editingQuestion === i ? (
                      <>
                        <label>
                          Question
                          <textarea
                            rows={3}
                            value={q.prompt}
                            onChange={e =>
                              updateGeneratedQuestion(
                                i,
                                'prompt',
                                e.target.value
                              )
                            }
                          />
                        </label>

                        {q.options.map((o, j) => (
                          <label key={j}>
                            Option {String.fromCharCode(65 + j)}

                            <input
                              value={o}
                              onChange={e =>
                                updateGeneratedOption(i, j, e.target.value)
                              }
                            />
                          </label>
                        ))}

                        <label>
                          Correct answer
                          <select
                            value={q.correctOption}
                            onChange={e =>
                              updateGeneratedQuestion(
                                i,
                                'correctOption',
                                Number(e.target.value)
                              )
                            }
                          >
                            {[0, 1, 2, 3].map(j => (
                              <option key={j} value={j}>
                                {String.fromCharCode(65 + j)}
                              </option>
                            ))}
                          </select>
                        </label>

                        <label>
                          Explanation
                          <textarea
                            rows={2}
                            value={q.explanation}
                            onChange={e =>
                              updateGeneratedQuestion(
                                i,
                                'explanation',
                                e.target.value
                              )
                            }
                          />
                        </label>

                        <label>
                          Difficulty
                          <select
                            value={q.difficulty}
                            onChange={e =>
                              updateGeneratedQuestion(
                                i,
                                'difficulty',
                                e.target.value
                              )
                            }
                          >
                            <option>Easy</option>
                            <option>Medium</option>
                            <option>Hard</option>
                          </select>
                        </label>

                        <button
                          type="button"
                          className="primary"
                          onClick={() => setEditingQuestion(null)}
                        >
                          Save edits
                        </button>
                      </>
                    ) : (
                      <>
                        <ol type="A">
                          {q.options.map((o, j) => (
                            <li key={j}>
                              {o}
                              {q.correctOption === j ? ' ✓ Correct answer' : ''}
                            </li>
                          ))}
                        </ol>

                        <p className="tiny">
                          <strong>Topic:</strong> {q.topic}
                        </p>

                        <p className="tiny">
                          <strong>Explanation:</strong> {q.explanation}
                        </p>

                        <div className="question-actions">
                          <button
                            type="button"
                            className="secondary"
                            onClick={() => setEditingQuestion(i)}
                          >
                            Edit
                          </button>

                          <button
                            type="button"
                            className="danger"
                            onClick={() => deleteGeneratedQuestion(i)}
                          >
                            Delete
                          </button>
                        </div>
                      </>
                    )}

                    <label>
                      Add this question to examination

                      <select
                        defaultValue=""
                        onChange={e => {
                          const examId = e.target.value;
                          e.target.value = '';

                          if (examId) {
                            addGenerated(q, examId, i);
                          }
                        }}
                      >
                        <option value="">Select examination</option>

                        {exams.map(x => (
                          <option key={x.id} value={x.id}>
                            {x.title}
                          </option>
                        ))}
                      </select>
                    </label>

                    {savingQuestion === i && (
                      <p className="tiny">Saving question...</p>
                    )}
                  </article>
                ))}
              </>
            )}
          </section>
        )}

        {/* RESULTS */}

        {tab === 'results' && isAdmin && (
          <section className="panel">
            <div className="panel-heading">
              <h2>Examination results</h2>

              <div>
                <button
                  className="secondary"
                  onClick={() => exportResults('csv')}
                >
                  Export CSV
                </button>

                {' '}

                <button
                  className="primary"
                  onClick={() => exportResults('xlsx')}
                >
                  Export Excel
                </button>
              </div>
            </div>

            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    {[
                      'Student',
                      'Roll no.',
                      'Course',
                      'Exam',
                      'Marks',
                      '%',
                      'Result',
                      'Violations',
                      'Submission'
                    ].map(x => (
                      <th key={x}>{x}</th>
                    ))}
                  </tr>
                </thead>

                <tbody>
                  {results.map((r, i) => (
                    <tr key={i}>
                      <td>{r.name}</td>
                      <td>{r.roll_number}</td>
                      <td>{r.course}</td>
                      <td>{r.exam_title}</td>

                      <td>
                        {r.obtained_marks}/{r.total_marks}
                      </td>

                      <td>
                        {Number(r.percentage).toFixed(1)}%
                      </td>

                      <td>
                        <span
                          className={
                            r.result_status === 'Pass' ? 'pass' : 'fail'
                          }
                        >
                          {r.result_status}
                        </span>
                      </td>

                      <td>{r.violation_count}</td>
                      <td>{r.submission_status || r.submission_reason || 'Submitted'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {!results.length && (
                <p className="muted">No submitted results yet.</p>
              )}
            </div>
          </section>
        )}
      </section>
    </main>
  );
}

// =====================================================
// EXAM LIST COMPONENT
// =====================================================

function ExamList({
  exams,
  isAdmin,
  now,
  onPublish,
  onDelete,
  onStart
}: {
  exams: Exam[];
  isAdmin: boolean;
  now: number;
  onPublish: (
    id: string,
    isPublished: boolean,
    startsAt?: string,
    endsAt?: string
  ) => void;
  onDelete: (exam: Exam) => void;
  onStart: (e: Exam) => void;
}) {
  const [editingScheduleId, setEditingScheduleId] = useState<string | null>(null);
  const [newStartsAt, setNewStartsAt] = useState('');
  const [newEndsAt, setNewEndsAt] = useState('');

  function openRepublish(exam: Exam) {
    setEditingScheduleId(exam.id);
    setNewStartsAt(toDateTimeLocal(exam.starts_at));
    setNewEndsAt(toDateTimeLocal(exam.ends_at));
  }

  function submitRepublish(event: React.FormEvent, examId: string) {
    event.preventDefault();

    onPublish(examId, true, newStartsAt, newEndsAt);

    setEditingScheduleId(null);
  }

  return (
    <section className="panel">
      <div className="panel-heading">
        <h2>
          {isAdmin
            ? 'Examination management'
            : 'Available examinations'}
        </h2>

        <span className="muted">{exams.length} total</span>
      </div>

      <div className="exam-list">
        {exams.map(e => {
          const scheduleStatus = getExamScheduleStatus(e, now);

          return (
            <article className="exam-row" key={e.id}>
              <div className="exam-icon">MCQ</div>

              <div className="exam-info">
                <b>{e.title}</b>

                <p>
                  {e.course} · {e.passing_year} · Section {e.section} ·{' '}
                  {e.question_count || 0} questions
                </p>

                <small>
                  {new Date(e.starts_at).toLocaleString()} –{' '}
                  {new Date(e.ends_at).toLocaleString()} ·{' '}
                  {e.duration_minutes} min
                </small>
              </div>

              <div className="exam-actions">
                {isAdmin ? (
                  <>
                    <span
                      className={
                        e.is_published ? 'status-pill' : 'muted'
                      }
                    >
                      {e.is_published ? 'Published' : 'Draft'}
                    </span>

                    {e.is_published ? (
                      <>
                        <button
                          type="button"
                          className="secondary"
                          onClick={() => openRepublish(e)}
                        >
                          Republish / Change schedule
                        </button>

                        <button
                          type="button"
                          className="secondary"
                          onClick={() => onPublish(e.id, false)}
                        >
                          Unpublish
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => onPublish(e.id, true)}
                      >
                        Publish
                      </button>
                    )}
                    <button
                      type="button"
                      className="danger"
                      onClick={() => onDelete(e)}
                    >
                      Delete examination
                    </button>
                  </>
                ) : e.session_status === 'submitted' ? (
                  <button className="secondary" disabled>
                    {e.student_display_status || e.session_submission_status || 'Submitted'}
                  </button>
                ) : e.is_published === false ? (
                  <button className="secondary" disabled>
                    Not Published
                  </button>
                ) : scheduleStatus === 'upcoming' ? (
                  <button className="secondary" disabled>
                    Starts at {new Date(e.starts_at).toLocaleString()}
                  </button>
                ) : scheduleStatus === 'ended' ? (
                  <button className="danger" disabled>
                    Exam Ended
                  </button>
                ) : scheduleStatus === 'invalid' ? (
                  <button className="secondary" disabled>
                    Unavailable
                  </button>
                ) : (
                  <button
                    className="primary"
                    onClick={() => onStart(e)}
                  >
                    START EXAM
                  </button>
                )}
              </div>

              {isAdmin && editingScheduleId === e.id && (
                <form
                  className="form-grid"
                  style={{
                    gridColumn: '1 / -1',
                    marginTop: '1rem'
                  }}
                  onSubmit={event => submitRepublish(event, e.id)}
                >
                  <h3 className="wide">
                    Republish examination with a new schedule
                  </h3>

                  <label>
                    New start date/time
                    <input
                      type="datetime-local"
                      required
                      value={newStartsAt}
                      onChange={event => setNewStartsAt(event.target.value)}
                    />
                  </label>

                  <label>
                    New end date/time
                    <input
                      type="datetime-local"
                      required
                      value={newEndsAt}
                      onChange={event => setNewEndsAt(event.target.value)}
                    />
                  </label>

                  <div
                    className="wide"
                    style={{
                      display: 'flex',
                      gap: '0.75rem',
                      flexWrap: 'wrap'
                    }}
                  >
                    <button type="submit" className="primary">
                      Confirm Republish
                    </button>

                    <button
                      type="button"
                      className="secondary"
                      onClick={() => setEditingScheduleId(null)}
                    >
                      Cancel
                    </button>
                  </div>

                  <p className="muted wide">
                    Republishing creates a new exam attempt window.
                    Previous submitted attempts remain preserved.
                  </p>
                </form>
              )}
            </article>
          );
        })}

        {!exams.length && (
          <p className="muted">No examinations found.</p>
        )}
      </div>
    </section>
  );
}