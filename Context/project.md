# Quick.AI & Fizzi AI — Complete Master Project Context

> **Purpose:** Comprehensive knowledge base for Personal AI assistants, interview prep, and technical Q&A covering every layer of the **Quick.AI** SaaS platform and **Fizzi AI** RAG chatbot microservice.
>
> - **Owner / Role:** Sourav Choudhary — Founding Engineer / Lead Full-Stack AI Engineer (sole end-to-end architect & builder)
> - **Live Frontend:** `https://quickai.store` (Vercel Edge Network)
> - **Live API Gateway:** `https://api.quickai.store` (Cloudflare Zero-Trust Tunnel → OCI K3s)

---

## 1. Core Problem & Product Vision

Job seekers waste hours jumping between disconnected tools and generic chat prompts to tailor resumes for ATS filters, write cold recruiter emails, optimize LinkedIn profiles, track applications, and practice interviews.

**Quick.AI** unifies the entire job-search and AI productivity workflow into a single full-stack SaaS platform. Alongside structured AI tools, **Fizzi AI** acts as an embedded, context-aware career assistant grounded in both Quick.AI's platform documentation and the authenticated user's own historical records (saved resume reviews, tailored resumes, career scores, and job applications).

---

## 2. Monorepo Structure

```text
Quick_AI/
├── client_3/                    # Primary Production Frontend (React 19, Vite, Tailwind v4)
│   └── src/
│       ├── pages/               # Career & AI tool pages (ResumeTailor, InterviewCoach, etc.)
│       └── components/chat/     # Fizzi AI UI (SupportChat.jsx, MessageBubble.jsx)
├── client/                      # Legacy/earlier frontend client
├── server/                      # Node.js / Express 5 API Gateway & BullMQ Workers
│   ├── server.js                # Express app, Socket.IO, Clerk auth, Redis Pub/Sub bridge
│   ├── configs/                 # Neon DB + Undici DNS, Redis, MemCache LRU, BullMQ, OpenRouter, Demo fallbacks
│   ├── routes/                  # aiRoutes.js, chatbotRoutes.js, jobApplicationRoutes.js, userRoutes.js
│   ├── controllers/             # aiController.js, jobApplicationController.js, userController.js
│   ├── middlewares/             # auth.js, rateLimiter.js, errorHandler.js
│   ├── workers/                 # BullMQ aiWorker.js + 7 domain handlers
│   └── migrations/              # SQL migrations (e.g. 20261108_chatbot_scalability.sql)
├── chatbot-service/             # Fizzi AI — Python / FastAPI RAG & Kafka Microservice
│   ├── app/
│   │   ├── main.py              # FastAPI entry point + lifespan + / & /flow debug UI
│   │   ├── worker.py            # Standalone async worker (OutboxPublisher + ChatKafkaConsumer + StaleJobSweeper)
│   │   ├── core/config.py       # Pydantic settings (thresholds, Kafka topics, Redis leases, OpenRouter)
│   │   ├── api/routes.py        # /api/v1/chat/submit, status/result, sync chat, metrics, health
│   │   ├── kafka/               # producer.py (OutboxPublisher) & consumer.py (ChatKafkaConsumer)
│   │   ├── providers/           # OpenRouterProvider -> LMStudioProvider -> MockLLMProvider
│   │   ├── services/            # classifier, query_rewriter, retriever, db_retriever, answer_generator, evaluator, chatbot, retry_manager, stale_sweeper, metrics
│   │   └── db/                  # asyncpg pool & repositories (request_repo, checkpoint_repo)
│   └── docs/SYSTEM_PROMPTS.md   # Prompt & pipeline reference
├── K8s/                         # Kubernetes manifests (deployment.yaml, service.yaml, redis.yaml, configmap.yaml)
├── docs/                        # quickai_documentation.md, OPERATIONAL_RUNBOOK.md
├── .github/workflows/           # ci.yml, deploy.yml (Automated CI/CD to Docker Hub + K3s)
└── docker-compose.kafka.yml     # Local Apache Kafka KRaft single-node broker (3 partitions)
```

---

## 3. End-to-End Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend (`client_3`)** | React 19, Vite 7, Tailwind CSS v4, Clerk (`@clerk/clerk-react`), Socket.IO Client, Framer Motion, GSAP, Lenis, Radix UI, `react-markdown` (`^10.1.0`) + `remark-gfm` + `rehype-highlight` (`github-dark.css`) |
| **API Gateway (`server`)** | Node.js, Express 5, `@clerk/express`, Socket.IO (`^4.8.3`), BullMQ (`^5.73.0`), Redis (`^4.6.7`), Undici (`^8.0.0`), `@neondatabase/serverless`, `@google/generative-ai`, `@openrouter/sdk`, OpenAI SDK, Cloudinary, `pdf-parse`, Multer |
| **RAG Microservice (`chatbot-service`)** | Python 3.13, FastAPI, Uvicorn, Pydantic v2, `asyncpg`, `aiokafka`, `redis` (asyncio), `faiss-cpu`, `sentence-transformers`, `httpx`, `openai` SDK, `pytest` |
| **Data & Messaging** | Neon Serverless PostgreSQL, Redis (`noeviction`), Apache Kafka (KRaft mode), FAISS vector index |
| **Infra & Observability** | Oracle Cloud (OCI Ampere ARM64: 4 cores, 24GB RAM), K3s Kubernetes, Cloudflare Zero-Trust Tunnel (`cloudflared`), Vercel Edge CDN, GitHub Actions, Prometheus & Grafana |

---

## 4. Product Features & Routes

### Frontend Pages (`client_3/src/pages/`) & API Endpoints (`server/routes/aiRoutes.js`)

| Feature | Frontend Route | Backend Endpoint(s) |
| :--- | :--- | :--- |
| **Dashboard & Creations Gallery** | `/ai` | `/api/user/*` |
| **Smart Email Writer** | `/ai/write-email` | `POST /api/ai/generate-email`, `GET /api/ai/generate-email/history` |
| **Resume Review & ATS Analyzer** | `/ai/review-resume` | `POST /api/ai/review-resume` (multipart PDF), `POST /api/ai/resume-review` |
| **Resume Tailor & JD Matching** | `/ai/resume-tailor` | `POST /api/ai/resume-tailor`, `GET /api/ai/resume-tailor/history` |
| **LinkedIn Profile Optimizer** | `/ai/linkedin-optimizer` | `POST /api/ai/linkedin-optimizer`, `GET /api/ai/linkedin/history` |
| **Recruiter Outreach** | `/ai/recruiter-outreach` | `POST /api/ai/recruiter-outreach`, `GET /api/ai/recruiter-outreach/history` |
| **AI Interview Coach** | `/ai/interview-coach` | `POST /api/ai/interview/start`, `POST /api/ai/interview/answer`, `GET /api/ai/interview/history` |
| **Career Profile Score** | `/ai/career-score` | `GET /api/ai/career-score`, `GET /api/ai/career-score/history` |
| **Job Application Tracker** | `/ai/job-tracker` | `/api/job-applications/*` |
| **Blog Titles & Image Studio** | `/ai/blog-titles`, `/ai/generate-images`, `/ai/remove-background`, `/ai/remove-object` | `POST /api/ai/generate-blog-title`, `/generate-image`, `/remove-image-background`, `/remove-image-object` |
| **Community Showcase** | `/ai/community` | Community feed endpoints |

---

## 5. Quick.AI Backend Architecture (`server/`)

### A. Asynchronous Task Queue (BullMQ + Socket.IO)
- Generative AI tasks (resume tailoring, PDF parsing, career scoring) take 10–30s. Holding HTTP connections open risks `504 Gateway Timeout` on Vercel/Cloudflare.
- `server/` validates the request, enqueues a job in **BullMQ** (backed by Redis with `noeviction` policy), and returns `HTTP 202 Accepted` with a `taskId` in `< 35ms`.
- `aiWorker.js` executes 7 domain handlers (`emailHandler`, `imageHandler`, `insightsHandler`, `interviewHandler`, `linkedinHandler`, `outreachHandler`, `resumeHandler`) and emits `task:completed` or `task:failed` to the user's private Socket.IO room (`user:{userId}`).

### B. Hybrid L1/L2 Caching (`server/configs/memcache.js` + Redis)
- **Problem:** Remote Redis calls added `800ms+` network latency.
- **Solution:** Built an in-process **L1 LRU Cache (`MemCache`, max 200 entries, TTL)** in front of **L2 Redis**.
- Repeated AI prompts are hashed with **SHA-256**, cutting repeat response times to `< 4ms` (L1 `< 1ms`) and saving ~60% in redundant LLM token costs.

### C. Two-Tier Sliding-Window Rate Limiter (`server/middlewares/rateLimiter.js`)
- **Quotas:** `free` = 20 req / 60s; `premium` = 60 req / 60s.
- **Primary (Redis ZSET):** Uses an atomic `MULTI/EXEC` pipeline (`zRemRangeByScore`, `zCard`, `zAdd`, `expire`) over a rolling 60-second window—eliminating fixed-window boundary bursts.
- **Fallback (In-Memory Token Bucket):** If Redis is unreachable, seamlessly falls back to `MemCache` so rate enforcement never drops.

### D. Graceful Degradation & Demo Mode (`server/configs/demoFallbacks.js`)
- If upstream providers (Gemini, OpenRouter, ClipDrop, Cloudinary) return `429` or `5xx` errors, the system cascades through fallback tiers and can serve curated high-quality demo responses (`demo: true`) so user-facing uptime stays at **99.95%**.

### E. Neon PostgreSQL DNS Fix (`server/configs/db.js`) & Index Optimization
- **DNS Fix:** Node's default `getaddrinfo` intermittently timed out (`EAI_AGAIN`) on deeply nested Neon subdomains (`ep-silent-union-...neon.tech`). Overrode the global `undici` dispatcher (`setGlobalDispatcher`) with a custom `Agent` routing `neon.tech` lookups through Google Public DNS (`8.8.8.8`, `8.8.4.4`) with `ipv4first`.
- **PostgreSQL Indexing:**
  - Composite index `(user_id, created_at DESC)`: User history query dropped from **~82ms (Seq Scan) → 1.2ms (B-Tree Scan)** (~68x speedup).
  - Partial index `(publish) WHERE publish = true`: Community feed dropped from **~114ms → 0.8ms** (~140x speedup), reducing index footprint by **85%**.

---

## 6. Fizzi AI — Scalable RAG Chatbot (`chatbot-service/`)

Fizzi AI is an **informational-only, strictly non-agentic** career assistant. It answers questions about Quick.AI tools and the authenticated user's own history, and explicitly refuses out-of-scope requests or autonomous actions (it cannot send emails or apply to jobs on the user's behalf).

### A. 8-Step RAG Pipeline (`app/services/chatbot.py`)
1. **Request Ingestion & App Validation:** Validates `application_id == "quickai"`.
2. **User Context Planning & Classification (`classifier.py`):**
   - `server/routes/chatbotRoutes.js` runs a context planner (`planUserContext`) that selects only needed user record sources (e.g. `resume_review`, `resume_tailor`, `job_tracker`, `account`). Deterministic rules ensure first-person resume analysis queries always load `resume_review`.
   - `QueryClassifier` uses a deterministic regex fast-path first, then LLM fallback (`temperature=0.0`), categorizing into `application_help`, `application_changes`, `project_status`, or `out_of_scope`.
3. **Conversational Query Rewriting (`query_rewriter.py`):** Resolves pronouns/references using up to the last 20 chat history messages (`temperature=0.0`).
4. **Dual-Source Context Retrieval (`retriever.py` & `db_retriever.py`):**
   - **Knowledge Base:** FAISS vector search (`RETRIEVAL_TOP_K = 5`, `RETRIEVAL_MIN_SIMILARITY_THRESHOLD = 0.25`) over `knowledge_base.json` and chunked `docs/quickai_documentation.md` using OpenRouter embeddings (`nvidia/nemotron-3-embed-1b:free`) or `sentence-transformers`.
   - **Authorized User DB Context:** `asyncpg` queries against Neon Postgres for the user's selected feature history (up to 20 rows, or 5 for Resume Review/Tailor with extracted resume text, and up to 100 for Job Tracker).
5. **Grounded Answer Generation (`answer_generator.py`):** Generates Markdown responses (`temperature=0.2`) strictly anchored in retrieved evidence, treating user queries and retrieved text as untrusted data (prompt-injection defense). Formats tool names as clickable Markdown links (e.g. `[Resume Tailor](/ai/resume-tailor)`).
6. **LLM-as-a-Judge Evaluation (`evaluator.py`):** Scores `relevance_score` and `grounding_score` against `0.75` thresholds (`temperature=0.0`).
7. **Adaptive Retry Loop:** If evaluation fails, retries up to `MAX_RETRIES = 2` with expanded retrieval depth and corrective guidance.
8. **Response Assembly:** Returns structured answer, cited sources, and evaluation summary.

### B. LLM Provider Fallback Hierarchy
`OpenRouterProvider` (`openrouter/free` with streaming) → `LMStudioProvider` (local `http://localhost:1234/v1`) → `MockLLMProvider` (deterministic offline safety).

### C. Scalable Event-Driven Architecture (PostgreSQL + Outbox + Kafka + Redis)

1. **Atomic Ingestion (`POST /api/v1/chat/submit`):**
   - `RequestRepository.accept_request_atomically` writes to `chat_requests` (enforcing `UNIQUE (user_id, idempotency_key)`) and `chat_outbox` in a **single PostgreSQL transaction**, returning `202 Accepted` with `request_id`.
2. **Transactional Outbox Publisher (`app/kafka/producer.py` — `OutboxPublisher`):**
   - `publish_batch()` claims up to 50 unpublished rows (`published_at IS NULL AND (not_before IS NULL OR not_before <= CURRENT_TIMESTAMP)`) using **`SELECT ... FOR UPDATE SKIP LOCKED`** so multiple publisher replicas never claim the same rows.
   - Keys messages by `conversation_id` (preserving per-conversation ordering) and publishes via `AIOKafkaProducer` (`acks="all"`, `enable_idempotence=True`). Marks `published_at` only after broker ACKs.
   - `run_loop()` uses adaptive polling (`0.5s` sleep only when idle; immediate loop when draining backlogs) and exponential backoff (up to `10s`) on transient errors.
3. **Kafka Consumer & Resumable Checkpointing (`app/kafka/consumer.py` — `ChatKafkaConsumer`):**
   - Subscribes to `chat-requests` and `chat-retry` (`enable_auto_commit=False`).
   - Acquires a **distributed Redis lease** (`15s` TTL, `5s` heartbeat, `60s` max execution deadline) with monotonic **fencing tokens** (`fencing_generation`) to prevent split-brain writes.
   - Saves stage-by-stage progress in `chat_checkpoints`; if a worker crashes mid-pipeline, a recovering worker resumes from the last committed checkpoint instead of re-running earlier LLM calls.
   - Commits the Kafka offset **only after** PostgreSQL durably commits the final answer or retry/DLQ handoff.
4. **Global Rate Protection & Retries (`retry_manager.py`, `stale_sweeper.py`):**
   - **Redis Distributed Semaphore:** Caps global concurrent OpenRouter calls (`OPENROUTER_MAX_CONCURRENCY = 5`, `45s` TTL).
   - **Circuit Breaker:** Trips `OPEN` after `5` consecutive upstream failures (`30s` cooldown), exposing state via Prometheus `chatbot_openrouter_circuit_state`.
   - **Retries & DLQ:** Transient failures schedule delayed retries on `chat-retry` (max `MAX_INFRA_RETRIES = 2` → 3 total attempts); exhausted or permanent failures route to `chat-dlq` (`dead_lettered`).
   - **Stale Job Sweeper:** Runs every `30s` to recover jobs stuck in `processing` past `75s`.
5. **Real-Time Delivery to UI:**
   - Python worker publishes completion/failure JSON to Redis Pub/Sub channel `quickai:chat:notifications`.
   - Node.js (`server.js`) subscribes, releases `conv:lock:{conversation_id}`, and emits `chat:completed` or `chat:failed` over Socket.IO to `user:{user_id}`.
   - React (`client_3/src/components/chat/MessageBubble.jsx`) renders assistant responses with **`react-markdown`** + **`remark-gfm`** + **`rehype-highlight`**, normalizing internal routes (`/ai/*`, `/dashboard`, `/#pricing`) into interactive navigation buttons via `replaceRoutesWithButtons()`.

---

## 7. Infrastructure, CI/CD & Observability

- **Compute:** Oracle Cloud (OCI) Always Free Ampere ARM64 VM (4 cores, 24GB RAM, Oracle Linux).
- **Orchestration:** **K3s Kubernetes** (`< 512MB` control plane overhead vs ~2GB standard K8s).
- **Networking & Security:** **Cloudflare Zero-Trust Tunnel (`cloudflared`)** — zero open inbound ports on the VM; Cloudflare handles SSL termination, WAF, and DDoS protection, forwarding HTTPS traffic from `api.quickai.store` to local `K3s NodePort :30000`.
- **CI/CD (`.github/workflows/deploy.yml`):** Automated build & push to Docker Hub and rollout to K3s.
- **Observability (`OPERATIONAL_RUNBOOK.md`):** Prometheus scrapes `/metrics` (FastAPI) and `/api/chatbot/metrics` (Node proxy) for `chatbot_requests_total`, `chatbot_outbox_backlog_total`, `chatbot_outbox_oldest_event_age_seconds`, `chatbot_openrouter_active_leases`, `chatbot_openrouter_circuit_state`, and `chatbot_checkpoints_total`.

---

## 8. Real Production Bugs & Engineering War Stories

1. **K8s `CrashLoopBackOff` from `401` on `/health`:**
   - *Cause:* Express `clerkMiddleware()` was mounted globally before `/health`. Kubelet liveness probes send no `Authorization` header and received `401 Unauthorized`.
   - *Fix:* Placed public health routes strictly before `clerkMiddleware()` in `server/server.js`.
2. **The CI/CD Secret Overwrite Bug:**
   - *Cause:* `kubectl apply -f K8s/` overwrote the real `quickai-secrets` injected by GitHub Actions with a template/example YAML sharing the same metadata name, leaving pods with placeholder `DATABASE_URL` env vars.
   - *Fix:* Never wildcard-apply directories containing example manifests; verify config parity via SHA-256 hash comparison and recreate pods on secret updates.
3. **Prometheus CNI `no route to host`:**
   - *Cause:* All Prometheus targets failed despite working host-to-pod `curl` and zero NetworkPolicies. `tcpdump` via `nsenter` showed outbound `SYN` packets with zero `SYN-ACK`. Oracle Linux's `firewalld` dropped forwarded packets across K3s's unassigned `cni0` bridge.
   - *Fix:* Added K3s Pod CIDR (`10.42.0.0/16`) to `firewalld`'s `trusted` zone.
4. **Neon Postgres `EAI_AGAIN` DNS Timeouts:**
   - *Cause:* Local Linux DNS intermittently failed resolving deep Neon subdomains.
   - *Fix:* Custom `undici.Agent` global dispatcher pointing `neon.tech` to `8.8.8.8`/`8.8.4.4` (`ipv4first`).
5. **LLM `429` Burst Retry Stampede:**
   - *Cause:* Naive immediate retries on the same Kafka partition blocked healthy requests behind failing ones.
   - *Fix:* Global Redis concurrency semaphore, 3-state circuit breaker, delayed `chat-retry` scheduling, and `chat-dlq`.
