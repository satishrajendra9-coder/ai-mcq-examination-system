# AI MCQ Examination System

A web-based examination platform for creating and conducting
multiple-choice (MCQ) examinations. It includes an administrator
dashboard, AI-assisted question generation, student OTP verification,
timed examinations, proctoring controls, and result reporting.

## Main capabilities

### Administrator

-   Admin login with email and password.
-   Create and manage examinations.
-   Configure course, passing year, section, schedule, duration, and
    proctoring settings.
-   Add questions manually and associate them with an examination.
-   Generate MCQ questions using an AI provider.
-   Review saved questions associated with an examination.
-   View examination results and export results.

### Student

-   Register using student details and email verification.
-   Request and verify an email OTP before login/examination access.
-   View examinations for which the student is eligible.
-   Start and complete timed examinations.
-   Answer MCQs and submit the examination.
-   Receive automatic submission when the configured examination rules
    require it.

### Proctoring

Depending on the examination configuration, the application uses browser
fullscreen and camera-based proctoring features. Camera access requires
the student's permission and a supported device/browser. Browser-based
proctoring cannot guarantee detection of every form of misconduct.

## Technology stack

-   **Frontend:** React, TypeScript, Vite
-   **Backend:** Node.js, Express, TypeScript
-   **Database:** PostgreSQL
-   **Authentication:** JSON Web Tokens (JWT), bcrypt password hashing
-   **Email:** SMTP via Nodemailer for OTP delivery
-   **AI question generation:** OpenAI-compatible API
-   **Excel export:** `xlsx`

## Project structure

``` text
ai-mcq-examination-system/
├── frontend/
│   └── src/
│       └── App.tsx
└── backend/
    └── src/
        └── server.ts
```

Other configuration, dependency, and database files may be present in
the repository.

## Prerequisites

Install the following before running the application:

-   Node.js (LTS recommended)
-   npm
-   PostgreSQL
-   Git

You will also need SMTP credentials for student OTP emails and an API
key for AI question generation.

## Configuration

Create a `.env` file in the **backend** directory. Use the following
template and replace the example values with your own:

``` env
PORT=4000
DATABASE_URL=postgresql://DB_USER:DB_PASSWORD@localhost:5432/invigil

JWT_SECRET=REPLACE_WITH_A_LONG_RANDOM_SECRET
OTP_SECRET=REPLACE_WITH_ANOTHER_LONG_RANDOM_SECRET

FRONTEND_ORIGIN=http://localhost:5173

SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_USER=your-email@example.com
SMTP_PASS=your-smtp-app-password
SMTP_FROM=AI MCQ Examination System <your-email@example.com>

LLM_API_KEY=YOUR_AI_PROVIDER_API_KEY
LLM_BASE_URL=YOUR_OPENAI_COMPATIBLE_API_BASE_URL
LLM_MODEL=YOUR_SUPPORTED_MODEL
```

Notes:

-   `DATABASE_URL` must point to your PostgreSQL database.
-   Use strong, unique secrets for `JWT_SECRET` and `OTP_SECRET`.
-   Configure all required SMTP values to enable OTP email delivery.
-   Configure `LLM_API_KEY` and the provider settings to enable AI
    question generation.
-   `LLM_BASE_URL` and `LLM_MODEL` depend on the AI provider you use.
-   Do not commit `.env` files or real credentials to GitHub.
-   The backend source has development defaults for some settings;
    configure secure values before deployment.

For the frontend, the API base URL can be set with a Vite environment
variable:

``` env
VITE_API_URL=http://localhost:4000/api
```

Place this in the frontend's environment file (for example,
`frontend/.env.local`). For deployment, set it to the deployed backend
API URL.

## Database

Create a PostgreSQL database (the project has been configured to use a
database named `invigil` in the local development setup).

The backend expects the application's database tables and relationships
to exist. Apply the database schema/migration SQL supplied with your
project before starting the application. Do not point the application at
a production database until the schema and a backup/recovery plan have
been verified.

## Run locally

Open two terminals from the repository root.

### 1. Start the backend

``` powershell
cd backend
npm install
npm run dev
```

The backend defaults to port `4000`. Its health endpoint is:

``` text
http://localhost:4000/api/health
```

### 2. Start the frontend

``` powershell
cd frontend
npm install
npm run dev
```

Vite commonly serves the frontend at:

``` text
http://localhost:5173
```

If a `dev` script is not defined in a package's `package.json`, check
the available scripts with:

``` powershell
npm run
```

## Admin account

Admin accounts are stored in the PostgreSQL `admins` table. Passwords
must be stored as bcrypt hashes; never insert a plain-text password.

To generate a bcrypt hash using the backend's installed `bcryptjs`
package:

``` powershell
node -e "const bcrypt=require('bcryptjs'); bcrypt.hash('CHOOSE_A_STRONG_PASSWORD', 10).then(console.log)"
```

Use the generated hash when creating an admin record. Keep admin
credentials private and use a unique password.

## Important API routes

The backend exposes routes under `/api`. Examples include:

  ---------------------------------------------------------------------------
  Purpose                             Route
  ----------------------------------- ---------------------------------------
  Health check                        `GET /api/health`

  Admin login                         `POST /api/auth/admin/login`

  List admin examinations             `GET /api/admin/exams`

  Get questions for an examination    `GET /api/admin/exams/:id/questions`

  Create an examination               `POST /api/admin/exams`

  Add a question to an examination    `POST /api/admin/exams/:id/questions`

  Generate AI questions               `POST /api/admin/ai/generate`

  View admin results                  `GET /api/admin/results`

  Export results                      `GET /api/admin/results/export`
  ---------------------------------------------------------------------------

Admin-only routes require a valid admin authentication token.

## Deployment notes

-   Deploy the frontend and backend as separate services if that matches
    your hosting setup.
-   Set all environment variables in the hosting provider's dashboard.
-   Set `FRONTEND_ORIGIN` to the deployed frontend origin.
-   Set `VITE_API_URL` to the deployed backend API base URL, including
    `/api`.
-   Use a managed PostgreSQL database and apply the correct schema
    before deployment.
-   Use HTTPS in production.
-   Never expose database credentials, SMTP passwords, JWT secrets, OTP
    secrets, or AI API keys in frontend code or public repositories.
-   Test student OTP delivery, admin login, question loading,
    examination submission, proctoring permissions, and result export
    after deployment.

## Security and operational notes

-   Keep `.env` files out of version control.
-   Use bcrypt hashes for admin passwords.
-   Use strong production secrets; do not rely on development fallback
    values.
-   Restrict database access and take regular backups.
-   Test changes in a non-production environment before deploying them
    to a live examination system.
-   Camera and fullscreen behavior depend on browser permissions, device
    support, and browser security restrictions.

## License

Add the license and ownership information applicable to your institution
or project before making this repository public.
