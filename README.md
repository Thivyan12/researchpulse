# ResearchPulse

**Turn AI newsletters into actionable insights. Discover emerging technologies, track research trends, and explore the direction of the AI ecosystem.**

ResearchPulse is an AI-powered newsletter intelligence platform that processes subscribed newsletters, extracts meaningful concepts, identifies emerging technology trends, and presents insights through structured summaries and visual analytics.

Instead of manually reading multiple newsletters, ResearchPulse helps users understand what is gaining momentum across the AI ecosystem.

<p align="center">
  <a href="https://researchpulse-delta.vercel.app/">
    <img src="https://img.shields.io/badge/Live%20Demo-Visit%20ResearchPulse-00C853?style=for-the-badge" alt="Live Demo"/>
  </a>
  <a href="https://github.com/Thivyan12/researchpulse">
    <img src="https://img.shields.io/badge/GitHub-Repository-181717?style=for-the-badge&logo=github" alt="GitHub"/>
  </a>
</p>

---

## 📑 Table of Contents

- [1. Key Features](#1-key-features)
- [2. Screenshots](#2-screenshots)
- [3. System Architecture](#3-system-architecture)
- [4. Technology Stack](#4-technology-stack)
- [5. Environment Variables](#5-environment-variables)
- [6. Getting Started](#6-getting-started)

---

## 1. Key Features

### 📧 1.1 Newsletter Integration

- Connects with Gmail using Google OAuth 2.0.
- Retrieves subscribed newsletter emails.
- Extracts newsletter content for downstream processing.
- Tracks processed emails to avoid unnecessary duplicate processing.

### 🤖 1.2 AI-Powered Content Analysis

- Processes newsletter content into meaningful sections.
- Generates structured summaries.
- Identifies important concepts and developments within each section.
- Produces a maximum of two meaningful labels per section to keep trend classification focused.

### 📈 1.3 Intelligent Trend Classification

- Identifies developments across different areas of the AI ecosystem.
- Generates labels that represent identifiable technological directions rather than generic keywords.
- Organizes newsletter insights into searchable concepts.
- Helps identify growing and emerging technologies.

### 🔍 1.4 Semantic Search

- Uses vector embeddings to represent textual content.
- Supports similarity-based retrieval of relevant information.
- Uses PostgreSQL with vector search capabilities to retrieve semantically related content.

### 📊 1.5 Visual Trend Analytics

Transforms extracted newsletter intelligence into visual insights, including:

- Method and process visualizations.
- Pie charts for distribution analysis.
- Graph-based visualizations for understanding trends over time.

### 🧠 1.6 Centralized Research Dashboard

- Brings newsletter insights into one place.
- Makes extracted information easier to explore.
- Helps users follow developments across the AI ecosystem.

---

## Screenshots

### 🏠 Landing Page

<p align="center">
  <img src="screenshots/landing-page.png" alt="ResearchPulse Landing Page" width="100%"/>
</p>

### 📊 Source Analytics

<p align="center">
  <img src="screenshots/source-analytics.png" alt="ResearchPulse Source Analytics" width="100%"/>
</p>

---

## 2. System Architecture

```mermaid
flowchart TD
    A[User] --> B[ResearchPulse Frontend]
    B --> C[Backend API]

    C --> D[Gmail OAuth Integration]
    D --> E[Newsletter Retrieval]

    E --> F[Content Extraction]
    F --> G[Section Processing]

    G --> H[AI Analysis]
    H --> I[Summary Generation]
    H --> J[Concept & Label Generation]

    I --> K[PostgreSQL Database]
    J --> K

    K --> L[Embedding Storage]
    L --> M[Semantic Search]

    K --> N[Trend Analytics]
    M --> N

    N --> O[Dashboard & Visualizations]
    O --> B
```

---

## 3. Technology Stack

### Frontend Development

<p>
  <img src="https://img.shields.io/badge/React-19.1.0-61DAFB?style=for-the-badge&logo=react&logoColor=black" alt="React"/>
  <img src="https://img.shields.io/badge/Vite-6.3.5-646CFF?style=for-the-badge&logo=vite&logoColor=white" alt="Vite"/>
  <img src="https://img.shields.io/badge/JavaScript-ESM-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black" alt="JavaScript"/>
  <img src="https://img.shields.io/badge/Recharts-2.15.3-22B5BF?style=for-the-badge" alt="Recharts"/>
</p>

### Backend Development

<p>
  <img src="https://img.shields.io/badge/Node.js-339933?style=for-the-badge&logo=nodedotjs&logoColor=white" alt="Node.js"/>
  <img src="https://img.shields.io/badge/Express.js-5.3.0-000000?style=for-the-badge&logo=express&logoColor=white" alt="Express.js"/>
  <img src="https://img.shields.io/badge/JavaScript-CommonJS-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black" alt="JavaScript"/>
  <img src="https://img.shields.io/badge/npm-Package_Manager-CB3837?style=for-the-badge&logo=npm&logoColor=white" alt="npm"/>
</p>

### Database & ORM

<p>
  <img src="https://img.shields.io/badge/PostgreSQL-4169E1?style=for-the-badge&logo=postgresql&logoColor=white" alt="PostgreSQL"/>
  <img src="https://img.shields.io/badge/Prisma-7.10.1-2D3748?style=for-the-badge&logo=prisma&logoColor=white" alt="Prisma"/>
  <img src="https://img.shields.io/badge/pgvector-Vector_Search-336791?style=for-the-badge&logo=postgresql&logoColor=white" alt="pgvector"/>
  <img src="https://img.shields.io/badge/Neon-PostgreSQL-00E599?style=for-the-badge&logo=neon&logoColor=black" alt="Neon"/>
</p>

### AI & Intelligence

<p>
  <img src="https://img.shields.io/badge/Google_Gemini_API-8E75B2?style=for-the-badge&logo=googlegemini&logoColor=white" alt="Google Gemini API"/>
  <img src="https://img.shields.io/badge/Vector_Embeddings-Semantic_Search-7952B3?style=for-the-badge" alt="Vector Embeddings"/>
</p>

### Authentication & Integrations

<p>
  <img src="https://img.shields.io/badge/Gmail_API-EA4335?style=for-the-badge&logo=gmail&logoColor=white" alt="Gmail API"/>
  <img src="https://img.shields.io/badge/Google_OAuth_2.0-4285F4?style=for-the-badge&logo=google&logoColor=white" alt="Google OAuth"/>
  <img src="https://img.shields.io/badge/Google_APIs-4285F4?style=for-the-badge&logo=google&logoColor=white" alt="Google APIs"/>
</p>

### Development & Deployment

<p>
  <img src="https://img.shields.io/badge/Docker-2496ED?style=for-the-badge&logo=docker&logoColor=white" alt="Docker"/>
  <img src="https://img.shields.io/badge/Vercel-Frontend-000000?style=for-the-badge&logo=vercel&logoColor=white" alt="Vercel"/>
  <img src="https://img.shields.io/badge/Render-Backend-46E3B7?style=for-the-badge&logo=render&logoColor=black" alt="Render"/>
  <img src="https://img.shields.io/badge/Neon-Database-00E599?style=for-the-badge&logo=neon&logoColor=black" alt="Neon"/>
  <img src="https://img.shields.io/badge/Git-Version_Control-F05032?style=for-the-badge&logo=git&logoColor=white" alt="Git"/>
</p>

---

## 4. Environment Variables

Create environment files separately for the frontend and backend.

The backend configuration may include:

```env
DATABASE_URL=
GEMINI_API_KEY=
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_REDIRECT_URI=
```

The frontend should contain the backend API base URL using the environment variable name configured in its source code.

---

## 5. Getting Started

### Prerequisites

- Node.js
- npm
- PostgreSQL database
- Google Cloud project with Gmail API enabled
- Google Gemini API key

### 5.1 Clone the Repository

```bash
git clone https://github.com/Thivyan12/researchpulse.git
cd researchpulse
```

### 5.2 Configure the Backend

```bash
cd researchpulse-be
npm install
```

Create a `.env` file and configure the required environment variables.

### 5.3 Configure the Frontend

```bash
cd ../researchpulse-fe
npm install
```

Configure the frontend environment variables to point to your backend API.

### 5.4 Run the Application

Start the backend and frontend using their respective development scripts defined in their `package.json` files.

---

<p align="center">
  Developed by <a href="https://github.com/Thivyan12">Thivyan12</a>
</p>
