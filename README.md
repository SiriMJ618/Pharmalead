# PharmaLead AI 💊

### AI-Powered Pharmaceutical Lead Management System

## 1. Problem Statement
Pharmaceutical companies receive inquiries from hospitals, clinics, laboratories, and healthcare organizations. Managing these inquiries manually can lead to delayed responses, missed opportunities, poor lead prioritization, and inefficient communication.

## 2. Proposed Solution
PharmaLead AI is a web-based lead management platform that helps pharmaceutical companies efficiently collect, organize, track, and manage business inquiries.

The platform provides two separate interfaces:

- **Public Portal:** Allows hospitals, clinics, and laboratories to submit inquiries without accessing the company's internal system.
- **Company Portal:** Allows authorized employees to log in, view incoming leads, manage inquiries, prioritize potential customers, and track their progress.

AI-powered analysis can help evaluate and prioritize leads, making the follow-up process more efficient.

## 3. Key Features
- Public inquiry submission.
- Secure employee login.
- Centralized lead management dashboard.
- Lead categorization and prioritization.
- Lead assignment and status tracking.
- AI-assisted lead analysis.
- Follow-up management and analytics.

## 4. Technology Stack

| Component | Technology |
|---|---|
| Frontend | HTML, CSS, JavaScript |
| Frontend tooling | Vite |
| Backend | Python Flask |
| Database | SQLite |
| AI Integration | Google Gemini API |
| Version Control | Git and GitHub |
| Deployment | Vercel |

##Sample demo emails
Include the sample emails clearly labelled as Demo Accounts (e.g., manager@pharmalead.demo, vani@pharmalead.demo, rohan.kulkarni@pharmalead.demo, aarav.mehta@pharmalead.demo, elena.vance@pharmalead.demo, marcus.chen@pharmalead.demo).
Explain how login works instead of listing passwords:
Staff accounts (Manager & Sales Reps): Seeded accounts have no hardcoded password—on a fresh setup, entering the email prompts first-time password activation (choose any 8+ character password).
Lead / Buyer accounts: Use any email address + 6-digit OTP (no password needed; when SMTP is not configured, the demo OTP code is shown on screen).
## 5. Datasets and Data Sources
The application primarily works with inquiry information submitted through the public portal.

Data may include:
- Hospital and organization details.
- Contact information.
- Product or service requirements.
- Inquiry and follow-up status.

No external machine-learning dataset is assumed; lead information is generated through application submissions.

## 6. AI Tools Used
- **Google AI Studio:** AI-assisted development and code generation.
- **Gemini:** AI-powered assistance and lead analysis integration.
- **ChatGPT:** Planning, problem-solving, documentation, and development assistance.
 

## 7. Installation and Setup

### Prerequisites
- Node.js and npm
- Python 3
- Git

### Clone the Repository
```bash
git clone https://github.com/Trupthi141/Pharmalead.git
cd Pharmalead
```

### Install Frontend Dependencies
```bash
npm install
```

### Run the Frontend
```bash
npm run dev
```

Open the local URL displayed in the terminal (usually `http://localhost:5173`).

### Backend Setup
If the Flask backend is included in the project:

```bash
pip install -r requirements.txt
python app.py
```

Configure the required environment variables, including the Gemini API key, before running AI-powered features.

## 8. Project Objective
To simplify pharmaceutical lead management through centralized inquiry handling, intelligent lead prioritization, and efficient communication between healthcare organizations and pharmaceutical companies.

---

**Project:** PharmaLead AI  
**Repository:** https://github.com/SiriMJ618/Pharmalead.git
