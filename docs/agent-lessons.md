# Agent lessons (one line each: YYYY-MM-DD | area | lesson)
2026-12-13 | orchestration | In an Orca chat session ORCA_TERMINAL_HANDLE is empty, yet `orchestration worker-start` works (caller = chat session, Orca 1.4.309); check `orca status` caller.live instead of stopping as the orchestrate skill says.
2026-12-13 | koa | koa-static throws 403/400 on traversal or bad URL encoding; the central error handler must map other 4xx to 404 or they surface as 500.
2026-12-13 | stack | User wants TypeScript and Koa (not plain JS/Express) and no database; this overrides the Express/no-build lines in plan.md.
2026-12-13 | browser check | Orca browser resizes with `orca viewport --width --height`; `orca exec set viewport` is rejected and silently leaves every screenshot at the pane width.
2026-12-13 | dev server | A running `npm start` keeps old server code while serving new static files, so new UI options fail validation; restart after changes and test on another PORT.
2026-12-13 | ui | User wants a playful Gen Z look with casual Indonesian copy and "shrink file size" as the default mode, since that is what they mostly use.
2026-12-13 | git | GitHub repo SeniorGit/Resize is public and started with only LICENSE; .claude/ holds local paths and agent rules, so confirm excluding it before the first commit.
