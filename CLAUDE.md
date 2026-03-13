# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

**UIGen** is an AI-powered React component generator with live preview. Users describe components in natural language; the app uses Claude AI to generate JSX files stored in a virtual (in-memory) file system and renders them instantly in an iframe.

## Commands

```bash
npm run dev        # Start dev server with Turbopack
npm run build      # Production build
npm run test       # Run tests with Vitest
npm run lint       # ESLint
npm run setup      # Install deps + Prisma generate + migrate
npm run db:reset   # Hard reset SQLite database
```

Run a single test file:
```bash
npx vitest run src/path/to/file.test.ts
```

## Architecture

### Three-Panel Layout
The main UI (`src/components/MainContent`) is a three-panel layout: **Chat** (left) → **Code Editor** (center) → **Live Preview** (right).

### State via Two Contexts
- **`FileSystemContext`** (`src/lib/contexts/file-system-context.tsx`) — owns the virtual file system state and applies AI tool calls (`str_replace`, `file_manager`) to it.
- **`ChatContext`** (`src/lib/contexts/chat-context.tsx`) — wraps Vercel AI SDK's `useChat`, feeds file state into each API request, and coordinates with FileSystemContext when tool results arrive.

### Virtual File System
`src/lib/file-system.ts` implements a `VirtualFileSystem` class (pure in-memory, no disk I/O). It serializes to/from JSON for persistence in the Prisma `Project.data` column (SQLite).

### AI Integration
- **API route**: `POST /api/chat` (`src/app/api/chat/route.ts`) — receives `{ messages, files, projectId }`, streams responses with tool calls, then persists the project.
- **Model**: `claude-haiku-4-5` via `@ai-sdk/anthropic`. Falls back to a `MockLanguageModel` when `ANTHROPIC_API_KEY` is absent.
- **Tools**: `str_replace` (edit file content) and `file_manager` (create/delete/rename files) in `src/lib/tools/`.
- **System prompt**: `src/lib/prompts/generation.tsx` — instructs Claude to maintain `/App.jsx` as the entry point and use `@/` imports for local files.
- **Prompt caching**: The system message uses Anthropic ephemeral caching.

### JSX Compilation & Preview
`src/lib/transform/jsx-transformer.ts` converts virtual JSX files into executable browser code using Babel standalone and import maps, injected into an iframe (`src/components/preview/PreviewFrame`).

### Auth & Database
JWT sessions via `jose` + `bcrypt` (`src/lib/auth.ts`). Prisma + SQLite (`prisma/schema.prisma`) with two models: `User` and `Project` (messages and file state stored as JSON strings).

### Path Alias
`@/` maps to `src/`. Use it for all internal imports.
